package app.vescape.wear

import app.vescape.core.location.LocationSnapshot
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.recording.mergeRideTrackFixes
import app.vescape.core.recording.mergeTelemetrySamples
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.standalone.StandaloneBoard
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneRideBatch
import app.vescape.core.standalone.StandaloneRideBatchCodec
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.standalone.floorMinuteStartMs
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import org.junit.Assert.assertTrue
import org.junit.Assert.fail

internal val BASE_MINUTE_MS = floorMinuteStartMs(1_700_000_040_000L)

internal fun testBoard(id: String = "board-1") = StandaloneBoard(
    id = id,
    name = "Floatwheel",
    bleId = "AA:BB:CC:DD:EE:01",
    transport = BoardTransport.Direct,
    linkIdentity = LinkIdentity(
        linkVersion = LinkIdentity.CURRENT_LINK_VERSION,
        hasBms = true,
        firmware = "6.05",
        refloatVersion = "Refloat 1.3.0",
        refloatBaseVersion = "1.3.0",
        controllerId = "ctrl-1",
    ),
)

internal fun testTelemetry(
    atMs: Long,
    speed: Double = 18.0,
    state: Int = 1,
    odometer: Double? = 1234.0,
) = RefloatTelemetry(
    hasFault = false,
    faultCode = 0,
    pitch = 1.0,
    roll = 0.2,
    balancePitch = 0.5,
    balanceCurrent = 5.0,
    speed = speed,
    batteryVoltage = 78.4,
    motorCurrent = 15.0,
    batteryCurrent = 10.0,
    erpm = 1200,
    dutyCycle = 0.45,
    state = state,
    switchState = 2,
    adc1 = 3.2,
    adc2 = 3.1,
    odometer = odometer,
    totalOdometer = odometer,
    tempMosfet = 36.0,
    tempMotor = 44.0,
    avgLatency = 12,
    pullRateHz = 10.0,
    lastPacketAt = atMs,
    location = null,
)

internal fun testFix(atMs: Long, latOffset: Double = 0.0) = LocationSnapshot(
    latitude = 51.1 + latOffset,
    longitude = 17.0 + latOffset,
    speedMps = 5.0,
    bearingDeg = 90.0,
    accuracyM = 5.0,
    altitudeM = 120.0,
    timestamp = atMs,
    precise = true,
    courseDeg = 90.0,
    courseSourceTimestamp = atMs,
)

internal fun testBatch(id: String, boardId: String = "board-1") = StandaloneRideBatch(
    batchId = id,
    boardId = boardId,
    lastBattery = StandaloneLastBattery(percent = 75.0, voltage = 78.0, at = BASE_MINUTE_MS),
)

internal fun awaitUntil(what: String, timeoutMs: Long = 10_000L, condition: () -> Boolean) {
    val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
    while (!condition()) {
        if (System.nanoTime() > deadline) fail("Timed out waiting for $what")
        Thread.sleep(5)
    }
}

internal class MergedRide(batches: List<StandaloneRideBatch>) {
    val batches = batches.map { it.normalizeClockOffset() }
    val samples: List<TelemetrySample>
    val fixes: List<RideTrackFix>
    val markers = this.batches.flatMap { it.markers }
    val faults = this.batches.flatMap { it.faultOccurrences }

    init {
        val telemetryByMinute = LinkedHashMap<Long, List<TelemetrySample>>()
        val fixesByMinute = LinkedHashMap<Long, List<RideTrackFix>>()
        for (batch in this.batches) {
            for (chunk in batch.telemetryChunks) {
                telemetryByMinute[chunk.minuteStartMs] = mergeTelemetrySamples(
                    telemetryByMinute[chunk.minuteStartMs].orEmpty(),
                    TelemetryChunkCodec.decode(chunk.payload),
                )
            }
            for (chunk in batch.rideTrackChunks) {
                fixesByMinute[chunk.minuteStartMs] = mergeRideTrackFixes(
                    fixesByMinute[chunk.minuteStartMs].orEmpty(),
                    RideTrackChunkCodec.decode(chunk.payload),
                )
            }
        }
        samples = telemetryByMinute.values.flatten().sortedBy { it.capturedAtMs }
        fixes = fixesByMinute.values.flatten().sortedBy { it.fixAtMs }
    }
}

