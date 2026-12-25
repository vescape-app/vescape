package app.vescape.wear

import android.os.SystemClock
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import androidx.annotation.WorkerThread
import app.vescape.core.faults.VescFaultCapture
import app.vescape.core.faults.VescFaultCaptureSample
import app.vescape.core.faults.VescFaultCaptureStore
import app.vescape.core.faults.VescFaultCaptureTracker
import app.vescape.core.faults.VescFaultOccurrence
import app.vescape.core.faults.VescFaultOccurrenceTracker
import app.vescape.core.faults.VescFaultStore
import app.vescape.core.location.LocationSnapshot
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.protocol.toCapture
import app.vescape.core.recording.RideRecordingGate
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.ScaledTelemetry
import app.vescape.core.recording.TelemetryAdmission
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetryRecordingSampler
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.recording.toRideTrackFix
import app.vescape.core.standalone.StandaloneBoard
import app.vescape.core.standalone.StandaloneBoardWarning
import app.vescape.core.standalone.StandaloneFaultCapture
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneLastOdometer
import app.vescape.core.standalone.StandaloneMinuteChunk
import app.vescape.core.standalone.StandaloneRideBatch
import app.vescape.core.standalone.StandaloneRideMarker
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.standalone.floorMinuteStartMs
import app.vescape.core.standalone.phoneMinuteStartMs
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSeverity
import java.util.TreeMap
import java.util.TreeSet
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking

internal const val MARKER_CONNECTED = "connected"
internal const val MARKER_DISCONNECTED = "disconnected"
internal const val MARKER_CONNECTION_LOST = "connection_lost"
internal const val MARKER_AUTO_PAUSE = "auto_pause"
internal const val MARKER_GAP = "gap"
internal const val MARKER_RECORDING_STOP = "recording_stop"
internal const val MARKER_APP_STOP = "app_stop"
internal const val MARKER_ERROR = "error"

internal const val PARTIAL_FLUSH_INTERVAL_MS = 5_000L
internal const val PARTIAL_FLUSH_SAMPLE_THRESHOLD = 25
internal const val ROLLOVER_COMPLETED_MINUTES = 10
private const val FINAL_SEAL_TIMEOUT_MS = 5_000L

internal data class RolloverPlan(
    val sealedBatch: StandaloneRideBatch,
    val oldPartialId: String,
    val remainingPartial: StandaloneRideBatch?,
    val carryoverPhoneMinuteMs: Long?,
    val carryoverPhoneFixes: List<RideTrackFix>,
)

internal data class FinishPlan(
    val finalBatch: StandaloneRideBatch?,
    val partialId: String,
    val carryoverPhoneMinuteMs: Long?,
    val carryoverPhoneFixes: List<RideTrackFix>,
)

internal data class StandaloneFinishSummary(
    val finalBatchId: String?,
    val wasRecording: Boolean,
    val recordingStartedAtMs: Long?,
    val openFault: VescFaultOccurrence?,
    val lastBattery: StandaloneLastBattery?,
    val lastOdometer: StandaloneLastOdometer?,
    val clockOffsetMs: Long,
)

private class InMemoryFaultStore : VescFaultStore {
    private val map = LinkedHashMap<String, VescFaultOccurrence>()

    override suspend fun getForBoard(boardId: String): List<VescFaultOccurrence> =
        map.values.filter { it.boardId == boardId }

    override suspend fun getAll(): List<VescFaultOccurrence> = map.values.toList()

    override suspend fun openLive(boardId: String): VescFaultOccurrence? =
        map.values.lastOrNull { it.boardId == boardId && it.clearedAtMs == null }

    override suspend fun upsert(occurrence: VescFaultOccurrence) {
        map[occurrence.id] = occurrence
    }

    override suspend fun setDismissed(id: String, dismissed: Boolean): Boolean {
        val existing = map[id] ?: return false
        map[id] = existing.copy(dismissed = dismissed)
        return true
    }

    fun snapshot(): List<VescFaultOccurrence> = map.values.toList()

    fun pruneClosedAfterRollover() {
        val iterator = map.entries.iterator()
        while (iterator.hasNext()) {
            if (iterator.next().value.clearedAtMs != null) iterator.remove()
        }
    }
}

private class InMemoryFaultCaptureStore : VescFaultCaptureStore {
    private val captures = LinkedHashMap<String, StandaloneFaultCapture>()

