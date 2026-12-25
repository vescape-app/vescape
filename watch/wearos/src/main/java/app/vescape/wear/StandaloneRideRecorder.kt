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
import app.vescape.core.standalone.StandaloneRecordingIntent
import app.vescape.core.standalone.StandaloneRideBatch
import app.vescape.core.standalone.StandaloneRideBatchCodec
import app.vescape.core.standalone.StandaloneRideMarker
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.standalone.floorMinuteStartMs
import app.vescape.core.standalone.phoneMinuteStartMs
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSeverity
import java.util.Collections
import java.util.IdentityHashMap
import java.util.TreeMap
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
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
private const val FINAL_SEAL_ATTEMPTS = 3
private const val FINAL_SEAL_RETRY_MS = 250L

internal data class RecorderStateSnapshot(
    val recording: Boolean = false,
    val recordingWanted: Boolean = false,
    val storageFull: Boolean = false,
    val writeFailure: String? = null,
)

internal sealed interface RideSealResult {
    data class Sealed(val finalBatchId: String) : RideSealResult
    data object NothingToSeal : RideSealResult
    data class Failed(val reason: String) : RideSealResult
}

internal data class StandaloneFinishSummary(
    val seal: RideSealResult,
    val recordingIntent: StandaloneRecordingIntent,
    val recordingStartedAtMs: Long?,
    val openFault: VescFaultOccurrence?,
    val lastBattery: StandaloneLastBattery?,
    val lastOdometer: StandaloneLastOdometer?,
    val clockOffsetMs: Long,
)

internal data class RideContent(
    val samples: List<TelemetrySample>,
    val fixes: List<RideTrackFix>,
    val markers: List<StandaloneRideMarker>,
    val warnings: Map<String, StandaloneBoardWarning>,
    val faults: Map<String, VescFaultOccurrence>,
    val captures: Map<String, StandaloneFaultCapture>,
    val lastBattery: StandaloneLastBattery?,
    val lastOdometer: StandaloneLastOdometer?,
)

internal class RideSegment(val wallMinusElapsedMs: Long) {
    val samples = ArrayList<TelemetrySample>()
    val fixes = ArrayList<RideTrackFix>()
    val markers = ArrayList<StandaloneRideMarker>()
    val warnings = LinkedHashMap<String, StandaloneBoardWarning>()
    val faults = LinkedHashMap<String, VescFaultOccurrence>()
    val captures = LinkedHashMap<String, StandaloneFaultCapture>()
    var lastBattery: StandaloneLastBattery? = null
    var lastOdometer: StandaloneLastOdometer? = null

    val openFault: VescFaultOccurrence? get() = faults.values.lastOrNull { it.clearedAtMs == null }

    val isEmpty: Boolean
        get() = samples.isEmpty() && fixes.isEmpty() && markers.isEmpty() && warnings.isEmpty() &&
            faults.isEmpty() && captures.isEmpty() && lastBattery == null && lastOdometer == null

    fun content() = RideContent(
        samples = samples.toList(),
        fixes = fixes.toList(),
        markers = markers.toList(),
        warnings = LinkedHashMap(warnings),
        faults = LinkedHashMap(faults),
        captures = LinkedHashMap(captures),
        lastBattery = lastBattery,
        lastOdometer = lastOdometer,
    )

    fun removeSealed(sealed: RideContent) {
        val sealedItems = Collections.newSetFromMap(IdentityHashMap<Any, Boolean>())
        sealedItems.addAll(sealed.samples)
        sealedItems.addAll(sealed.fixes)
        samples.removeAll { it in sealedItems }
        fixes.removeAll { it in sealedItems }
        markers.subList(0, sealed.markers.size).clear()
        warnings.entries.removeAll { (kind, warning) -> sealed.warnings[kind] == warning }
        captures.entries.removeAll { (id, capture) -> sealed.captures[id] == capture }
        faults.entries.removeAll { (id, fault) -> fault.clearedAtMs != null && sealed.faults[id] == fault }
        if (lastBattery == sealed.lastBattery) lastBattery = null
        if (lastOdometer == sealed.lastOdometer) lastOdometer = null
    }
}

internal class RideSealPlan(
    val segment: RideSegment,
    val batch: StandaloneRideBatch,
    val carryoverByPhoneMinute: Map<Long, List<RideTrackFix>>,
    val content: RideContent,
    val wholeSegment: Boolean,
)

internal class RidePartial(val batch: StandaloneRideBatch, val generation: Long)

private class FinishedRide(
    val recordingIntent: StandaloneRecordingIntent,
    val recordingStartedAtMs: Long?,
    val openFault: VescFaultOccurrence?,
    val lastBattery: StandaloneLastBattery?,
    val lastOdometer: StandaloneLastOdometer?,
)

