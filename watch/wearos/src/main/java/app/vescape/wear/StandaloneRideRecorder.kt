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
import app.vescape.core.standalone.StandaloneRideBatchCodec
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
import java.util.concurrent.Future
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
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
internal const val ROLLOVER_SOFT_BATCH_BYTES = 4 * 1024 * 1024
internal const val DESTROY_SEAL_TIMEOUT_MS = 1_500L

internal data class RecorderStateSnapshot(
    val recording: Boolean = false,
    val recordingWanted: Boolean = false,
    val storageFull: Boolean = false,
    val writeFailure: String? = null,
)

internal data class PartialFlushSnapshot(
    val batch: StandaloneRideBatch,
    val generation: Long,
)

internal data class ForcedSealPlan(
    val sealedBatch: StandaloneRideBatch,
    val oldPartialId: String,
    val carryoverByPhoneMinute: Map<Long, List<RideTrackFix>>,
)

internal data class RolloverPlan(
    val sealedBatch: StandaloneRideBatch,
    val oldPartialId: String,
    val sealedTelemetryTimestamps: Map<Long, Set<Long>>,
    val sealedFixTimestamps: Map<Long, Set<Long>>,
    val sealedCarryoverByPhoneMinute: Map<Long, List<RideTrackFix>>,
    val sealedMarkerCount: Int,
    val sealedWarnings: Map<String, StandaloneBoardWarning>,
    val sealedFaultCaptures: Map<String, StandaloneFaultCapture>,
    val sealedClosedFaults: Map<String, VescFaultOccurrence>,
    val sealedBattery: StandaloneLastBattery?,
    val sealedOdometer: StandaloneLastOdometer?,
)