/**
 * TODO(watchOS parity): the watchOS recorder tests arrive with #843.
 */
internal class RideHarness(
    val root: File,
    startWallMs: Long = BASE_MINUTE_MS + 1_000L,
    capBytes: Long = STANDALONE_QUEUE_CAP_BYTES,
    warnBytes: Long = STANDALONE_QUEUE_WARN_BYTES,
    softBatchBytes: Int = ROLLOVER_SOFT_BATCH_BYTES,
    settings: StandaloneSettings = StandaloneSettings(),
    initiallyFull: Boolean = false,
    prepareStore: (StandaloneBatchStore) -> Unit = {},
    readClockOffsetMs: (RideHarness) -> Long = { it.clockOffsetMs },
) {
    @Volatile var wallMs = startWallMs
    @Volatile var elapsedMs = 1_000_000L
    @Volatile var clockOffsetMs = 0L
    @Volatile var storeCrash: RuntimeException? = null
    @Volatile private var duringNextSeal: (() -> Unit)? = null
    val diagnostics = CopyOnWriteArrayList<String>()
    val states = CopyOnWriteArrayList<RecorderStateSnapshot>()
    val queues = CopyOnWriteArrayList<StandaloneQueueSnapshot>()
    val expectedPhoneTimesMs = ArrayList<Long>()
    private val startElapsedMs = elapsedMs
    private val startWallMs = startWallMs

    val store = StandaloneBatchStore(
        rootDir = root,
        nowMs = {
            val onRecorderThread = Thread.currentThread().name == "vescape-wear-recorder"
            if (onRecorderThread) storeCrash?.let { throw it }
            val action = duringNextSeal
            if (action != null && onRecorderThread) {
                duringNextSeal = null
                thread(name = "test-main", block = action).join()
            }
            wallMs
        },
        capBytes = capBytes,
        warnBytes = warnBytes,
        onDiagnostic = { text, _ -> diagnostics.add(text) },
    ).also(prepareStore)

    val recorder = StandaloneRideRecorder(
        board = testBoard(),
        settings = settings,
        readClockOffsetMs = { readClockOffsetMs(this) },
        store = store,
        onQueueChanged = { queues.add(it) },
        onBatchSealed = {},
        onRecorderStateChanged = { states.add(it) },
        initiallyFull = initiallyFull,
        softBatchBytes = softBatchBytes,
        wallNowMs = { wallMs },
        elapsedNowMs = { elapsedMs },
        onDiagnostic = { text, _ -> diagnostics.add(text) },
    )

    fun advance(ms: Long) {
        wallMs += ms
        elapsedMs += ms
    }

    fun jumpWall(ms: Long) {
        wallMs += ms
    }

    fun onNextSeal(action: () -> Unit) {
        duringNextSeal = action
    }

    fun ride(samples: Int, stepMs: Long = 600L, withFixes: Boolean = false, speed: (Int) -> Double = { 15.0 + it % 9 }) {
        repeat(samples) { i ->
            expectedPhoneTimesMs += startWallMs + (elapsedMs - startElapsedMs)
            recorder.onTelemetry(testTelemetry(wallMs, speed = speed(i)), 80.0, idlePaused = false)
            if (withFixes) recorder.onGpsFix(testFix(wallMs, i * 0.0001), idlePaused = false)
            advance(stepMs)
        }
    }

    fun finish(endMarker: String? = MARKER_DISCONNECTED): StandaloneFinishSummary {
        val done = CountDownLatch(1)
        var result: StandaloneFinishSummary? = null
        recorder.finishAsync(endMarker) {
            result = it
            done.countDown()
        }
        assertTrue("recorder never finished", done.await(10, TimeUnit.SECONDS))
        return result!!
    }

    fun partialFiles(): List<File> = File(root, "partials").listFiles().orEmpty().filter { it.name.endsWith(".json") }

    fun merged(except: Set<String> = emptySet()) = MergedRide(
        store.snapshot().records
            .filter { it.batchId !in except }
            .map { StandaloneRideBatchCodec.decode(store.batchFile(it.batchId).readBytes()) },
    )
}