/**
 * TODO(watchOS parity): watchOS standalone ride recording arrives with #843.
 */
internal class StandaloneRideRecorderCore(
    private val board: StandaloneBoard,
    private val settings: StandaloneSettings,
    private val readClockOffsetMs: () -> Long,
    private val wallNowMs: () -> Long,
    private val elapsedNowMs: () -> Long,
    private val newId: () -> String = { UUID.randomUUID().toString() },
) {
    private val lock = Any()
    private val gate = RideRecordingGate()
    private val sampler = TelemetryRecordingSampler()
    private val faultCaptureTracker = VescFaultCaptureTracker(OpenSegmentFaults())
    private var faultTracker = newFaultTracker()
    private var faultClockMs = 0L
    private val canId: Int? = (board.transport as? BoardTransport.Can)?.canId

    private var open = RideSegment(wallNowMs() - elapsedNowMs())
    private val closed = ArrayDeque<RideSegment>()
    private var finishedRide: FinishedRide? = null

    private var sessionLastBattery: StandaloneLastBattery? = null
    private var sessionLastOdometer: StandaloneLastOdometer? = null
    private var recordingStartedAtMs: Long? = null
    private var stoppedByRider = false
    private var boardConnected = false
    private var lastPersistedAtMs: Long? = null
    private var lastFrameAtMs: Long? = null
    private var lastFrameShiftMs = 0L

    private var dirty = false
    private var generation = 0L
    private var samplesSinceFlush = 0
    private var flushRequested = false
    private var storageFull = false
    private var writeFailure: String? = null

    private val batchIds = IdentityHashMap<RideSegment, String>()
    private val carryoverByPhoneMinute = TreeMap<Long, List<RideTrackFix>>()
    private var phoneMinusElapsedMs = open.wallMinusElapsedMs
    private var clockFrozen = false

    init {
        gate.beginBoardSession(board.id, startRequested = false)
        faultCaptureTracker.setCollectionEnabled(settings.vescFaultCollectionEnabled)
    }

    @get:AnyThread
    val stateSnapshot: RecorderStateSnapshot
        get() = synchronized(lock) {
            RecorderStateSnapshot(
                recording = isActivelyRecordingLocked(),
                recordingWanted = gate.isRecording,
                storageFull = storageFull,
                writeFailure = writeFailure,
            )
        }

    @get:AnyThread
    val needsImmediateFlush: Boolean get() = synchronized(lock) { flushRequested }

    @AnyThread
    fun onBoardReady(): Boolean = synchronized(lock) {
        if (finishedRide != null) return false
        detectClockJumpLocked()
        boardConnected = true
        if (gate.isRecording || !storageFull) resumeOnReadyBoardLocked()
        isActivelyRecordingLocked()
    }

    @AnyThread
    fun setRecordingEnabled(enabled: Boolean): Boolean = synchronized(lock) {
        if (finishedRide != null) return false
        detectClockJumpLocked()
        if (enabled) {
            if (storageFull) return false
            if (gate.manualStart()) {
                startRecordingLocked()
                appendMarkerLocked(MARKER_CONNECTED, null, null, wallNowMs())
            }
        } else if (gate.isRecording) {
            appendMarkerLocked(MARKER_RECORDING_STOP, "Recording stopped", null, wallNowMs())
            gate.manualStop()
            stoppedByRider = true
            recordingStartedAtMs = null
        }
        flushRequested = true
        isActivelyRecordingLocked()
    }

    @AnyThread
    fun onTelemetry(frame: RefloatTelemetry, batteryPercent: Double?, idlePaused: Boolean) {
        synchronized(lock) {
            if (finishedRide != null) return
            detectClockJumpLocked()
            rememberFrameLocked(frame.lastPacketAt)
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
            lastPersistedAtMs = frame.lastPacketAt
            if (admission is TelemetryAdmission.PersistAfterGap) {
                appendMarkerLocked(MARKER_GAP, null, admission.gapMs, frame.lastPacketAt)
            }
            open.samples.add(
                ScaledTelemetry.from(
                    frame.toCapture(
                        boardId = board.id,
                        canId = canId,
                        elapsedRealtimeMs = elapsedNowMs().coerceAtLeast(0L),
                    ),
                ).toSample(),
            )
            countSampleLocked()
        }
    }

    @AnyThread
    fun onGpsFix(snapshot: LocationSnapshot, idlePaused: Boolean) {
        synchronized(lock) {
            if (finishedRide != null || idlePaused || !isActivelyRecordingLocked()) return
            detectClockJumpLocked()
            open.fixes.add(snapshot.toRideTrackFix())
            countSampleLocked()
        }
    }

    @AnyThread
    fun onFaultObserved(faultCode: Int?, atMs: Long) {
        synchronized(lock) {
            if (finishedRide != null || !settings.vescFaultCollectionEnabled) return
            detectClockJumpLocked()
            if (faultCode != null) rememberFrameLocked(atMs)
            if (faultCode == null && open.openFault == null) return
            faultClockMs = atMs
            runBlocking {
                if (faultCode != null) {
                    faultTracker.onActiveFault(board.id, faultCode)
                } else {
                    faultTracker.onFaultCleared(board.id)
                }
            }
            markDirtyLocked(immediate = true)
        }
    }

    @AnyThread
    fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) {
        synchronized(lock) {
            if (finishedRide != null || kind != BoardWarningKind.CELL_SPREAD) return
            detectClockJumpLocked()
            val now = wallNowMs()
            open.warnings[kind.wire] = open.warnings[kind.wire]?.copy(
                severity = severity,
                lastDetectedAtMs = now,
                payloadJson = payloadJson,
            ) ?: StandaloneBoardWarning(
                kind = kind.wire,
                severity = severity,
                firstDetectedAtMs = now,
                lastDetectedAtMs = now,
                payloadJson = payloadJson,
            )
            markDirtyLocked(immediate = true)
        }
    }

    @AnyThread
    fun onOdometer(meters: Double) {
        synchronized(lock) {
            if (finishedRide != null) return
            detectClockJumpLocked()
            updateOdometerLocked(meters, wallNowMs())
        }
    }

    @AnyThread
    fun onIdlePauseChanged(paused: Boolean) {
        synchronized(lock) {
            if (finishedRide != null || !paused || !gate.isRecording) return
            detectClockJumpLocked()
            appendMarkerLocked(MARKER_AUTO_PAUSE, "Recording paused (idle)", null, wallNowMs())
            flushRequested = true
        }
    }

    @AnyThread
    fun onConnectionLost(lastTelemetryAtMs: Long?, reason: String) {
        synchronized(lock) {
            if (finishedRide != null) return
            detectClockJumpLocked()
            boardConnected = false
            val lostAtMs = gate.connectionLostMarkerAt(lastTelemetryAtMs) ?: return
            val shiftMs = if (lostAtMs == lastFrameAtMs) lastFrameShiftMs else 0L
            appendMarkerLocked(MARKER_CONNECTION_LOST, reason, null, lostAtMs + shiftMs)
            flushRequested = true
        }
    }

    @AnyThread
    fun onError(message: String) {
        synchronized(lock) {
            if (finishedRide != null || !gate.isRecording) return
            detectClockJumpLocked()
            appendMarkerLocked(MARKER_ERROR, message, null, wallNowMs())
            flushRequested = true
        }
    }

    @AnyThread
    fun finish(endMarker: String?) {
        synchronized(lock) {
            if (finishedRide != null) return
            detectClockJumpLocked()
            if (gate.isRecording && endMarker != null) appendMarkerLocked(endMarker, null, null, wallNowMs())
            finishedRide = FinishedRide(
                recordingIntent = when {
                    gate.isRecording -> StandaloneRecordingIntent.CONTINUE
                    stoppedByRider -> StandaloneRecordingIntent.STOPPED
                    else -> StandaloneRecordingIntent.DEFAULT
                },
                recordingStartedAtMs = recordingStartedAtMs,
                openFault = open.openFault,
                lastBattery = sessionLastBattery,
                lastOdometer = sessionLastOdometer,
            )
            gate.endBoardSession()
            closeOpenLocked(nextWallMinusElapsedMs = open.wallMinusElapsedMs)
        }
    }

    @WorkerThread
    fun markStorageFull(full: Boolean) {
        synchronized(lock) {
            val freed = storageFull && !full
            storageFull = full
            if (freed && boardConnected && !gate.isRecording && finishedRide == null) {
                detectClockJumpLocked()
                resumeOnReadyBoardLocked()
            }
        }
    }

    @WorkerThread
    fun markWriteFailed(reason: String) {
        synchronized(lock) { writeFailure = reason }
    }

    @WorkerThread
    fun markPartialWritten(partial: RidePartial) {
        synchronized(lock) {
            if (generation == partial.generation) dirty = false
            writeFailure = null
        }
    }

    @WorkerThread
    fun beginFlush() {
        synchronized(lock) {
            flushRequested = false
            samplesSinceFlush = 0
        }
    }

    @WorkerThread
    fun refreshClock() {
        synchronized(lock) { if (finishedRide == null) detectClockJumpLocked() }
        if (clockFrozen) return
        while (true) {
            val wallMinusElapsedMs = currentWallMinusElapsedMs()
            val offsetMs = readClockOffsetMs()
            if (abs(currentWallMinusElapsedMs() - wallMinusElapsedMs) > MAX_CLOCK_WALL_JUMP_MS) continue
            val nextMs = offsetMs + wallMinusElapsedMs
            if (nextMs != phoneMinusElapsedMs) {
                phoneMinusElapsedMs = nextMs
                synchronized(lock) { if (!open.isEmpty) markDirtyLocked(immediate = false) }
            }
            return
        }
    }

    @WorkerThread
    fun addCarryover(phoneFixesByMinute: Map<Long, List<RideTrackFix>>) {
        for ((minute, fixes) in phoneFixesByMinute) {
            carryoverByPhoneMinute[minute] = mergePhoneFixes(carryoverByPhoneMinute[minute].orEmpty(), fixes)
        }
    }

    @WorkerThread
    fun nextClosedSeal(): RideSealPlan? {
        val (segment, content) = synchronized(lock) {
            while (closed.firstOrNull()?.isEmpty == true) batchIds.remove(closed.removeFirst())
            closed.firstOrNull()?.let { it to it.content() }
        } ?: return null
        return plan(segment, content, wholeSegment = true)
    }

    @WorkerThread
    fun nextRollover(forceBySize: Boolean): RideSealPlan? {
        val (segment, all) = synchronized(lock) {
            if (open.isEmpty) return null
            open to open.content()
        }
        val offsetMs = offsetMsOf(segment)
        val minutes = (all.samples.map { it.capturedAtMs } + all.fixes.map { it.fixAtMs })
            .mapTo(sortedSetOf()) { phoneMinuteStartMs(it, offsetMs) }
        if (minutes.isEmpty()) return null
        val completed = minutes.headSet(minutes.last())
        val sealed: Set<Long> = when {
            completed.size >= ROLLOVER_COMPLETED_MINUTES -> completed
            !forceBySize -> return null
            else -> completed.ifEmpty { minutes }
        }
        val content = all.copy(
            samples = all.samples.filter { phoneMinuteStartMs(it.capturedAtMs, offsetMs) in sealed },
            fixes = all.fixes.filter { phoneMinuteStartMs(it.fixAtMs, offsetMs) in sealed },
        )
        return plan(segment, content, wholeSegment = false)
    }

    @WorkerThread
    fun partial(): RidePartial? {
        val (segment, content, generation) = synchronized(lock) {
            if (!dirty || open.isEmpty) return null
            Triple(open, open.content(), generation)
        }
        return RidePartial(plan(segment, content, wholeSegment = false).batch, generation)
    }

    @WorkerThread
    fun withFreshBatchId(plan: RideSealPlan): RideSealPlan {
        batchIds.remove(plan.segment)
        return plan(plan.segment, plan.content, plan.wholeSegment)
    }

    @WorkerThread
    fun commitSeal(plan: RideSealPlan) {
        clockFrozen = true
        batchIds.remove(plan.segment)
        carryoverByPhoneMinute.putAll(plan.carryoverByPhoneMinute)
        if (carryoverByPhoneMinute.isNotEmpty()) {
            carryoverByPhoneMinute.headMap(carryoverByPhoneMinute.lastKey() - CARRYOVER_EXPIRY_MS).clear()
        }
        synchronized(lock) {
            if (plan.wholeSegment) closed.remove(plan.segment) else plan.segment.removeSealed(plan.content)
            writeFailure = null
            dirty = !open.isEmpty
            generation += 1
        }
    }

    @WorkerThread
    fun abandonSeal(plan: RideSealPlan) {
        batchIds.remove(plan.segment)
        synchronized(lock) { closed.remove(plan.segment) }
    }

    @WorkerThread
    fun finishSummary(seal: RideSealResult): StandaloneFinishSummary {
        val (ride, offsetMs) = synchronized(lock) { checkNotNull(finishedRide) to offsetMsOf(open) }
        return StandaloneFinishSummary(
            seal = seal,
            recordingIntent = ride.recordingIntent,
            recordingStartedAtMs = ride.recordingStartedAtMs,
            openFault = ride.openFault,
            lastBattery = ride.lastBattery,
            lastOdometer = ride.lastOdometer,
            clockOffsetMs = offsetMs,
        )
    }

    private fun isActivelyRecordingLocked(): Boolean = gate.isRecording && !storageFull && writeFailure == null

    private fun resumeOnReadyBoardLocked() {
        if (gate.boardReady(settings.autoRecording)) startRecordingLocked()
        if (gate.isRecording) appendMarkerLocked(MARKER_CONNECTED, null, null, wallNowMs())
    }

    private fun startRecordingLocked() {
        val now = wallNowMs()
        gate.started(board.id, now)
        recordingStartedAtMs = now
        stoppedByRider = false
        sampler.reset()
        lastPersistedAtMs = null
    }

    private fun countSampleLocked() {
        markDirtyLocked(immediate = false)
        samplesSinceFlush += 1
        if (samplesSinceFlush >= PARTIAL_FLUSH_SAMPLE_THRESHOLD) flushRequested = true
    }

    private fun markDirtyLocked(immediate: Boolean) {
        dirty = true
        generation += 1
        if (immediate) flushRequested = true
    }

    private fun rememberFrameLocked(atMs: Long) {
        lastFrameAtMs = atMs
        lastFrameShiftMs = 0L
    }

    private fun detectClockJumpLocked() {
        val wallMinusElapsedMs = wallNowMs() - elapsedNowMs()
        val driftMs = wallMinusElapsedMs - open.wallMinusElapsedMs
        if (abs(driftMs) <= MAX_CLOCK_WALL_JUMP_MS) return
        val openFault = open.openFault
        closeOpenLocked(nextWallMinusElapsedMs = wallMinusElapsedMs)
        if (openFault != null) {
            open.faults[openFault.id] = openFault.copy(
                occurredAtMs = openFault.occurredAtMs + driftMs,
                lastObservedAtMs = openFault.lastObservedAtMs + driftMs,
            )
        }
        faultTracker = newFaultTracker()
        val preRoll = faultCaptureTracker.buffer.snapshot()
        faultCaptureTracker.clearBuffer()
        preRoll.forEach { faultCaptureTracker.recordSample(it.copy(capturedAtMs = it.capturedAtMs + driftMs)) }
        sessionLastBattery = sessionLastBattery?.let { it.copy(at = it.at + driftMs) }
        sessionLastOdometer = sessionLastOdometer?.let { it.copy(at = it.at + driftMs) }
        recordingStartedAtMs = recordingStartedAtMs?.plus(driftMs)
        lastFrameShiftMs += driftMs
        sampler.reset()
        lastPersistedAtMs = lastPersistedAtMs?.plus(driftMs)?.also { sampler.admit(it, force = true) }
        dirty = !open.isEmpty
        generation += 1
        flushRequested = true
    }

    private fun closeOpenLocked(nextWallMinusElapsedMs: Long) {
        if (!open.isEmpty) closed.addLast(open)
        open = RideSegment(nextWallMinusElapsedMs)
    }

    private fun newFaultTracker() = VescFaultOccurrenceTracker(
        store = OpenSegmentFaults(),
        now = { faultClockMs },
        newId = newId,
    ).apply {
        collectionEnabled = settings.vescFaultCollectionEnabled
        onOccurrenceOpened = { faultCaptureTracker.capturePast(it.id, it.boardId, it.occurredAtMs) }
    }

    private fun updateBatteryLocked(battery: StandaloneLastBattery) {
        if (battery.at < (sessionLastBattery?.at ?: battery.at)) return
        sessionLastBattery = battery
        open.lastBattery = battery
        markDirtyLocked(immediate = false)
    }

    private fun updateOdometerLocked(meters: Double, atMs: Long) {
        if (!meters.isFinite() || meters < 0.0 || atMs < (sessionLastOdometer?.at ?: atMs)) return
        val odometer = StandaloneLastOdometer(meters, atMs)
        sessionLastOdometer = odometer
        open.lastOdometer = odometer
        markDirtyLocked(immediate = false)
    }

    private fun appendMarkerLocked(type: String, message: String?, gapMs: Long?, occurredAtMs: Long) {
        open.markers.add(
            StandaloneRideMarker(
                occurredAtMs = occurredAtMs,
                elapsedRealtimeMs = elapsedNowMs().coerceAtLeast(0L),
                type = type,
                message = message,
                gapMs = gapMs,
            ),
        )
        markDirtyLocked(immediate = false)
    }

    private fun currentWallMinusElapsedMs(): Long {
        val currentMs = wallNowMs() - elapsedNowMs()
        val segmentMs = synchronized(lock) { open.wallMinusElapsedMs }
        return if (abs(currentMs - segmentMs) <= MAX_CLOCK_WALL_JUMP_MS) segmentMs else currentMs
    }

    private fun offsetMsOf(segment: RideSegment): Long = phoneMinusElapsedMs - segment.wallMinusElapsedMs

    private fun plan(segment: RideSegment, content: RideContent, wholeSegment: Boolean): RideSealPlan {
        val offsetMs = offsetMsOf(segment)
        val wholeMinutes = content.fixes
            .map { it.copy(fixAtMs = it.fixAtMs + offsetMs) }
            .groupBy { floorMinuteStartMs(it.fixAtMs) }
            .mapValues { (minute, fixes) -> mergePhoneFixes(carryoverByPhoneMinute[minute].orEmpty(), fixes) }
        val batch = StandaloneRideBatch(
            batchId = batchIds.getOrPut(segment, newId),
            boardId = board.id,
            controllerId = board.controllerId,
            clockOffsetMs = offsetMs,
            telemetryChunks = content.samples
                .distinctBy { it.capturedAtMs }
                .sortedBy { it.capturedAtMs }
                .toMinuteChunks({ it.capturedAtMs }, TelemetryChunkCodec.VERSION, TelemetryChunkCodec::encode),
            rideTrackChunks = wholeMinutes.values.flatten()
                .map { it.copy(fixAtMs = it.fixAtMs - offsetMs) }
                .filter { it.fixAtMs >= 0L }
                .sortedBy { it.fixAtMs }
                .toMinuteChunks({ it.fixAtMs }, RideTrackChunkCodec.VERSION, RideTrackChunkCodec::encode),
            markers = content.markers,
            faultOccurrences = content.faults.values.toList(),
            faultCaptures = content.captures.values.toList(),
            boardWarnings = content.warnings.values.toList(),
            lastBattery = content.lastBattery,
            lastOdometer = content.lastOdometer,
        )
        return RideSealPlan(segment, batch, wholeMinutes, content, wholeSegment)
    }

    private fun mergePhoneFixes(earlier: List<RideTrackFix>, later: List<RideTrackFix>): List<RideTrackFix> =
        (earlier + later).distinctBy { it.fixAtMs }.sortedBy { it.fixAtMs }

    private fun <T> List<T>.toMinuteChunks(
        atMs: (T) -> Long,
        codecVersion: Int,
        encode: (List<T>) -> ByteArray,
    ): List<StandaloneMinuteChunk> = groupBy { floorMinuteStartMs(atMs(it)) }
        .map { (minute, items) -> StandaloneMinuteChunk(minute, codecVersion, encode(items)) }

    private inner class OpenSegmentFaults : VescFaultStore, VescFaultCaptureStore {
        override suspend fun getForBoard(boardId: String) = open.faults.values.filter { it.boardId == boardId }
        override suspend fun getAll() = open.faults.values.toList()
        override suspend fun openLive(boardId: String) = open.openFault

        override suspend fun upsert(occurrence: VescFaultOccurrence) {
            open.faults[occurrence.id] = occurrence
        }

        override suspend fun setDismissed(id: String, dismissed: Boolean): Boolean {
            open.faults[id] = open.faults[id]?.copy(dismissed = dismissed) ?: return false
            return true
        }

        override suspend fun saveCapture(capture: VescFaultCapture, samples: List<VescFaultCaptureSample>) {
            open.captures[capture.occurrenceId] = StandaloneFaultCapture(capture, samples)
        }

        override suspend fun getCapture(occurrenceId: String) = open.captures[occurrenceId]?.capture
        override suspend fun getSamples(occurrenceId: String) = open.captures[occurrenceId]?.samples.orEmpty()
    }
}