internal data class FinishPlan(
    val forcedSeals: List<ForcedSealPlan>,
    val finalBatch: StandaloneRideBatch?,
    val partialId: String,
    val carryoverByPhoneMinute: Map<Long, List<RideTrackFix>>,
    val baseSummary: StandaloneFinishSummary,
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

    override suspend fun openLive(boardId: String): VescFaultOccurrence? = openLiveSync(boardId)

    fun openLiveSync(boardId: String): VescFaultOccurrence? =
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

    fun closedSnapshotMap(): Map<String, VescFaultOccurrence> =
        map.filterValues { it.clearedAtMs != null }.toMap(LinkedHashMap())

    fun removeClosedIfMatching(sealed: Map<String, VescFaultOccurrence>) {
        for ((id, snapshot) in sealed) {
            if (map[id] == snapshot && snapshot.clearedAtMs != null) map.remove(id)
        }
    }

    fun pruneClosedAfterEpochJump() {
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

    fun snapshotMap(): Map<String, StandaloneFaultCapture> = LinkedHashMap(captures)

    fun removeIfMatching(sealed: Map<String, StandaloneFaultCapture>) {
        for ((id, snapshot) in sealed) {
            if (captures[id] == snapshot) captures.remove(id)
        }
    }

    fun clear() = captures.clear()
}

/**
 * TODO(watchOS parity): watchOS standalone ride recording arrives with #843.
 */
internal class StandaloneRideRecorderCore(
    private val board: StandaloneBoard,
    private val settings: StandaloneSettings,
    private val readClockOffsetMs: () -> Long,
    initialCarryoverPhoneFixesByMinute: Map<Long, List<RideTrackFix>> = emptyMap(),
    private val wallNowMs: () -> Long = System::currentTimeMillis,
    private val elapsedNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val newId: () -> String = { UUID.randomUUID().toString() },
    private val onActivePartialCreated: (String) -> Unit = {},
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

    private var activeClockOffsetMs: Long = readClockOffsetMs()
    private var batchWallMinusElapsedAnchorMs: Long = wallNowMs() - elapsedNowMs()

    private val telemetryByPhoneMinute = TreeMap<Long, MutableList<TelemetrySample>>()
    private val fixesByPhoneMinute = TreeMap<Long, MutableList<RideTrackFix>>()
    private val carryoverByPhoneMinute = TreeMap<Long, List<RideTrackFix>>().apply {
        putAll(initialCarryoverPhoneFixesByMinute)
    }
    private val pendingForcedSeals = ArrayDeque<ForcedSealPlan>()
    private val markers = mutableListOf<StandaloneRideMarker>()
    private val warnings = LinkedHashMap<String, StandaloneBoardWarning>()
    private var pendingBattery: StandaloneLastBattery? = null
    private var pendingOdometer: StandaloneLastOdometer? = null
    private var sessionLastBattery: StandaloneLastBattery? = null
    private var sessionLastOdometer: StandaloneLastOdometer? = null

    private var partialBatchId: String = newId().also(onActivePartialCreated)
    private var dirty = false
    private var flushGeneration = 0L
    private var samplesSinceFlush = 0
    private var storageFull = false
    private var writeFailure: String? = null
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

    val clockOffsetMs: Long
        get() = synchronized(lock) { activeClockOffsetMs }

    val stateSnapshot: RecorderStateSnapshot
        get() = synchronized(lock) { stateSnapshotLocked() }

    val isRecording: Boolean
        get() = synchronized(lock) { isActivelyRecordingLocked() }

    val isRecordingWanted: Boolean
        get() = synchronized(lock) { gate.isRecording }

    val activePartialId: String
        get() = synchronized(lock) { partialBatchId }

    val isDirty: Boolean
        get() = synchronized(lock) { dirty }

    val needsImmediateFlush: Boolean
        get() = synchronized(lock) {
            pendingForcedSeals.isNotEmpty() || (dirty && samplesSinceFlush >= PARTIAL_FLUSH_SAMPLE_THRESHOLD)
        }

    val isStorageFull: Boolean
        get() = synchronized(lock) { storageFull }

    val writeFailureReason: String?
        get() = synchronized(lock) { writeFailure }

    fun markStorageFull(full: Boolean): RecorderStateSnapshot = synchronized(lock) {
        storageFull = full
        stateSnapshotLocked()
    }

    fun markWriteFailed(reason: String): RecorderStateSnapshot = synchronized(lock) {
        writeFailure = reason
        dirty = true
        flushGeneration += 1
        stateSnapshotLocked()
    }

    fun clearWriteFailed(): RecorderStateSnapshot = synchronized(lock) {
        writeFailure = null
        stateSnapshotLocked()
    }

    fun markPartialFlushed(generation: Long): RecorderStateSnapshot = synchronized(lock) {
        if (flushGeneration == generation) {
            dirty = false
            samplesSinceFlush = 0
        }
        writeFailure = null
        stateSnapshotLocked()
    }

    fun applyInitialCarryoverPhoneFixes(carryover: Map<Long, List<RideTrackFix>>) {
        if (carryover.isEmpty()) return
        synchronized(lock) {
            for ((minute, fixes) in carryover) {
                val existing = carryoverByPhoneMinute[minute].orEmpty()
                carryoverByPhoneMinute[minute] = (existing + fixes)
                    .distinctBy { it.fixAtMs }
                    .sortedBy { it.fixAtMs }
                if (fixesByPhoneMinute.containsKey(minute)) {
                    markDirtyLocked(immediate = false)
                }
            }
        }
    }

    fun onBoardReady(): Boolean = synchronized(lock) {
        if (finished) return false
        checkWallClockJumpLocked()
        if (gate.boardReady(settings.autoRecording) && !storageFull) {
            val now = wallNowMs()
            gate.started(board.id, now)
            recordingStartedAtMs = now
            sampler.reset()
        }
        if (gate.isRecording) {
            appendMarkerLocked(MARKER_CONNECTED, null, null, wallNowMs(), elapsedNowMs())
        }
        isActivelyRecordingLocked()
    }

    fun setRecordingEnabled(enabled: Boolean): Boolean = synchronized(lock) {
        if (finished) return false
        checkWallClockJumpLocked()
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
        isActivelyRecordingLocked()
    }

    fun onTelemetry(frame: RefloatTelemetry, batteryPercent: Double?, idlePaused: Boolean) {
        synchronized(lock) {
            if (finished) return
            checkWallClockJumpLocked()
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
            if (idlePaused || !isActivelyRecordingLocked()) return
            val admission = sampler.admit(frame.lastPacketAt, force = false)
            if (admission == TelemetryAdmission.Skip) return
            val elapsed = elapsedNowMs().coerceAtLeast(0L)
            if (admission is TelemetryAdmission.PersistAfterGap) {
                appendMarkerLocked(MARKER_GAP, null, admission.gapMs, frame.lastPacketAt, elapsed)
            }
            val sample = ScaledTelemetry.from(
                frame.toCapture(boardId = board.id, canId = canId, elapsedRealtimeMs = elapsed),
            ).toSample()
            val phoneMinute = phoneMinuteStartMs(sample.capturedAtMs, activeClockOffsetMs)
            telemetryByPhoneMinute.getOrPut(phoneMinute) { mutableListOf() }.add(sample)
            markDirtyLocked(immediate = false)
            samplesSinceFlush += 1
        }
    }

    fun onGpsFix(snapshot: LocationSnapshot, idlePaused: Boolean) {
        synchronized(lock) {
            if (finished || idlePaused || !isActivelyRecordingLocked()) return
            checkWallClockJumpLocked()
            val fix = snapshot.toRideTrackFix()
            val phoneMinute = phoneMinuteStartMs(fix.fixAtMs, activeClockOffsetMs)
            fixesByPhoneMinute.getOrPut(phoneMinute) { mutableListOf() }.add(fix)
            markDirtyLocked(immediate = false)
            samplesSinceFlush += 1
        }
    }

    fun onFaultObserved(faultCode: Int?, atMs: Long): Boolean = synchronized(lock) {
        if (finished || !settings.vescFaultCollectionEnabled) return false
        checkWallClockJumpLocked()
        if (faultCode == null && faultStore.openLiveSync(board.id) == null) return false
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
        markDirtyLocked(immediate = true)
        true
    }

    fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) {
        synchronized(lock) {
            if (finished || kind != BoardWarningKind.CELL_SPREAD) return
            checkWallClockJumpLocked()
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
            markDirtyLocked(immediate = true)
        }
    }

    fun onOdometer(meters: Double, atMs: Long = wallNowMs()) {
        synchronized(lock) {
            if (finished) return
            checkWallClockJumpLocked()
            updateOdometerLocked(meters, atMs)
        }
    }

    fun onIdlePauseChanged(paused: Boolean) {
        synchronized(lock) {
            if (finished || !paused || !gate.isRecording) return
            checkWallClockJumpLocked()
            appendMarkerLocked(MARKER_AUTO_PAUSE, "Recording paused (idle)", null, wallNowMs(), elapsedNowMs())
        }
    }

    fun onConnectionLost(lastTelemetryAtMs: Long?, reason: String) {
        synchronized(lock) {
            if (finished) return
            checkWallClockJumpLocked()
            val markerAtMs = gate.connectionLostMarkerAt(lastTelemetryAtMs) ?: return
            appendMarkerLocked(MARKER_CONNECTION_LOST, reason, null, markerAtMs, elapsedNowMs())
        }
    }

    fun onError(message: String) {
        synchronized(lock) {
            if (finished || !gate.isRecording) return
            checkWallClockJumpLocked()
            appendMarkerLocked(MARKER_ERROR, message, null, wallNowMs(), elapsedNowMs())
        }
    }

    fun peekForcedSeal(): ForcedSealPlan? = synchronized(lock) {
        pendingForcedSeals.firstOrNull()
    }

    fun commitForcedSeal(plan: ForcedSealPlan) = synchronized(lock) {
        if (pendingForcedSeals.firstOrNull() === plan) {
            pendingForcedSeals.removeFirst()
        } else {
            pendingForcedSeals.removeAll { it === plan }
        }
        writeFailure = null
    }

    fun snapshotPartialForFlush(freshClockOffsetMs: Long = readClockOffsetMs()): PartialFlushSnapshot? = synchronized(lock) {
        if (finished || !dirty) return null
        checkWallClockJumpLocked()
        if (pendingForcedSeals.isNotEmpty()) return null
        if (freshClockOffsetMs != activeClockOffsetMs) rebucketLocked(freshClockOffsetMs)
        val batch = buildBatchLocked(
            batchId = partialBatchId,
            telemetryMinutes = telemetryByPhoneMinute.keys,
            fixMinutes = fixesByPhoneMinute.keys,
            includeState = true,
        )
        if (!batch.hasContent()) {
            dirty = false
            samplesSinceFlush = 0
            return null
        }
        PartialFlushSnapshot(batch = batch, generation = flushGeneration)
    }

    fun planRolloverIfDue(
        freshClockOffsetMs: Long = readClockOffsetMs(),
        forceBySize: Boolean = false,
    ): RolloverPlan? = synchronized(lock) {
        if (finished) return null
        checkWallClockJumpLocked()
        if (pendingForcedSeals.isNotEmpty()) return null
        if (freshClockOffsetMs != activeClockOffsetMs) rebucketLocked(freshClockOffsetMs)
        val allMinutes = TreeSet<Long>()
        allMinutes.addAll(telemetryByPhoneMinute.keys)
        allMinutes.addAll(fixesByPhoneMinute.keys)
        val completed: Set<Long> = if (forceBySize) {
            when {
                allMinutes.size > 1 -> allMinutes.headSet(allMinutes.last(), false).toSet()
                else -> allMinutes.toSet()
            }
        } else {
            if (allMinutes.size <= ROLLOVER_COMPLETED_MINUTES) return null
            val strictlyCompleted = allMinutes.headSet(allMinutes.last(), false)
            if (strictlyCompleted.size < ROLLOVER_COMPLETED_MINUTES) return null
            strictlyCompleted.toSet()
        }

        val completedTelemetryKeys = telemetryByPhoneMinute.keys.filter { it in completed }
        val completedFixKeys = fixesByPhoneMinute.keys.filter { it in completed }
        val sealedBatch = buildBatchLocked(
            batchId = partialBatchId,
            telemetryMinutes = completedTelemetryKeys,
            fixMinutes = completedFixKeys,
            includeState = true,
        )
        if (!sealedBatch.hasContent()) return null

        val sealedTelemetryTimestamps = completedTelemetryKeys.associateWith { minute ->
            telemetryByPhoneMinute[minute].orEmpty().mapTo(HashSet()) { it.capturedAtMs }
        }
        val sealedFixTimestamps = completedFixKeys.associateWith { minute ->
            fixesByPhoneMinute[minute].orEmpty().mapTo(HashSet()) { it.fixAtMs }
        }
        val sealedCarryover = completedFixKeys.associateWith { minute ->
            phoneFixesWithCarryoverForMinuteLocked(minute)
        }.filterValues { it.isNotEmpty() }

        RolloverPlan(
            sealedBatch = sealedBatch,
            oldPartialId = partialBatchId,
            sealedTelemetryTimestamps = sealedTelemetryTimestamps,
            sealedFixTimestamps = sealedFixTimestamps,
            sealedCarryoverByPhoneMinute = sealedCarryover,
            sealedMarkerCount = markers.size,
            sealedWarnings = LinkedHashMap(warnings),
            sealedFaultCaptures = faultCaptureStore.snapshotMap(),
            sealedClosedFaults = faultStore.closedSnapshotMap(),
            sealedBattery = pendingBattery,
            sealedOdometer = pendingOdometer,
        )
    }

    fun commitRollover(plan: RolloverPlan): String = synchronized(lock) {
        for ((minute, sealedTimestamps) in plan.sealedTelemetryTimestamps) {
            val bucket = telemetryByPhoneMinute[minute] ?: continue
            bucket.removeAll { it.capturedAtMs in sealedTimestamps }
            if (bucket.isEmpty()) telemetryByPhoneMinute.remove(minute)
        }
        for ((minute, sealedFixes) in plan.sealedCarryoverByPhoneMinute) {
            val existing = carryoverByPhoneMinute[minute].orEmpty()
            carryoverByPhoneMinute[minute] = (existing + sealedFixes)
                .distinctBy { it.fixAtMs }
                .sortedBy { it.fixAtMs }
        }
        for ((minute, sealedTimestamps) in plan.sealedFixTimestamps) {
            val bucket = fixesByPhoneMinute[minute] ?: continue
            bucket.removeAll { it.fixAtMs in sealedTimestamps }
            if (bucket.isEmpty()) fixesByPhoneMinute.remove(minute)
        }
        pruneInMemoryCarryoverLocked()

        val removeCount = plan.sealedMarkerCount.coerceAtMost(markers.size)
        if (removeCount > 0) markers.subList(0, removeCount).clear()

        for ((kind, warning) in plan.sealedWarnings) {
            if (warnings[kind] == warning) warnings.remove(kind)
        }
        faultCaptureStore.removeIfMatching(plan.sealedFaultCaptures)
        faultStore.removeClosedIfMatching(plan.sealedClosedFaults)
        if (pendingBattery == plan.sealedBattery) pendingBattery = null
        if (pendingOdometer == plan.sealedOdometer) pendingOdometer = null

        val nextId = newId()
        onActivePartialCreated(nextId)
        partialBatchId = nextId
        writeFailure = null
        dirty = hasUnsavedWorkingContentLocked()
        flushGeneration += 1
        samplesSinceFlush = 0
        nextId
    }

    fun finish(
        endMarker: String?,
        endMarkerMessage: String? = null,
        freshClockOffsetMs: Long = readClockOffsetMs(),
    ): FinishPlan = synchronized(lock) {
        val wasRecording = gate.isRecording
        val startedAt = recordingStartedAtMs
        val openFault = faultStore.snapshot().lastOrNull { it.clearedAtMs == null }
        if (!finished) {
            finished = true
            checkWallClockJumpLocked()
            if (freshClockOffsetMs != activeClockOffsetMs) rebucketLocked(freshClockOffsetMs)
            val now = wallNowMs()
            val elapsed = elapsedNowMs().coerceAtLeast(0L)
            if (wasRecording) {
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
        val finalCarryover = fixesByPhoneMinute.keys.associateWith { minute ->
            phoneFixesWithCarryoverForMinuteLocked(minute)
        }.filterValues { it.isNotEmpty() }
        dirty = false
        samplesSinceFlush = 0
        val baseSummary = StandaloneFinishSummary(
            finalBatchId = null,
            wasRecording = wasRecording,
            recordingStartedAtMs = startedAt,
            openFault = openFault,
            lastBattery = sessionLastBattery,
            lastOdometer = sessionLastOdometer,
            clockOffsetMs = activeClockOffsetMs,
        )
        FinishPlan(
            forcedSeals = pendingForcedSeals.toList(),
            finalBatch = batch,
            partialId = partialBatchId,
            carryoverByPhoneMinute = finalCarryover,
            baseSummary = baseSummary,
        )
    }

    private fun isActivelyRecordingLocked(): Boolean = gate.isRecording && !storageFull && writeFailure == null

    private fun stateSnapshotLocked(): RecorderStateSnapshot = RecorderStateSnapshot(
        recording = isActivelyRecordingLocked(),
        recordingWanted = gate.isRecording,
        storageFull = storageFull,
        writeFailure = writeFailure,
    )

    private fun markDirtyLocked(immediate: Boolean) {
        dirty = true
        flushGeneration += 1
        if (immediate) samplesSinceFlush = PARTIAL_FLUSH_SAMPLE_THRESHOLD
    }

    private fun checkWallClockJumpLocked() {
        val currentAnchor = wallNowMs() - elapsedNowMs()
        val drift = currentAnchor - batchWallMinusElapsedAnchorMs
        if (abs(drift) <= MAX_CLOCK_WALL_JUMP_MS) return
        val nextOffset = readClockOffsetMs()
        if (hasUnsavedWorkingContentLocked()) {
            val forced = buildForcedSealLocked()
            pendingForcedSeals.addLast(forced)
            for ((minute, fixes) in forced.carryoverByPhoneMinute) {
                val existing = carryoverByPhoneMinute[minute].orEmpty()
                carryoverByPhoneMinute[minute] = (existing + fixes)
                    .distinctBy { it.fixAtMs }
                    .sortedBy { it.fixAtMs }
            }
            telemetryByPhoneMinute.clear()
            fixesByPhoneMinute.clear()
            markers.clear()
            warnings.clear()
            faultCaptureStore.clear()
            faultStore.pruneClosedAfterEpochJump()
            pendingBattery = null
            pendingOdometer = null
            val nextId = newId()
            onActivePartialCreated(nextId)
            partialBatchId = nextId
            markDirtyLocked(immediate = true)
        }
        batchWallMinusElapsedAnchorMs = currentAnchor
        activeClockOffsetMs = nextOffset
    }

    private fun buildForcedSealLocked(): ForcedSealPlan {
        val sealedBatch = buildBatchLocked(
            batchId = partialBatchId,
            telemetryMinutes = telemetryByPhoneMinute.keys,
            fixMinutes = fixesByPhoneMinute.keys,
            includeState = true,
        )
        val carryover = fixesByPhoneMinute.keys.associateWith { minute ->
            phoneFixesWithCarryoverForMinuteLocked(minute)
        }.filterValues { it.isNotEmpty() }
        return ForcedSealPlan(
            sealedBatch = sealedBatch,
            oldPartialId = partialBatchId,
            carryoverByPhoneMinute = carryover,
        )
    }

    private fun rebucketLocked(newOffsetMs: Long) {
        val allSamples = telemetryByPhoneMinute.values.flatten()
        telemetryByPhoneMinute.clear()
        for (sample in allSamples) {
            val minute = phoneMinuteStartMs(sample.capturedAtMs, newOffsetMs)
            telemetryByPhoneMinute.getOrPut(minute) { mutableListOf() }.add(sample)
        }
        val allFixes = fixesByPhoneMinute.values.flatten()
        fixesByPhoneMinute.clear()
        for (fix in allFixes) {
            val minute = phoneMinuteStartMs(fix.fixAtMs, newOffsetMs)
            fixesByPhoneMinute.getOrPut(minute) { mutableListOf() }.add(fix)
        }
        activeClockOffsetMs = newOffsetMs
        if (hasUnsavedWorkingContentLocked()) markDirtyLocked(immediate = false)
    }

    private fun pruneInMemoryCarryoverLocked() {
        val latestMinute = listOfNotNull(
            telemetryByPhoneMinute.keys.maxOrNull(),
            fixesByPhoneMinute.keys.maxOrNull(),
        ).maxOrNull() ?: return
        val cutoff = latestMinute - CARRYOVER_EXPIRY_MS
        val iterator = carryoverByPhoneMinute.entries.iterator()
        while (iterator.hasNext()) {
            if (iterator.next().key < cutoff) iterator.remove()
        }
    }

    private fun hasUnsavedWorkingContentLocked(): Boolean =
        telemetryByPhoneMinute.isNotEmpty() ||
            fixesByPhoneMinute.isNotEmpty() ||
            markers.isNotEmpty() ||
            warnings.isNotEmpty() ||
            faultCaptureStore.snapshot().isNotEmpty() ||
            faultStore.snapshot().isNotEmpty() ||
            pendingBattery != null ||
            pendingOdometer != null

    private fun updateBatteryLocked(battery: StandaloneLastBattery) {
        val existingSession = sessionLastBattery
        if (existingSession == null || battery.at >= existingSession.at) {
            sessionLastBattery = battery
        }
        val existingPending = pendingBattery
        if (existingPending == null || battery.at >= existingPending.at) {
            pendingBattery = battery
            markDirtyLocked(immediate = false)
        }
    }

    private fun updateOdometerLocked(meters: Double, atMs: Long) {
        if (!meters.isFinite() || meters < 0.0) return
        val next = StandaloneLastOdometer(meters, atMs)
        val existingSession = sessionLastOdometer
        if (existingSession == null || atMs >= existingSession.at) {
            sessionLastOdometer = next
        }
        val existingPending = pendingOdometer
        if (existingPending == null || atMs >= existingPending.at) {
            pendingOdometer = next
            markDirtyLocked(immediate = false)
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
        markDirtyLocked(immediate = false)
    }

    private fun phoneFixesWithCarryoverForMinuteLocked(phoneMinuteMs: Long): List<RideTrackFix> {
        val carryover = carryoverByPhoneMinute[phoneMinuteMs].orEmpty()
        val current = fixesByPhoneMinute[phoneMinuteMs].orEmpty()
            .map { it.copy(fixAtMs = it.fixAtMs + activeClockOffsetMs) }
        return (carryover + current)
            .distinctBy { it.fixAtMs }
            .sortedBy { it.fixAtMs }
    }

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

        val rideTrackFixes = fixMinutes.flatMap { phoneMinute ->
            val raw = fixesByPhoneMinute[phoneMinute].orEmpty()
            val carryoverAsRaw = carryoverByPhoneMinute[phoneMinute].orEmpty().mapNotNull { phoneFix ->
                val shifted = phoneFix.fixAtMs - activeClockOffsetMs
                if (shifted < 0L) null else phoneFix.copy(fixAtMs = shifted)
            }
            carryoverAsRaw + raw
        }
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
            clockOffsetMs = activeClockOffsetMs,
            telemetryChunks = telemetryChunks,
            rideTrackChunks = rideTrackChunks,
            markers = if (includeState) markers.toList() else emptyList(),
            faultOccurrences = if (includeState) faultStore.snapshot() else emptyList(),
            faultCaptures = if (includeState) faultCaptureStore.snapshot() else emptyList(),
            boardWarnings = if (includeState) warnings.values.toList() else emptyList(),
            lastBattery = if (includeState) pendingBattery else null,
            lastOdometer = if (includeState) pendingOdometer else null,
        )
    }
}

/**
 * TODO(watchOS parity): watchOS standalone ride recorder arrives with #843.
 */
internal class StandaloneRideRecorder(
    private val board: StandaloneBoard,
    private val settings: StandaloneSettings,
    private val readClockOffsetMs: () -> Long,
    private val store: StandaloneBatchStore,
    private val onQueueChanged: (StandaloneQueueSnapshot) -> Unit,
    private val onBatchSealed: () -> Unit,
    private val onRecorderStateChanged: (RecorderStateSnapshot) -> Unit,
    initiallyFull: Boolean = false,
    private val softBatchBytes: Int = ROLLOVER_SOFT_BATCH_BYTES,
    private val wallNowMs: () -> Long = System::currentTimeMillis,
    private val elapsedNowMs: () -> Long = SystemClock::elapsedRealtime,
) {
    private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "vescape-wear-recorder") }
    private val immediateFlushScheduled = AtomicBoolean(false)
    private val core = StandaloneRideRecorderCore(
        board = board,
        settings = settings,
        readClockOffsetMs = readClockOffsetMs,
        wallNowMs = wallNowMs,
        elapsedNowMs = elapsedNowMs,
        onActivePartialCreated = { id -> store.registerActivePartial(id) },
    ).apply { if (initiallyFull) markStorageFull(true) }
    private var flushTimer: ScheduledFuture<*>? = null
    private var lastStorageLevel = if (initiallyFull) StandaloneStorageLevel.FULL else StandaloneStorageLevel.NORMAL
    @Volatile private var lastPublishedState: RecorderStateSnapshot = core.stateSnapshot
    @Volatile private var finishFuture: Future<StandaloneFinishSummary>? = null
    private val finishLock = Any()

    init {
        worker.execute {
            store.recoverPartials()
            val initialCarryover = HashMap<Long, List<RideTrackFix>>()
            val offset = readClockOffsetMs()
            val currentPhoneMinute = phoneMinuteStartMs(wallNowMs(), offset)
            for (minute in listOf(currentPhoneMinute - 60_000L, currentPhoneMinute)) {
                val fixes = store.carryoverPhoneFixesFor(board.id, minute)
                if (fixes.isNotEmpty()) initialCarryover[minute] = fixes
            }
            core.applyInitialCarryoverPhoneFixes(initialCarryover)
            val initialSnap = store.snapshot()
            lastStorageLevel = initialSnap.storageLevel
            val nextState = core.markStorageFull(initialSnap.storageLevel == StandaloneStorageLevel.FULL)
            onQueueChanged(initialSnap)
            emitStateIfChanged(nextState)
            if (initialSnap.storageLevel != StandaloneStorageLevel.NORMAL) {
                logStorageLevel(initialSnap.storageLevel)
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
    val stateSnapshot: RecorderStateSnapshot get() = core.stateSnapshot

    @get:MainThread
    val isRecording: Boolean get() = core.isRecording

    @get:MainThread
    val isRecordingWanted: Boolean get() = core.isRecordingWanted

    @get:MainThread
    val isStorageFull: Boolean get() = core.isStorageFull

    @get:MainThread
    val activePartialId: String get() = core.activePartialId

    @MainThread
    fun onQueueSnapshotChanged(snapshot: StandaloneQueueSnapshot) {
        val nextFull = snapshot.storageLevel == StandaloneStorageLevel.FULL
        val state = core.markStorageFull(nextFull)
        lastStorageLevel = snapshot.storageLevel
        emitStateIfChanged(state)
    }

    @MainThread
    fun onBoardReady(): Boolean {
        val recording = core.onBoardReady()
        emitStateIfChanged(core.stateSnapshot)
        scheduleFlushIfNeeded()
        return recording
    }

    @MainThread
    fun setRecordingEnabled(enabled: Boolean): Boolean {
        val recording = core.setRecordingEnabled(enabled)
        emitStateIfChanged(core.stateSnapshot)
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
        if (core.onFaultObserved(faultCode, atMs)) {
            triggerImmediateFlush()
        }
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
    fun finishAsync(
        endMarker: String?,
        endMarkerMessage: String? = null,
        onFinished: (StandaloneFinishSummary) -> Unit = {},
    ): Future<StandaloneFinishSummary> {
        synchronized(finishLock) {
            finishFuture?.let { existing -> return existing }
            flushTimer?.cancel(false)
            flushTimer = null
            val plan = core.finish(endMarker, endMarkerMessage, readClockOffsetMs())
            emitStateIfChanged(core.stateSnapshot)
            val future = worker.submit<StandaloneFinishSummary> {
                val summary = sealFinalWorker(plan)
                worker.shutdown()
                onFinished(summary)
                summary
            }
            finishFuture = future
            return future
        }
    }

    @MainThread
    fun finishBlocking(
        endMarker: String?,
        endMarkerMessage: String? = null,
        timeoutMs: Long = DESTROY_SEAL_TIMEOUT_MS,
    ): StandaloneFinishSummary {
        val fallback = core.stateSnapshot
        val future = finishAsync(endMarker, endMarkerMessage)
        return awaitFinish(timeoutMs) ?: StandaloneFinishSummary(
            finalBatchId = null,
            wasRecording = fallback.recordingWanted,
            recordingStartedAtMs = null,
            openFault = null,
            lastBattery = null,
            lastOdometer = null,
            clockOffsetMs = core.clockOffsetMs,
        )
    }

    @AnyThread
    fun awaitFinish(timeoutMs: Long = DESTROY_SEAL_TIMEOUT_MS): StandaloneFinishSummary? {
        val future = synchronized(finishLock) { finishFuture } ?: return null
        return try {
            future.get(timeoutMs, TimeUnit.MILLISECONDS)
        } catch (error: Exception) {
            WatchDiagnostics.post { recordStandaloneFailure("recorder seal", error) }
            null
        }
    }

    @AnyThread
    private fun scheduleFlushIfNeeded() {
        if (core.needsImmediateFlush) triggerImmediateFlush()
    }

    @AnyThread
    private fun triggerImmediateFlush() {
        if (worker.isShutdown) return
        if (!immediateFlushScheduled.compareAndSet(false, true)) return
        try {
            worker.execute {
                immediateFlushScheduled.set(false)
                flushWorker()
            }
        } catch (error: RuntimeException) {
            immediateFlushScheduled.set(false)
            WatchDiagnostics.post { recordStandaloneFailure("recorder flush schedule", error) }
        }
    }

    @WorkerThread
    private fun flushWorker() {
        while (true) {
            val forced = core.peekForcedSeal() ?: break
            val sealed = store.sealBatch(
                batch = forced.sealedBatch,
                deletePartialId = forced.oldPartialId,
                carryoverByPhoneMinute = forced.carryoverByPhoneMinute,
            )
            if (sealed == null) {
                val state = core.markWriteFailed("Could not save ride batch")
                emitStateIfChanged(state)
                publishQueueState()
                return
            }
            core.commitForcedSeal(forced)
            store.unregisterActivePartial(forced.oldPartialId)
            emitStateIfChanged(core.stateSnapshot)
            publishQueueState()
            onBatchSealed()
        }

        if (tryRolloverLocked(forceBySize = false)) return

        val partial = core.snapshotPartialForFlush(readClockOffsetMs()) ?: return
        val encodedSize = StandaloneRideBatchCodec.encode(partial.batch).size
        if (encodedSize >= softBatchBytes) {
            if (tryRolloverLocked(forceBySize = true)) return
        }
        val outcome = store.writePartial(partial.batch)
        handlePartialWriteOutcome(outcome, partial.generation)
        publishQueueState()
    }

    @WorkerThread
    private fun tryRolloverLocked(forceBySize: Boolean): Boolean {
        val rollover = core.planRolloverIfDue(readClockOffsetMs(), forceBySize = forceBySize) ?: return false
        val sealed = store.sealBatch(
            batch = rollover.sealedBatch,
            deletePartialId = rollover.oldPartialId,
            carryoverByPhoneMinute = rollover.sealedCarryoverByPhoneMinute,
        )
        if (sealed == null) {
            val state = core.markWriteFailed("Could not seal ride batch")
            emitStateIfChanged(state)
            publishQueueState()
            return true
        }
        core.commitRollover(rollover)
        store.unregisterActivePartial(rollover.oldPartialId)
        emitStateIfChanged(core.stateSnapshot)

        core.snapshotPartialForFlush(readClockOffsetMs())?.let { remaining ->
            val writeOutcome = store.writePartial(remaining.batch)
            handlePartialWriteOutcome(writeOutcome, remaining.generation)
        }
        publishQueueState()
        onBatchSealed()
        return true
    }

    @WorkerThread
    private fun sealFinalWorker(plan: FinishPlan): StandaloneFinishSummary {
        var sealedAny = false
        var lastSealedId: String? = null
        for (forced in plan.forcedSeals) {
            val sealed = store.sealBatch(
                batch = forced.sealedBatch,
                deletePartialId = forced.oldPartialId,
                carryoverByPhoneMinute = forced.carryoverByPhoneMinute,
            )
            if (sealed != null) {
                core.commitForcedSeal(forced)
                store.unregisterActivePartial(forced.oldPartialId)
                sealedAny = true
                lastSealedId = sealed.batchId
            }
        }
        val batch = plan.finalBatch
        val finalSealedId = if (batch != null) {
            val sealed = store.sealBatch(
                batch = batch,
                deletePartialId = plan.partialId,
                carryoverByPhoneMinute = plan.carryoverByPhoneMinute,
            )
            if (sealed != null) {
                sealedAny = true
                store.unregisterActivePartial(plan.partialId)
                sealed.batchId
            } else {
                store.unregisterActivePartial(plan.partialId)
                null
            }
        } else {
            store.deletePartial(plan.partialId)
            store.unregisterActivePartial(plan.partialId)
            lastSealedId
        }
        publishQueueState()
        if (sealedAny) onBatchSealed()
        return plan.baseSummary.copy(finalBatchId = finalSealedId)
    }

    @WorkerThread
    private fun handlePartialWriteOutcome(outcome: PartialWriteResult, generation: Long) {
        when (outcome) {
            is PartialWriteResult.Written -> {
                val hadFailure = core.writeFailureReason != null
                core.markPartialFlushed(generation)
                val state = core.markStorageFull(outcome.storageLevel == StandaloneStorageLevel.FULL)
                if (hadFailure) {
                    WatchDiagnostics.post { recordStandalone("ride storage write recovered", warn = false) }
                }
                emitStateIfChanged(state)
                reportStorageLevelChange(outcome.storageLevel)
            }
            PartialWriteResult.CapReached -> {
                val state = core.markStorageFull(true)
                emitStateIfChanged(state)
                reportStorageLevelChange(StandaloneStorageLevel.FULL)
            }
            is PartialWriteResult.Failed -> {
                val reason = outcome.error.message ?: "Storage write failed"
                val hadFailure = core.writeFailureReason != null
                val state = core.markWriteFailed(reason)
                emitStateIfChanged(state)
                if (!hadFailure) {
                    WatchDiagnostics.post { recordStandalone("recording write failed, retrying: $reason", warn = true) }
                }
            }
        }
    }

    @WorkerThread
    private fun reportStorageLevelChange(level: StandaloneStorageLevel) {
        if (level == lastStorageLevel) return
        lastStorageLevel = level
        if (level != StandaloneStorageLevel.NORMAL) {
            logStorageLevel(level)
        }
    }

    @WorkerThread
    private fun logStorageLevel(level: StandaloneStorageLevel) {
        val label = if (level == StandaloneStorageLevel.FULL) {
            "ride storage full (50 MB cap), sync with phone"
        } else {
            "ride storage almost full, sync with phone"
        }
        WatchDiagnostics.post { recordStandalone(label, warn = true) }
    }

    @WorkerThread
    private fun publishQueueState() {
        val snap = store.snapshot()
        val state = core.markStorageFull(snap.storageLevel == StandaloneStorageLevel.FULL)
        onQueueChanged(snap)
        emitStateIfChanged(state)
    }

    @AnyThread
    private fun emitStateIfChanged(next: RecorderStateSnapshot) {
        if (next == lastPublishedState) return
        lastPublishedState = next
        onRecorderStateChanged(next)
    }
}