    override suspend fun saveCapture(capture: VescFaultCapture, samples: List<VescFaultCaptureSample>) {
        captures[capture.occurrenceId] = StandaloneFaultCapture(capture, samples)
    }

    override suspend fun getCapture(occurrenceId: String): VescFaultCapture? = captures[occurrenceId]?.capture

    override suspend fun getSamples(occurrenceId: String): List<VescFaultCaptureSample> =
        captures[occurrenceId]?.samples.orEmpty()

    fun snapshot(): List<StandaloneFaultCapture> = captures.values.toList()

    fun clear() = captures.clear()
}

/**
 * TODO(watchOS parity): watchOS standalone ride recording arrives with #843.
 */
internal class StandaloneRideRecorderCore(
    private val board: StandaloneBoard,
    private val settings: StandaloneSettings,
    val clockOffsetMs: Long,
    initialCarryoverByPhoneMinute: Map<Long, List<RideTrackFix>> = emptyMap(),
    private val wallNowMs: () -> Long = System::currentTimeMillis,
    private val elapsedNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val newId: () -> String = { UUID.randomUUID().toString() },
) {
    private val lock = Any()
    private val gate = RideRecordingGate()
    private val sampler = TelemetryRecordingSampler()
    private val faultStore = InMemoryFaultStore()
    private val faultCaptureStore = InMemoryFaultCaptureStore()
    private var faultClockOverrideMs: Long? = null
    private val faultTracker = VescFaultOccurrenceTracker(
        store = faultStore,
        now = { faultClockOverrideMs ?: wallNowMs() },
        newId = newId,
    )
    private val faultCaptureTracker = VescFaultCaptureTracker(faultCaptureStore)
    private val canId: Int? = (board.transport as? BoardTransport.Can)?.canId

    private val telemetryByPhoneMinute = TreeMap<Long, MutableList<TelemetrySample>>()
    private val fixesByPhoneMinute = TreeMap<Long, MutableList<RideTrackFix>>()
    private val carryoverRemaining = initialCarryoverByPhoneMinute.toMutableMap()
    private val markers = mutableListOf<StandaloneRideMarker>()
    private val warnings = LinkedHashMap<String, StandaloneBoardWarning>()
    private var latestBattery: StandaloneLastBattery? = null
    private var latestOdometer: StandaloneLastOdometer? = null

    private var partialBatchId: String = newId()
    private var dirty = false
    private var samplesSinceFlush = 0
    private var storageFull = false
    private var recordingStartedAtMs: Long? = null
    private var finished = false

    init {
        gate.beginBoardSession(board.id, startRequested = false)
        faultTracker.collectionEnabled = settings.vescFaultCollectionEnabled
        faultCaptureTracker.setCollectionEnabled(settings.vescFaultCollectionEnabled)
        faultTracker.onOccurrenceOpened = { opened ->
            faultCaptureTracker.capturePast(opened.id, opened.boardId, opened.occurredAtMs)
        }
    }

    val isRecording: Boolean
        get() = synchronized(lock) { gate.isRecording }

    val activePartialId: String
        get() = synchronized(lock) { partialBatchId }

    val isDirty: Boolean
        get() = synchronized(lock) { dirty }

    val needsImmediateFlush: Boolean
        get() = synchronized(lock) { dirty && samplesSinceFlush >= PARTIAL_FLUSH_SAMPLE_THRESHOLD }

    val isStorageFull: Boolean
        get() = synchronized(lock) { storageFull }

    fun markStorageFull(full: Boolean) {
        synchronized(lock) { storageFull = full }
    }

    fun applyInitialCarryover(carryover: Map<Long, List<RideTrackFix>>) {
        if (carryover.isEmpty()) return
        synchronized(lock) {
            for ((minute, fixes) in carryover) {
                val existing = fixesByPhoneMinute[minute]
                if (existing != null) {
                    val combined = (fixes + existing).distinctBy { it.fixAtMs }.sortedBy { it.fixAtMs }
                    existing.clear()
                    existing.addAll(combined)
                    dirty = true
                } else {
                    carryoverRemaining[minute] = fixes
                }
            }
        }
    }

    fun onBoardReady(): Boolean = synchronized(lock) {
        if (finished) return false
        if (gate.boardReady(settings.autoRecording) && !storageFull) {
            val now = wallNowMs()
            gate.started(board.id, now)
            recordingStartedAtMs = now
            sampler.reset()
        }
        if (gate.isRecording) {
            appendMarkerLocked(MARKER_CONNECTED, null, null, wallNowMs(), elapsedNowMs())
        }
        gate.isRecording
    }

    fun setRecordingEnabled(enabled: Boolean): Boolean = synchronized(lock) {
        if (finished) return false
        if (enabled) {
            if (storageFull) return false
            if (gate.manualStart()) {
                val now = wallNowMs()
                gate.started(board.id, now)
                recordingStartedAtMs = now
                sampler.reset()
                appendMarkerLocked(MARKER_CONNECTED, null, null, now, elapsedNowMs())
            }
        } else {
            if (gate.isRecording) {
                appendMarkerLocked(MARKER_RECORDING_STOP, "Recording stopped", null, wallNowMs(), elapsedNowMs())
                gate.manualStop()
            }
        }
        gate.isRecording
    }

    fun onTelemetry(frame: RefloatTelemetry, batteryPercent: Double?, idlePaused: Boolean) {
        synchronized(lock) {
            if (finished) return
            faultCaptureTracker.recordTelemetry(frame)
            if (batteryPercent != null && batteryPercent.isFinite()) {
                updateBatteryLocked(
                    StandaloneLastBattery(
                        percent = batteryPercent,
                        voltage = frame.batteryVoltage.takeIf(Double::isFinite),
                        at = frame.lastPacketAt,
                    ),
                )
            }
            frame.totalOdometer?.let { updateOdometerLocked(it, frame.lastPacketAt) }
            if (idlePaused || !gate.isRecording || storageFull) return
            val admission = sampler.admit(frame.lastPacketAt, force = false)
            if (admission == TelemetryAdmission.Skip) return
            val elapsed = elapsedNowMs().coerceAtLeast(0L)
            if (admission is TelemetryAdmission.PersistAfterGap) {
                appendMarkerLocked(MARKER_GAP, null, admission.gapMs, frame.lastPacketAt, elapsed)
            }
            val sample = ScaledTelemetry.from(
                frame.toCapture(boardId = board.id, canId = canId, elapsedRealtimeMs = elapsed),
            ).toSample()
            val phoneMinute = phoneMinuteStartMs(sample.capturedAtMs, clockOffsetMs)
            telemetryByPhoneMinute.getOrPut(phoneMinute) { mutableListOf() }.add(sample)
            dirty = true
            samplesSinceFlush += 1
        }
    }

    fun onGpsFix(snapshot: LocationSnapshot, idlePaused: Boolean) {
        synchronized(lock) {
            if (finished || idlePaused || !gate.isRecording || storageFull) return
            val fix = snapshot.toRideTrackFix()
            val phoneMinute = phoneMinuteStartMs(fix.fixAtMs, clockOffsetMs)
            val bucket = fixesByPhoneMinute.getOrPut(phoneMinute) {
                val seeded = carryoverRemaining.remove(phoneMinute)
                if (seeded != null) seeded.toMutableList() else mutableListOf()
            }
            bucket.add(fix)
            dirty = true
            samplesSinceFlush += 1
        }
    }

    fun onFaultObserved(faultCode: Int?, atMs: Long) {
        synchronized(lock) {
            if (finished || !settings.vescFaultCollectionEnabled) return
            faultClockOverrideMs = atMs
            try {
                runBlocking {
                    if (faultCode != null) {
                        faultTracker.onActiveFault(board.id, faultCode)
                    } else {
                        faultTracker.onFaultCleared(board.id)
                    }
                }
            } finally {
                faultClockOverrideMs = null
            }
            dirty = true
            samplesSinceFlush = PARTIAL_FLUSH_SAMPLE_THRESHOLD
        }
    }

    fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) {
        synchronized(lock) {
            if (finished || kind != BoardWarningKind.CELL_SPREAD) return
            val now = wallNowMs()
            val existing = warnings[kind.wire]
            warnings[kind.wire] = if (existing == null) {
                StandaloneBoardWarning(
                    kind = kind.wire,
                    severity = severity,
                    firstDetectedAtMs = now,
                    lastDetectedAtMs = now,
                    payloadJson = payloadJson,
                )
            } else {
                existing.copy(
                    severity = severity,
                    lastDetectedAtMs = maxOf(existing.lastDetectedAtMs, now),
                    payloadJson = payloadJson,
                )
            }
            dirty = true
            samplesSinceFlush = PARTIAL_FLUSH_SAMPLE_THRESHOLD
        }
    }

    fun onOdometer(meters: Double, atMs: Long = wallNowMs()) {
        synchronized(lock) {
            if (finished) return
            updateOdometerLocked(meters, atMs)
        }
    }

    fun onIdlePauseChanged(paused: Boolean) {
        synchronized(lock) {
            if (finished || !paused || !gate.isRecording) return
            appendMarkerLocked(MARKER_AUTO_PAUSE, "Recording paused (idle)", null, wallNowMs(), elapsedNowMs())
        }
    }

    fun onConnectionLost(lastTelemetryAtMs: Long?, reason: String) {
        synchronized(lock) {
            if (finished) return
            val markerAtMs = gate.connectionLostMarkerAt(lastTelemetryAtMs) ?: return
            appendMarkerLocked(MARKER_CONNECTION_LOST, reason, null, markerAtMs, elapsedNowMs())
        }
    }

    fun onError(message: String) {
        synchronized(lock) {
            if (finished || !gate.isRecording) return
            appendMarkerLocked(MARKER_ERROR, message, null, wallNowMs(), elapsedNowMs())
        }
    }

    fun snapshotPartialForFlush(): StandaloneRideBatch? = synchronized(lock) {
        if (finished || !dirty) return null
        val batch = buildBatchLocked(
            batchId = partialBatchId,
            telemetryMinutes = telemetryByPhoneMinute.keys,
            fixMinutes = fixesByPhoneMinute.keys,
            includeState = true,
        )
        dirty = false
        samplesSinceFlush = 0
        if (batch.hasContent()) batch else null
    }

    fun prepareRolloverIfDue(): RolloverPlan? = synchronized(lock) {
        if (finished) return null
        val allMinutes = TreeSet<Long>()
        allMinutes.addAll(telemetryByPhoneMinute.keys)
        allMinutes.addAll(fixesByPhoneMinute.keys)
        if (allMinutes.size <= ROLLOVER_COMPLETED_MINUTES) return null
        val latestPhoneMinute = allMinutes.last()
        val completed = allMinutes.headSet(latestPhoneMinute, false)
        if (completed.size < ROLLOVER_COMPLETED_MINUTES) return null

        val completedTelemetryKeys = telemetryByPhoneMinute.keys.filter { it in completed }
        val completedFixKeys = fixesByPhoneMinute.keys.filter { it in completed }
        val oldId = partialBatchId
        val sealedBatch = buildBatchLocked(
            batchId = oldId,
            telemetryMinutes = completedTelemetryKeys,
            fixMinutes = completedFixKeys,
            includeState = true,
        )
        val carryoverMinute = completedFixKeys.maxOrNull()
        val carryoverPhoneFixes = carryoverMinute?.let { phoneFixesForMinuteLocked(it) }.orEmpty()

        for (minute in completedTelemetryKeys) telemetryByPhoneMinute.remove(minute)
        for (minute in completedFixKeys) fixesByPhoneMinute.remove(minute)
        markers.clear()
        warnings.clear()
        faultCaptureStore.clear()
        faultStore.pruneClosedAfterRollover()
        latestBattery = null
        latestOdometer = null
        partialBatchId = newId()

        val remaining = buildBatchLocked(
            batchId = partialBatchId,
            telemetryMinutes = telemetryByPhoneMinute.keys,
            fixMinutes = fixesByPhoneMinute.keys,
            includeState = true,
        ).takeIf { it.hasContent() }
        dirty = false
        samplesSinceFlush = 0
        RolloverPlan(
            sealedBatch = sealedBatch,
            oldPartialId = oldId,
            remainingPartial = remaining,
            carryoverPhoneMinuteMs = carryoverMinute,
            carryoverPhoneFixes = carryoverPhoneFixes,
        )
    }

    fun finish(
        endMarker: String?,
        endMarkerMessage: String? = null,
        errorMessage: String? = null,
    ): Pair<FinishPlan, StandaloneFinishSummary> = synchronized(lock) {
        val wasRecording = gate.isRecording
        val startedAt = recordingStartedAtMs
        val openFault = faultStore.snapshot().lastOrNull { it.clearedAtMs == null }
        val battery = latestBattery
        val odometer = latestOdometer
        if (!finished) {
            finished = true
            val now = wallNowMs()
            val elapsed = elapsedNowMs().coerceAtLeast(0L)
            if (wasRecording) {
                if (!errorMessage.isNullOrBlank()) {
                    appendMarkerLocked(MARKER_ERROR, errorMessage, null, now, elapsed)
                }
                if (endMarker != null) {
                    appendMarkerLocked(endMarker, endMarkerMessage, null, now, elapsed)
                }
                if (endMarker == MARKER_RECORDING_STOP) gate.manualStop() else gate.endBoardSession()
            } else {
                gate.endBoardSession()
            }
        }
        val batch = buildBatchLocked(
            batchId = partialBatchId,
            telemetryMinutes = telemetryByPhoneMinute.keys,
            fixMinutes = fixesByPhoneMinute.keys,
            includeState = true,
        ).takeIf { it.hasContent() }
        val lastFixMinute = fixesByPhoneMinute.keys.maxOrNull()
        val lastCarryoverFixes = lastFixMinute?.let { phoneFixesForMinuteLocked(it) }.orEmpty()
        dirty = false
        samplesSinceFlush = 0
        val plan = FinishPlan(
            finalBatch = batch,
            partialId = partialBatchId,
            carryoverPhoneMinuteMs = lastFixMinute,
            carryoverPhoneFixes = lastCarryoverFixes,
        )
        val summary = StandaloneFinishSummary(
            finalBatchId = batch?.batchId,
            wasRecording = wasRecording,
            recordingStartedAtMs = startedAt,
            openFault = openFault,
            lastBattery = battery,
            lastOdometer = odometer,
            clockOffsetMs = clockOffsetMs,
        )
        plan to summary
    }

    private fun updateBatteryLocked(battery: StandaloneLastBattery) {
        val existing = latestBattery
        if (existing == null || battery.at >= existing.at) {
            latestBattery = battery
            dirty = true
        }
    }

    private fun updateOdometerLocked(meters: Double, atMs: Long) {
        if (!meters.isFinite() || meters < 0.0) return
        val existing = latestOdometer
        if (existing == null || atMs >= existing.at) {
            latestOdometer = StandaloneLastOdometer(meters, atMs)
            dirty = true
        }
    }

    private fun appendMarkerLocked(
        type: String,
        message: String?,
        gapMs: Long?,
        occurredAtMs: Long,
        elapsedRealtimeMs: Long,
    ) {
        markers.add(
            StandaloneRideMarker(
                occurredAtMs = occurredAtMs,
                elapsedRealtimeMs = elapsedRealtimeMs.coerceAtLeast(0L),
                type = type,
                message = message,
                gapMs = gapMs,
            ),
        )
        dirty = true
    }

    private fun phoneFixesForMinuteLocked(phoneMinuteMs: Long): List<RideTrackFix> =
        fixesByPhoneMinute[phoneMinuteMs].orEmpty()
            .map { it.copy(fixAtMs = it.fixAtMs + clockOffsetMs) }
            .distinctBy { it.fixAtMs }
            .sortedBy { it.fixAtMs }

    private fun buildBatchLocked(
        batchId: String,
        telemetryMinutes: Collection<Long>,
        fixMinutes: Collection<Long>,
        includeState: Boolean,
    ): StandaloneRideBatch {
        val telemetrySamples = telemetryMinutes.flatMap { telemetryByPhoneMinute[it].orEmpty() }
            .distinctBy { it.capturedAtMs }
            .sortedBy { it.capturedAtMs }
        val telemetryChunks = telemetrySamples
            .groupBy { floorMinuteStartMs(it.capturedAtMs) }
            .entries
            .sortedBy { it.key }
            .map { (minute, list) ->
                StandaloneMinuteChunk(
                    minuteStartMs = minute,
                    codecVersion = TelemetryChunkCodec.VERSION,
                    payload = TelemetryChunkCodec.encode(list),
                )
            }

        val rideTrackFixes = fixMinutes.flatMap { fixesByPhoneMinute[it].orEmpty() }
            .distinctBy { it.fixAtMs }
            .sortedBy { it.fixAtMs }
        val rideTrackChunks = rideTrackFixes
            .groupBy { floorMinuteStartMs(it.fixAtMs) }
            .entries
            .sortedBy { it.key }
            .map { (minute, list) ->
                StandaloneMinuteChunk(
                    minuteStartMs = minute,
                    codecVersion = RideTrackChunkCodec.VERSION,
                    payload = RideTrackChunkCodec.encode(list),
                )
            }

        return StandaloneRideBatch(
            batchId = batchId,
            boardId = board.id,
            controllerId = board.controllerId,
            clockOffsetMs = clockOffsetMs,
            telemetryChunks = telemetryChunks,
            rideTrackChunks = rideTrackChunks,
            markers = if (includeState) markers.toList() else emptyList(),
            faultOccurrences = if (includeState) faultStore.snapshot() else emptyList(),
            faultCaptures = if (includeState) faultCaptureStore.snapshot() else emptyList(),
            boardWarnings = if (includeState) warnings.values.toList() else emptyList(),
            lastBattery = if (includeState) latestBattery else null,
            lastOdometer = if (includeState) latestOdometer else null,
        )
    }
}