/**
 * TODO(watchOS parity): watchOS standalone ride recorder arrives with #843.
 */
internal class StandaloneRideRecorder(
    private val board: StandaloneBoard,
    settings: StandaloneSettings,
    private val readClockOffsetMs: () -> Long,
    private val store: StandaloneBatchStore,
    private val onQueueChanged: (StandaloneQueueSnapshot) -> Unit,
    private val onBatchSealed: () -> Unit,
    private val onRecorderStateChanged: (RecorderStateSnapshot) -> Unit,
    initiallyFull: Boolean = false,
    private val softBatchBytes: Int = ROLLOVER_SOFT_BATCH_BYTES,
    private val wallNowMs: () -> Long = System::currentTimeMillis,
    elapsedNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val onDiagnostic: (String, Boolean) -> Unit = { text, warn ->
        WatchDiagnostics.post { recordStandalone(text, warn) }
    },
) {
    private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "vescape-wear-recorder") }
    private val flushQueued = AtomicBoolean(false)
    private val core = StandaloneRideRecorderCore(board, settings, readClockOffsetMs, wallNowMs, elapsedNowMs)
        .apply { markStorageFull(initiallyFull) }
    private val livePartialIds = HashSet<String>()
    private val finished = CountDownLatch(1)
    private var finishing = false
    private var lastSealedBatchId: String? = null
    private var lastStorageLevel = StandaloneStorageLevel.NORMAL
    @Volatile private var lastPublishedState: RecorderStateSnapshot = core.stateSnapshot

    init {
        worker.execute { guarded("ride recorder start", ::start) }
    }

    private val flushTimer = worker.scheduleWithFixedDelay(
        { guarded("ride flush", ::flush) },
        PARTIAL_FLUSH_INTERVAL_MS,
        PARTIAL_FLUSH_INTERVAL_MS,
        TimeUnit.MILLISECONDS,
    )

    @get:MainThread
    val stateSnapshot: RecorderStateSnapshot get() = core.stateSnapshot

    @MainThread
    fun onBoardReady(): Boolean = core.onBoardReady().also { afterEvent() }

    @MainThread
    fun setRecordingEnabled(enabled: Boolean): Boolean = core.setRecordingEnabled(enabled).also { afterEvent() }

    @MainThread
    fun onTelemetry(frame: RefloatTelemetry, batteryPercent: Double?, idlePaused: Boolean) {
        core.onTelemetry(frame, batteryPercent, idlePaused)
        afterEvent()
    }

    @MainThread
    fun onGpsFix(snapshot: LocationSnapshot, idlePaused: Boolean) {
        core.onGpsFix(snapshot, idlePaused)
        afterEvent()
    }

    @MainThread
    fun onFaultObserved(faultCode: Int?, atMs: Long) {
        core.onFaultObserved(faultCode, atMs)
        afterEvent()
    }

    @MainThread
    fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) {
        core.onBoardWarning(kind, severity, payloadJson)
        afterEvent()
    }

    @MainThread
    fun onOdometer(meters: Double) = core.onOdometer(meters)

    @MainThread
    fun onIdlePauseChanged(paused: Boolean) {
        core.onIdlePauseChanged(paused)
        afterEvent()
    }

    @MainThread
    fun onConnectionLost(lastTelemetryAtMs: Long?, reason: String) {
        core.onConnectionLost(lastTelemetryAtMs, reason)
        afterEvent()
    }

    @MainThread
    fun onError(message: String) {
        core.onError(message)
        afterEvent()
    }

    @MainThread
    fun finishAsync(endMarker: String?, onFinished: (StandaloneFinishSummary) -> Unit) {
        check(!finishing) { "Ride recorder already finished" }
        finishing = true
        flushTimer.cancel(false)
        core.finish(endMarker)
        worker.execute {
            var seal: RideSealResult = RideSealResult.Failed("Ride save did not complete")
            try {
                seal = sealRemaining()
            } catch (error: RuntimeException) {
                seal = RideSealResult.Failed(describe(error))
                onDiagnostic("ride save failed: ${describe(error)}", true)
            } finally {
                livePartialIds.forEach(store::unregisterActivePartial)
                worker.shutdown()
                onFinished(core.finishSummary(seal))
                finished.countDown()
            }
        }
    }

    @AnyThread
    fun awaitFinished(timeoutMs: Long): Boolean = finished.await(timeoutMs, TimeUnit.MILLISECONDS)

    @MainThread
    private fun afterEvent() {
        emitStateIfChanged()
        if (finishing || !core.needsImmediateFlush || !flushQueued.compareAndSet(false, true)) return
        worker.execute {
            flushQueued.set(false)
            guarded("ride flush", ::flush)
        }
    }

    @WorkerThread
    private fun guarded(step: String, block: () -> Unit) {
        try {
            block()
        } catch (error: RuntimeException) {
            onDiagnostic("$step failed: ${describe(error)}", true)
            core.markWriteFailed(describe(error))
            emitStateIfChanged()
        }
    }

    private fun describe(error: Throwable): String = error.message ?: error.javaClass.simpleName

    @WorkerThread
    private fun start() {
        store.recoverPartials()
        core.refreshClock()
        val currentMinuteMs = phoneMinuteStartMs(wallNowMs(), readClockOffsetMs())
        core.addCarryover(
            listOf(currentMinuteMs - 60_000L, currentMinuteMs)
                .associateWith { store.carryoverPhoneFixesFor(board.id, it) }
                .filterValues { it.isNotEmpty() },
        )
        publishQueueState()
    }

    @WorkerThread
    private fun flush() {
        core.beginFlush()
        core.refreshClock()
        while (true) {
            val plan = core.nextClosedSeal() ?: core.nextRollover(forceBySize = false) ?: break
            if (sealReporting(plan) !is BatchSealResult.Sealed) return
        }
        var partial = core.partial()
        if (partial != null && StandaloneRideBatchCodec.encode(partial.batch).size >= softBatchBytes) {
            val plan = core.nextRollover(forceBySize = true)
            if (plan != null && sealReporting(plan) !is BatchSealResult.Sealed) return
            partial = core.partial()
        }
        if (partial != null) {
            writePartial(partial)
            publishQueueState()
        } else if (core.stateSnapshot.storageFull) {
            publishQueueState()
        }
    }

    @WorkerThread
    private fun writePartial(partial: RidePartial) {
        val batchId = partial.batch.batchId
        if (livePartialIds.add(batchId)) store.registerActivePartial(batchId)
        when (val outcome = store.writePartial(partial.batch)) {
            PartialWriteResult.Written -> {
                if (core.stateSnapshot.writeFailure != null) onDiagnostic("ride storage write recovered", false)
                core.markPartialWritten(partial)
            }
            PartialWriteResult.CapReached -> Unit
            is PartialWriteResult.Failed -> reportWriteFailure(describe(outcome.error))
        }
    }

    @WorkerThread
    private fun sealReporting(plan: RideSealPlan): BatchSealResult {
        val result = seal(plan)
        if (result is BatchSealResult.Failed) {
            reportWriteFailure(result.reason)
            publishQueueState()
        }
        return result
    }

    @WorkerThread
    private fun seal(first: RideSealPlan): BatchSealResult {
        val partialId = first.batch.batchId
        var plan = first
        var result = store.sealBatch(plan.batch, partialId, plan.carryoverByPhoneMinute)
        if (result == BatchSealResult.IdInUse) {
            plan = core.withFreshBatchId(first)
            result = store.sealBatch(plan.batch, partialId, plan.carryoverByPhoneMinute)
        }
        if (result is BatchSealResult.Sealed) {
            core.commitSeal(plan)
            lastSealedBatchId = result.record.batchId
            livePartialIds.remove(partialId)
            store.unregisterActivePartial(partialId)
            publishQueueState()
            onBatchSealed()
        }
        return result
    }

    @WorkerThread
    private fun sealRemaining(): RideSealResult {
        core.refreshClock()
        var failure: String? = null
        while (true) {
            var plan = core.nextClosedSeal() ?: break
            var result = sealForFinish(plan)
            var attempts = 1
            while (result !is BatchSealResult.Sealed && attempts < FINAL_SEAL_ATTEMPTS) {
                Thread.sleep(FINAL_SEAL_RETRY_MS)
                plan = checkNotNull(core.nextClosedSeal())
                result = sealForFinish(plan)
                attempts += 1
            }
            if (result is BatchSealResult.Sealed) continue
            failure = failure ?: (result as? BatchSealResult.Failed)?.reason ?: "Batch id in use"
            val kept = store.writePartial(plan.batch, ignoreCap = true) == PartialWriteResult.Written
            onDiagnostic("ride save failed${if (kept) ", will recover" else ""}: $failure", true)
            core.abandonSeal(plan)
        }
        publishQueueState()
        failure?.let { return RideSealResult.Failed(it) }
        return lastSealedBatchId?.let(RideSealResult::Sealed) ?: RideSealResult.NothingToSeal
    }

    @WorkerThread
    private fun sealForFinish(plan: RideSealPlan): BatchSealResult = try {
        seal(plan)
    } catch (error: RuntimeException) {
        onDiagnostic("ride save attempt failed: ${describe(error)}", true)
        BatchSealResult.Failed(describe(error))
    }

    @WorkerThread
    private fun reportWriteFailure(reason: String) {
        if (core.stateSnapshot.writeFailure == null) onDiagnostic("recording write failed, retrying: $reason", true)
        core.markWriteFailed(reason)
        emitStateIfChanged()
    }

    @WorkerThread
    private fun publishQueueState() {
        val snapshot = store.snapshot()
        core.markStorageFull(snapshot.storageLevel == StandaloneStorageLevel.FULL)
        if (snapshot.storageLevel != lastStorageLevel) {
            lastStorageLevel = snapshot.storageLevel
            when (snapshot.storageLevel) {
                StandaloneStorageLevel.FULL -> onDiagnostic("ride storage full (50 MB cap), sync with phone", true)
                StandaloneStorageLevel.NEAR_FULL -> onDiagnostic("ride storage almost full, sync with phone", true)
                StandaloneStorageLevel.NORMAL -> Unit
            }
        }
        onQueueChanged(snapshot)
        emitStateIfChanged()
    }

    @AnyThread
    private fun emitStateIfChanged() {
        val next = core.stateSnapshot
        if (next == lastPublishedState) return
        lastPublishedState = next
        onRecorderStateChanged(next)
    }
}