/**
 * TODO(watchOS parity): watchOS standalone ride recorder arrives with #843.
 */
internal class StandaloneRideRecorder(
    private val board: StandaloneBoard,
    private val settings: StandaloneSettings,
    private val clockOffsetMs: Long,
    private val store: StandaloneBatchStore,
    private val onQueueChanged: (StandaloneQueueSnapshot) -> Unit,
    private val onBatchSealed: () -> Unit,
    private val onStorageWarning: (StandaloneStorageLevel) -> Unit,
    initiallyFull: Boolean = false,
) {
    private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "vescape-wear-recorder") }
    private val core = StandaloneRideRecorderCore(
        board = board,
        settings = settings,
        clockOffsetMs = clockOffsetMs,
    ).apply { if (initiallyFull) markStorageFull(true) }
    private var flushTimer: ScheduledFuture<*>? = null
    private var lastStorageLevel = if (initiallyFull) StandaloneStorageLevel.FULL else StandaloneStorageLevel.NORMAL

    init {
        worker.execute {
            val initialCarryover = HashMap<Long, List<RideTrackFix>>()
            val currentPhoneMinute = phoneMinuteStartMs(System.currentTimeMillis(), clockOffsetMs)
            for (minute in listOf(currentPhoneMinute - 60_000L, currentPhoneMinute)) {
                val fixes = store.carryoverFixesFor(board.id, minute, clockOffsetMs)
                if (fixes.isNotEmpty()) initialCarryover[minute] = fixes
            }
            core.applyInitialCarryover(initialCarryover)
            val initialSnap = store.snapshot()
            lastStorageLevel = initialSnap.storageLevel
            if (initialSnap.storageLevel == StandaloneStorageLevel.FULL) core.markStorageFull(true)
            onQueueChanged(initialSnap)
            if (initialSnap.storageLevel != StandaloneStorageLevel.NORMAL) {
                onStorageWarning(initialSnap.storageLevel)
            }
        }
        flushTimer = worker.scheduleWithFixedDelay(
            { flushWorker() },
            PARTIAL_FLUSH_INTERVAL_MS,
            PARTIAL_FLUSH_INTERVAL_MS,
            TimeUnit.MILLISECONDS,
        )
    }

    @get:MainThread
    val isRecording: Boolean get() = core.isRecording

    @get:MainThread
    val isStorageFull: Boolean get() = core.isStorageFull

    @get:MainThread
    val activePartialId: String get() = core.activePartialId

    @MainThread
    fun onBoardReady(): Boolean {
        val recording = core.onBoardReady()
        scheduleFlushIfNeeded()
        return recording
    }

    @MainThread
    fun setRecordingEnabled(enabled: Boolean): Boolean {
        val recording = core.setRecordingEnabled(enabled)
        triggerImmediateFlush()
        return recording
    }

    @MainThread
    fun onTelemetry(frame: RefloatTelemetry, batteryPercent: Double?, idlePaused: Boolean) {
        core.onTelemetry(frame, batteryPercent, idlePaused)
        if (core.needsImmediateFlush) triggerImmediateFlush()
    }

    @MainThread
    fun onGpsFix(snapshot: LocationSnapshot, idlePaused: Boolean) {
        core.onGpsFix(snapshot, idlePaused)
        if (core.needsImmediateFlush) triggerImmediateFlush()
    }

    @MainThread
    fun onFaultObserved(faultCode: Int?, atMs: Long) {
        core.onFaultObserved(faultCode, atMs)
        triggerImmediateFlush()
    }

    @MainThread
    fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) {
        core.onBoardWarning(kind, severity, payloadJson)
        triggerImmediateFlush()
    }

    @MainThread
    fun onOdometer(meters: Double) {
        core.onOdometer(meters)
    }

    @MainThread
    fun onIdlePauseChanged(paused: Boolean) {
        core.onIdlePauseChanged(paused)
        if (paused) triggerImmediateFlush()
    }

    @MainThread
    fun onConnectionLost(lastTelemetryAtMs: Long?, reason: String) {
        core.onConnectionLost(lastTelemetryAtMs, reason)
        triggerImmediateFlush()
    }

    @MainThread
    fun onError(message: String) {
        core.onError(message)
        triggerImmediateFlush()
    }

    @MainThread
    fun finish(
        endMarker: String?,
        endMarkerMessage: String? = null,
        errorMessage: String? = null,
    ): StandaloneFinishSummary {
        flushTimer?.cancel(false)
        flushTimer = null
        val (plan, summary) = core.finish(endMarker, endMarkerMessage, errorMessage)
        val task = worker.submit { sealFinalWorker(plan) }
        try {
            task.get(FINAL_SEAL_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        } catch (error: Exception) {
            WatchDiagnostics.post { recordStandaloneFailure("recorder seal", error) }
        } finally {
            worker.shutdown()
        }
        return summary
    }

    @AnyThread
    private fun scheduleFlushIfNeeded() {
        if (core.needsImmediateFlush) triggerImmediateFlush()
    }

    @AnyThread
    private fun triggerImmediateFlush() {
        if (worker.isShutdown) return
        try {
            worker.execute(::flushWorker)
        } catch (error: RuntimeException) {
            WatchDiagnostics.post { recordStandaloneFailure("recorder flush schedule", error) }
        }
    }

    @WorkerThread
    private fun flushWorker() {
        val rollover = core.prepareRolloverIfDue()
        if (rollover != null) {
            rollover.remainingPartial?.let { remaining ->
                val writeOutcome = store.writePartial(remaining)
                handlePartialWriteOutcome(writeOutcome)
            }
            val sealed = store.sealBatch(
                batch = rollover.sealedBatch,
                deletePartialId = rollover.oldPartialId,
                carryoverPhoneMinuteMs = rollover.carryoverPhoneMinuteMs,
                carryoverPhoneFixes = rollover.carryoverPhoneFixes,
                bypassCapCheck = true,
            )
            publishQueueState()
            if (sealed != null) onBatchSealed()
            return
        }
        val partial = core.snapshotPartialForFlush() ?: return
        val outcome = store.writePartial(partial)
        handlePartialWriteOutcome(outcome)
        publishQueueState()
    }

    @WorkerThread
    private fun sealFinalWorker(plan: FinishPlan) {
        val batch = plan.finalBatch
        val sealed = if (batch != null) {
            store.sealBatch(
                batch = batch,
                deletePartialId = plan.partialId,
                carryoverPhoneMinuteMs = plan.carryoverPhoneMinuteMs,
                carryoverPhoneFixes = plan.carryoverPhoneFixes,
                bypassCapCheck = true,
            )
        } else {
            store.deletePartial(plan.partialId)
            null
        }
        publishQueueState()
        if (sealed != null) onBatchSealed()
    }

    @WorkerThread
    private fun handlePartialWriteOutcome(outcome: PartialWriteResult) {
        when (outcome) {
            is PartialWriteResult.Written -> {
                core.markStorageFull(outcome.storageLevel == StandaloneStorageLevel.FULL)
                reportStorageLevelChange(outcome.storageLevel)
            }
            PartialWriteResult.CapReached -> {
                core.markStorageFull(true)
                reportStorageLevelChange(StandaloneStorageLevel.FULL)
            }
            is PartialWriteResult.Failed -> Unit
        }
    }

    @WorkerThread
    private fun reportStorageLevelChange(level: StandaloneStorageLevel) {
        if (level == lastStorageLevel) return
        lastStorageLevel = level
        if (level != StandaloneStorageLevel.NORMAL) {
            val label = if (level == StandaloneStorageLevel.FULL) {
                "ride storage full (50 MB cap), sync with phone"
            } else {
                "ride storage almost full, sync with phone"
            }
            WatchDiagnostics.post { recordStandalone(label, warn = true) }
            onStorageWarning(level)
        }
    }

    @WorkerThread
    private fun publishQueueState() {
        val snap = store.snapshot()
        onQueueChanged(snap)
        if (snap.storageLevel == StandaloneStorageLevel.FULL) core.markStorageFull(true)
    }
}
