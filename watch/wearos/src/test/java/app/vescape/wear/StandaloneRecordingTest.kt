package app.vescape.wear

import android.location.LocationManager
import app.vescape.core.connection.BoardPhase
import app.vescape.core.location.LocationSnapshot
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.mergeRideTrackFixes
import app.vescape.core.recording.mergeTelemetrySamples
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.ClockPong
import app.vescape.core.standalone.DEFAULT_CLOCK_OFFSET_MS
import app.vescape.core.standalone.STANDALONE_MINUTE_BUCKET_MS
import app.vescape.core.standalone.StandaloneBoard
import app.vescape.core.standalone.StandaloneRideBatchCodec
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.standalone.floorMinuteStartMs
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSeverity
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class StandaloneRecordingTest {
    @Rule
    @JvmField
    val tempFolder = TemporaryFolder()

    private val baseMinuteMs = floorMinuteStartMs(1_700_000_040_000L)

    private fun testBoard(id: String = "board-1") = StandaloneBoard(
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

    private fun telemetry(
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

    private fun fix(atMs: Long, latOffset: Double = 0.0) = LocationSnapshot(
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

    @Test
    fun `records 2Hz telemetry, GPS, full markers, faults with 5s captures, cell-spread warnings, and stats`() {
        var wallMs = baseMinuteMs + 1_000L
        var elapsedMs = 1_000L
        var seq = 0
        val core = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { 0L },
            wallNowMs = { wallMs },
            elapsedNowMs = { elapsedMs },
            newId = { "id-${++seq}" },
        )

        assertTrue(core.onBoardReady())
        core.onTelemetry(telemetry(atMs = wallMs, odometer = 1000.0), batteryPercent = 85.0, idlePaused = false)
        wallMs += 200L
        elapsedMs += 200L
        core.onTelemetry(telemetry(atMs = wallMs, odometer = 1001.0), batteryPercent = 85.0, idlePaused = false)
        wallMs += 400L
        elapsedMs += 400L
        core.onTelemetry(telemetry(atMs = wallMs, odometer = 1005.0), batteryPercent = 84.5, idlePaused = false)
        core.onGpsFix(fix(wallMs), idlePaused = false)

        core.onIdlePauseChanged(true)
        wallMs += 1_000L
        elapsedMs += 1_000L
        core.onTelemetry(telemetry(atMs = wallMs, speed = 0.0, state = 0), batteryPercent = 84.0, idlePaused = true)
        core.onGpsFix(fix(wallMs, 0.001), idlePaused = true)
        core.onIdlePauseChanged(false)

        wallMs += 1_000L
        elapsedMs += 1_000L
        assertTrue(core.onFaultObserved(faultCode = 5, atMs = wallMs))
        wallMs += 1_200L
        elapsedMs += 1_200L
        assertTrue(core.onFaultObserved(faultCode = 5, atMs = wallMs))
        wallMs += 1_000L
        elapsedMs += 1_000L
        assertTrue(core.onFaultObserved(faultCode = null, atMs = wallMs))

        core.onBoardWarning(
            BoardWarningKind.CELL_SPREAD,
            BoardWarningSeverity.WARN,
            """{"peakSpread":0.22,"worstGroup":3}""",
        )
        wallMs += 500L
        elapsedMs += 500L
        core.onBoardWarning(
            BoardWarningKind.CELL_SPREAD,
            BoardWarningSeverity.CRITICAL,
            """{"peakSpread":0.42,"worstGroup":3}""",
        )
        core.onBoardWarning(
            BoardWarningKind.FOOTPAD_DISABLED,
            BoardWarningSeverity.WARN,
            """{"ignored":true}""",
        )
        core.onOdometer(1050.0, atMs = wallMs)

        core.onConnectionLost(wallMs, "link dropped")
        core.onConnectionLost(wallMs, "link dropped again")

        wallMs += 95_000L
        elapsedMs += 95_000L
        core.onTelemetry(telemetry(atMs = wallMs, odometer = 1090.0), batteryPercent = 82.0, idlePaused = false)
        core.onError("transient ble error")

        val plan = core.finish(
            endMarker = MARKER_RECORDING_STOP,
            endMarkerMessage = "Recording stopped",
        )
        val batch = requireNotNull(plan.finalBatch)
        assertTrue(plan.baseSummary.wasRecording)
        assertNull(plan.baseSummary.finalBatchId)

        val decodedSamples = batch.telemetryChunks.flatMap { TelemetryChunkCodec.decode(it.payload) }
        assertEquals(3, decodedSamples.size)

        val decodedFixes = batch.rideTrackChunks.flatMap { RideTrackChunkCodec.decode(it.payload) }
        assertEquals(1, decodedFixes.size)

        val markerTypes = batch.markers.map { it.type }
        assertEquals(
            listOf(
                MARKER_CONNECTED,
                MARKER_AUTO_PAUSE,
                MARKER_CONNECTION_LOST,
                MARKER_GAP,
                MARKER_ERROR,
                MARKER_RECORDING_STOP,
            ),
            markerTypes,
        )
        assertEquals(1, batch.faultOccurrences.size)
        assertEquals(5, batch.faultOccurrences.single().code)
        assertNotNull(batch.faultOccurrences.single().clearedAtMs)
        assertEquals(1, batch.faultCaptures.size)
        assertTrue(batch.faultCaptures.single().samples.size >= 2)

        assertEquals(1, batch.boardWarnings.size)
        assertEquals(BoardWarningKind.CELL_SPREAD.wire, batch.boardWarnings.single().kind)
        assertEquals(BoardWarningSeverity.CRITICAL, batch.boardWarnings.single().severity)

        assertEquals(82.0, batch.lastBattery!!.percent, 1e-6)
        assertEquals(1090.0, batch.lastOdometer!!.meters, 1e-6)
    }

    @Test
    fun `H1 watch GPS stamps fixes on watch wall clock and rejects NETWORK_PROVIDER`() {
        val wallNowMs = 1_700_000_050_000L
        val elapsedNowMs = 10_000L
        val skewedSatelliteTimeMs = wallNowMs + 60_000L

        val gpsFix = watchLocationDataToSnapshot(
            provider = LocationManager.GPS_PROVIDER,
            latitude = 51.1,
            longitude = 17.0,
            accuracyM = 6.0,
            speedMps = 4.5,
            bearingDeg = 90.0,
            altitudeM = 120.0,
            elapsedRealtimeNanos = 8_000L * 1_000_000L,
            locationTimeMs = skewedSatelliteTimeMs,
            wallNowMs = wallNowMs,
            elapsedNowMs = elapsedNowMs,
        )
        assertNotNull(gpsFix)
        assertEquals(wallNowMs - 2_000L, gpsFix!!.timestamp)
        assertTrue(gpsFix.precise)

        val coarseNetworkFix = watchLocationDataToSnapshot(
            provider = LocationManager.NETWORK_PROVIDER,
            latitude = 51.1,
            longitude = 17.0,
            accuracyM = 15.0,
            speedMps = null,
            bearingDeg = null,
            altitudeM = null,
            elapsedRealtimeNanos = 9_000L * 1_000_000L,
            locationTimeMs = wallNowMs,
            wallNowMs = wallNowMs,
            elapsedNowMs = elapsedNowMs,
        )
        assertNull(coarseNetworkFix)

        val impreciseGpsFix = watchLocationDataToSnapshot(
            provider = LocationManager.GPS_PROVIDER,
            latitude = 51.1,
            longitude = 17.0,
            accuracyM = 35.0,
            speedMps = null,
            bearingDeg = null,
            altitudeM = null,
            elapsedRealtimeNanos = 9_500L * 1_000_000L,
            locationTimeMs = skewedSatelliteTimeMs,
            wallNowMs = wallNowMs,
            elapsedNowMs = elapsedNowMs,
        )
        assertNotNull(impreciseGpsFix)
        assertFalse(impreciseGpsFix!!.precise)
        assertEquals(wallNowMs - 500L, impreciseGpsFix.timestamp)
    }

    @Test
    fun `H2 rollover keeps memory on failed seal, preserves concurrent arrivals, and write failure bounds memory`() {
        var wallMs = baseMinuteMs
        var elapsedMs = 0L
        var idSeq = 0
        val core = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { 0L },
            wallNowMs = { wallMs },
            elapsedNowMs = { elapsedMs },
            newId = { "h2-${++idSeq}" },
        )
        core.onBoardReady()
        for (minute in 0..ROLLOVER_COMPLETED_MINUTES) {
            wallMs = baseMinuteMs + minute * STANDALONE_MINUTE_BUCKET_MS + 5_000L
            elapsedMs = minute * STANDALONE_MINUTE_BUCKET_MS + 5_000L
            core.onTelemetry(telemetry(wallMs, speed = 15.0 + minute), 80.0, false)
            core.onGpsFix(fix(wallMs, minute * 0.0001), false)
        }

        val failedPlan = requireNotNull(core.planRolloverIfDue())
        assertEquals(ROLLOVER_COMPLETED_MINUTES, failedPlan.sealedBatch.telemetryChunks.size)

        val failState = core.markWriteFailed("disk full")
        assertFalse(failState.recording)
        assertEquals("disk full", failState.writeFailure)
        assertTrue(core.isDirty)
        assertEquals(
            "Not recording (storage error)",
            standaloneRecordingStatusLabel(
                StandaloneRide("board-1", "Floatwheel", BoardPhase.Connected, recording = failState.recording, writeFailure = failState.writeFailure),
            ),
        )

        val droppedAtMs = wallMs + 2_000L
        wallMs = droppedAtMs
        elapsedMs += 2_000L
        core.onTelemetry(telemetry(droppedAtMs, speed = 99.0), 79.0, false)
        core.onGpsFix(fix(droppedAtMs, 0.05), false)

        val retryPlan = requireNotNull(core.planRolloverIfDue())
        assertEquals(failedPlan.oldPartialId, retryPlan.oldPartialId)
        assertEquals(ROLLOVER_COMPLETED_MINUTES, retryPlan.sealedBatch.telemetryChunks.size)

        core.clearWriteFailed()
        val concurrentAtMs = wallMs + 1_000L
        wallMs = concurrentAtMs
        elapsedMs += 1_000L
        core.onTelemetry(telemetry(concurrentAtMs, speed = 22.0), 78.0, false)
        core.onGpsFix(fix(concurrentAtMs, 0.02), false)

        val nextPartialId = core.commitRollover(retryPlan)
        assertFalse(nextPartialId == retryPlan.oldPartialId)

        val finishPlan = core.finish(MARKER_DISCONNECTED)
        val remainingSamples = finishPlan.finalBatch!!.telemetryChunks.flatMap { TelemetryChunkCodec.decode(it.payload) }
        assertTrue(remainingSamples.any { it.capturedAtMs == concurrentAtMs })
        assertFalse(remainingSamples.any { it.capturedAtMs == droppedAtMs })
    }

    @Test
    fun `H3 recovery skips live registered partial, sealBatch forbids id reuse, and channel copy times out`() {
        val root = tempFolder.newFolder("rides-h3")
        val store = StandaloneBatchStore(root, nowMs = { baseMinuteMs })
        store.registerActivePartial("live-partial")

        val liveCore = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { "live-partial" })
        liveCore.onBoardReady()
        liveCore.onTelemetry(telemetry(baseMinuteMs + 1_000L), 80.0, false)
        assertTrue(store.writePartial(requireNotNull(liveCore.snapshotPartialForFlush()).batch) is PartialWriteResult.Written)

        val crashedCore = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { "crashed-partial" })
        crashedCore.onBoardReady()
        crashedCore.onTelemetry(telemetry(baseMinuteMs + 2_000L), 80.0, false)
        assertTrue(store.writePartial(requireNotNull(crashedCore.snapshotPartialForFlush()).batch) is PartialWriteResult.Written)

        val recovery = store.recoverPartials()
        assertEquals(1, recovery.recovered)
        assertEquals(listOf("crashed-partial"), store.pendingBatches().map { it.batchId })
        assertTrue(File(File(root, "partials"), "live-partial.json").exists())

        val differentSameId = crashedCore.finish(MARKER_RECORDING_STOP).finalBatch!!
        assertNull(store.sealBatch(differentSameId))

        val payloadFile = File(tempFolder.newFolder("stream"), "batch.json").apply { writeText("payload-bytes") }
        val unblock = CountDownLatch(1)
        val closedOnTimeout = AtomicBoolean(false)
        val stalledOutput = object : OutputStream() {
            override fun write(b: Int) {
                unblock.await(5, TimeUnit.SECONDS)
                throw IOException("closed")
            }

            override fun write(b: ByteArray, off: Int, len: Int) {
                unblock.await(5, TimeUnit.SECONDS)
                throw IOException("closed")
            }

            override fun close() {
                unblock.countDown()
            }
        }
        val io = Executors.newSingleThreadExecutor()
        try {
            val outcome = copyFileToOutputWithTimeout(
                file = payloadFile,
                output = stalledOutput,
                timeoutMs = 50L,
                ioExecutor = io,
                onTimeout = {
                    closedOnTimeout.set(true)
                    unblock.countDown()
                },
            )
            assertTrue(outcome is BatchSendOutcome.TransientFailure)
            assertTrue(closedOnTimeout.get())
        } finally {
            io.shutdownNow()
        }
    }

    @Test
    fun `H4 transfer controller resends old STAGED batches after interval and STAGED cannot replace REJECTED`() {
        val root = tempFolder.newFolder("rides-h4")
        var wallMs = baseMinuteMs
        var elapsedMs = 1_000L
        val store = StandaloneBatchStore(root, nowMs = { wallMs })

        fun seed(id: String) {
            val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { wallMs }, elapsedNowMs = { 0L }, newId = { id })
            core.onBoardReady()
            core.onTelemetry(telemetry(wallMs + 1_000L), 80.0, false)
            assertNotNull(store.sealBatch(core.finish(MARKER_DISCONNECTED).finalBatch!!))
        }

        seed("b-staged")
        seed("b-rejected")
        store.applyAck(BatchAck(batchId = "b-staged", status = BatchAckStatus.STAGED))
        store.applyAck(BatchAck(batchId = "b-rejected", status = BatchAckStatus.REJECTED, reason = "bad"))
        store.applyAck(BatchAck(batchId = "b-rejected", status = BatchAckStatus.STAGED))
        assertEquals(QueuedBatchState.REJECTED, store.snapshot().records.single { it.batchId == "b-rejected" }.state)

        val sent = mutableListOf<String>()
        val controller = StandaloneTransferController(
            store = store,
            sendFile = { file ->
                sent.add(StandaloneRideBatchCodec.decode(file.readBytes()).batchId)
                BatchSendOutcome.Sent
            },
            elapsedNowMs = { elapsedMs },
            wallNowMs = { wallMs },
            stagedResendIntervalMs = 60_000L,
        )

        val delayFresh = controller.drainPending(force = true)
        assertEquals(60_000L, delayFresh)
        assertTrue(sent.isEmpty())

        wallMs += 60_000L
        elapsedMs += 60_000L
        controller.drainPending(force = false)
        assertEquals(listOf("b-staged"), sent)

        controller.drainPending(force = false)
        assertEquals(listOf("b-staged"), sent)
    }

    @Test
    fun `H5 capability listener helper wakes sync only for phone app capability with reachable nodes`() {
        var triggered = 0
        assertFalse(handlePhoneCapabilityChanged("other_cap", hasReachableNodes = true) { triggered++ })
        assertFalse(handlePhoneCapabilityChanged(PHONE_APP_CAPABILITY, hasReachableNodes = false) { triggered++ })
        assertTrue(handlePhoneCapabilityChanged(PHONE_APP_CAPABILITY, hasReachableNodes = true) { triggered++ })
        assertEquals(1, triggered)
    }

    @Test
    fun `H6 onFaultObserved(null) returns early without dirtying when no fault is open`() {
        var wallMs = baseMinuteMs + 1_000L
        var elapsedMs = 1_000L
        val core = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(autoRecording = false),
            readClockOffsetMs = { 0L },
            wallNowMs = { wallMs },
            elapsedNowMs = { elapsedMs },
        )
        assertFalse(core.isDirty)
        assertFalse(core.onFaultObserved(null, wallMs))
        assertFalse(core.isDirty)
        assertFalse(core.needsImmediateFlush)

        assertTrue(core.onFaultObserved(5, wallMs))
        assertTrue(core.isDirty)
        assertTrue(core.needsImmediateFlush)

        val partial = requireNotNull(core.snapshotPartialForFlush())
        core.markPartialFlushed(partial.generation)
        assertFalse(core.isDirty)

        wallMs += 1_000L
        elapsedMs += 1_000L
        assertTrue(core.onFaultObserved(null, wallMs))
        assertTrue(core.isDirty)

        val cleared = requireNotNull(core.snapshotPartialForFlush())
        core.markPartialFlushed(cleared.generation)
        assertFalse(core.isDirty)

        wallMs += 1_000L
        elapsedMs += 1_000L
        assertFalse(core.onFaultObserved(null, wallMs))
        assertFalse(core.isDirty)
    }

    @Test
    fun `M1 rollover seeds in-memory carryover so late fixes for sealed minute survive 5s precedence`() {
        var idSeq = 0
        val core = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { 0L },
            wallNowMs = { baseMinuteMs },
            elapsedNowMs = { 0L },
            newId = { "m1-${++idSeq}" },
        )
        core.onBoardReady()
        for (minute in 0..ROLLOVER_COMPLETED_MINUTES) {
            val atMs = baseMinuteMs + minute * STANDALONE_MINUTE_BUCKET_MS + 10_000L
            core.onGpsFix(fix(atMs, minute * 0.0001), idlePaused = false)
            core.onGpsFix(fix(atMs + 10_000L, minute * 0.0001 + 0.00005), idlePaused = false)
        }
        val rollover = requireNotNull(core.planRolloverIfDue())
        core.commitRollover(rollover)

        val lastSealedMinute = baseMinuteMs + (ROLLOVER_COMPLETED_MINUTES - 1) * STANDALONE_MINUTE_BUCKET_MS
        val lateFixAtMs = lastSealedMinute + 21_000L
        core.onGpsFix(fix(lateFixAtMs, 0.009), idlePaused = false)

        val finishPlan = core.finish(MARKER_DISCONNECTED)
        val norm1 = rollover.sealedBatch.normalizeClockOffset()
        val norm2 = finishPlan.finalBatch!!.normalizeClockOffset()

        val fixes1 = norm1.rideTrackChunks.single { it.minuteStartMs == lastSealedMinute }
            .let { RideTrackChunkCodec.decode(it.payload) }
        val fixes2 = norm2.rideTrackChunks.single { it.minuteStartMs == lastSealedMinute }
            .let { RideTrackChunkCodec.decode(it.payload) }

        val merged = mergeRideTrackFixes(fixes1, fixes2)
        assertEquals(
            listOf(lastSealedMinute + 10_000L, lastSealedMinute + 20_000L, lateFixAtMs),
            merged.map { it.fixAtMs },
        )
    }

    @Test
    fun `M2 clock offset tracker anchors with wall-minus-elapsed, adjusts on wall jump, and expires on reboot or age`() {
        val file = File(tempFolder.newFolder("clock-m2"), "offset.json")
        var wall = 100_000L
        var elapsed = 1_000L
        var boot = 1
        val tracker = StandaloneClockOffsetTracker(
            file = file,
            wallNowMs = { wall },
            elapsedNowMs = { elapsed },
            bootCount = { boot },
            maxAgeMs = 1_000_000L,
        )

        val (ping, pending) = tracker.beginPing()
        wall += 200L
        elapsed += 200L
        val accepted = requireNotNull(tracker.acceptPong(ClockPong(watchSentAtMs = ping.watchSentAtMs, phoneAtMs = 105_100L), pending))
        assertEquals(5_000L, accepted.offsetMs)

        wall += 61_000L
        elapsed += 1_000L
        assertEquals(-55_000L, tracker.currentOffsetMs())
        assertEquals(106_200L, wall + tracker.currentOffsetMs())

        wall -= 90_000L
        elapsed += 1_000L
        assertEquals(36_000L, tracker.currentOffsetMs())
        assertEquals(107_200L, wall + tracker.currentOffsetMs())

        val reloaded = StandaloneClockOffsetTracker(file, wallNowMs = { wall }, elapsedNowMs = { elapsed }, bootCount = { boot }, maxAgeMs = 1_000_000L)
        assertEquals(36_000L, reloaded.currentOffsetMs())

        val afterReboot = StandaloneClockOffsetTracker(file, wallNowMs = { wall }, elapsedNowMs = { elapsed }, bootCount = { boot + 1 }, maxAgeMs = 1_000_000L)
        assertEquals(DEFAULT_CLOCK_OFFSET_MS, afterReboot.currentOffsetMs())
        assertFalse(afterReboot.current().synced)
        assertTrue(afterReboot.shouldSync())

        elapsed += 1_000_001L
        wall += 1_000_001L
        assertEquals(DEFAULT_CLOCK_OFFSET_MS, tracker.currentOffsetMs())
        assertFalse(tracker.current().synced)
        assertTrue(tracker.shouldSync())
    }

    @Test
    fun `M2 offset change at seal and wall clock jump mid-ride produce zero loss or duplication through normalize and merge`() {
        var wall = baseMinuteMs + 10_000L
        var elapsed = 10_000L
        val clockFile = File(tempFolder.newFolder("clock-jump"), "offset.json")
        val tracker = StandaloneClockOffsetTracker(clockFile, wallNowMs = { wall }, elapsedNowMs = { elapsed }, bootCount = { 1 })

        val (ping, pending) = tracker.beginPing()
        wall += 100L
        elapsed += 100L
        requireNotNull(tracker.acceptPong(ClockPong(watchSentAtMs = ping.watchSentAtMs, phoneAtMs = wall - 50L + 5_000L), pending))
        assertEquals(5_000L, tracker.currentOffsetMs())

        var idSeq = 0
        val core = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { tracker.currentOffsetMs() },
            wallNowMs = { wall },
            elapsedNowMs = { elapsed },
            newId = { "m2-${++idSeq}" },
        )
        core.onBoardReady()

        val expectedPhoneSampleTimes = mutableListOf<Long>()
        val expectedPhoneFixTimes = mutableListOf<Long>()

        val t1Wall = wall
        expectedPhoneSampleTimes.add(t1Wall + 5_000L)
        expectedPhoneFixTimes.add(t1Wall + 5_000L)
        core.onTelemetry(telemetry(t1Wall, speed = 12.0), 80.0, false)
        core.onGpsFix(fix(t1Wall, 0.0001), false)

        wall += 121_000L
        elapsed += 1_000L
        assertEquals(-115_000L, tracker.currentOffsetMs())

        val t2Wall = wall
        val shiftedOffset = -113_000L
        expectedPhoneSampleTimes.add(t2Wall + shiftedOffset)
        expectedPhoneFixTimes.add(t2Wall + shiftedOffset)
        core.onTelemetry(telemetry(t2Wall, speed = 13.0), 80.0, false)
        core.onGpsFix(fix(t2Wall, 0.0002), false)

        val forced = requireNotNull(core.peekForcedSeal())
        core.commitForcedSeal(forced)

        for (minute in 1..ROLLOVER_COMPLETED_MINUTES) {
            wall += STANDALONE_MINUTE_BUCKET_MS
            elapsed += STANDALONE_MINUTE_BUCKET_MS
            expectedPhoneSampleTimes.add(wall + shiftedOffset)
            expectedPhoneFixTimes.add(wall + shiftedOffset)
            core.onTelemetry(telemetry(wall, speed = 14.0 + minute), 79.0, false)
            core.onGpsFix(fix(wall, minute * 0.0001), false)
        }

        val rollover = requireNotNull(core.planRolloverIfDue(freshClockOffsetMs = shiftedOffset))
        core.commitRollover(rollover)
        val finishPlan = core.finish(MARKER_DISCONNECTED, freshClockOffsetMs = shiftedOffset)

        val batches = listOf(forced.sealedBatch, rollover.sealedBatch, finishPlan.finalBatch!!)
            .map { it.normalizeClockOffset() }

        val mergedTelemetryByMinute = LinkedHashMap<Long, List<app.vescape.core.recording.TelemetrySample>>()
        val mergedFixesByMinute = LinkedHashMap<Long, List<app.vescape.core.recording.RideTrackFix>>()
        for (batch in batches) {
            for (chunk in batch.telemetryChunks) {
                val incoming = TelemetryChunkCodec.decode(chunk.payload)
                val stored = mergedTelemetryByMinute[chunk.minuteStartMs].orEmpty()
                mergedTelemetryByMinute[chunk.minuteStartMs] = mergeTelemetrySamples(stored, incoming)
            }
            for (chunk in batch.rideTrackChunks) {
                val incoming = RideTrackChunkCodec.decode(chunk.payload)
                val stored = mergedFixesByMinute[chunk.minuteStartMs].orEmpty()
                mergedFixesByMinute[chunk.minuteStartMs] = mergeRideTrackFixes(stored, incoming)
            }
        }

        val allMergedSamples = mergedTelemetryByMinute.values.flatten().map { it.capturedAtMs }.sorted()
        val allMergedFixes = mergedFixesByMinute.values.flatten().map { it.fixAtMs }.sorted()

        assertEquals(expectedPhoneSampleTimes.sorted(), allMergedSamples)
        assertEquals(expectedPhoneFixTimes.sorted(), allMergedFixes)
        assertEquals(expectedPhoneFixTimes[0] + 3_000L, expectedPhoneFixTimes[1])
    }

    @Test
    fun `M3 disconnect and give-up emit disconnected without extra error marker, Stop recording emits recording_stop`() {
        assertEquals(MARKER_DISCONNECTED, standaloneDisconnectEndMarker())
        assertEquals(MARKER_DISCONNECTED, standaloneGiveUpEndMarker(everConnected = true))
        assertNull(standaloneGiveUpEndMarker(everConnected = false))

        var wallMs = baseMinuteMs + 5_000L
        val disconnectCore = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { wallMs }, elapsedNowMs = { 5_000L })
        disconnectCore.onBoardReady()
        val disconnectBatch = disconnectCore.finish(endMarker = standaloneDisconnectEndMarker()).finalBatch!!
        assertEquals(listOf(MARKER_CONNECTED, MARKER_DISCONNECTED), disconnectBatch.markers.map { it.type })

        val stopRecCore = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { wallMs }, elapsedNowMs = { 5_000L })
        stopRecCore.onBoardReady()
        stopRecCore.setRecordingEnabled(false)
        val stopRecBatch = stopRecCore.finish(endMarker = standaloneDisconnectEndMarker()).finalBatch!!
        assertEquals(listOf(MARKER_CONNECTED, MARKER_RECORDING_STOP), stopRecBatch.markers.map { it.type })

        val appStopCore = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { wallMs }, elapsedNowMs = { 5_000L })
        appStopCore.onBoardReady()
        val appStopBatch = appStopCore.finish(endMarker = MARKER_APP_STOP).finalBatch!!
        assertEquals(listOf(MARKER_CONNECTED, MARKER_APP_STOP), appStopBatch.markers.map { it.type })

        val yieldCore = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 1_500L }, wallNowMs = { wallMs }, elapsedNowMs = { 5_000L })
        yieldCore.onBoardReady()
        yieldCore.onTelemetry(telemetry(wallMs, odometer = 500.0), batteryPercent = 70.0, idlePaused = false)
        wallMs += 1_000L
        yieldCore.onFaultObserved(faultCode = 7, atMs = wallMs)
        val yieldPlan = yieldCore.finish(endMarker = null)
        assertEquals(listOf(MARKER_CONNECTED), yieldPlan.finalBatch!!.markers.map { it.type })
        assertEquals(1_500L, yieldPlan.baseSummary.clockOffsetMs)
        assertEquals(7, yieldPlan.baseSummary.openFault?.code)
        assertNull(yieldPlan.baseSummary.openFault?.clearedAtMs)
        assertEquals(70.0, yieldPlan.baseSummary.lastBattery!!.percent, 1e-6)
        assertEquals(500.0, yieldPlan.baseSummary.lastOdometer!!.meters, 1e-6)
    }

    @Test
    fun `M4 transfer controller backs off per batch by attempts after Sent`() {
        val root = tempFolder.newFolder("rides-m4")
        val store = StandaloneBatchStore(root, nowMs = { baseMinuteMs })
        val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { "b-backoff" })
        core.onBoardReady()
        core.onTelemetry(telemetry(baseMinuteMs + 1_000L), 80.0, false)
        assertNotNull(store.sealBatch(core.finish(MARKER_DISCONNECTED).finalBatch!!))

        val sent = mutableListOf<String>()
        var elapsed = 10_000L
        val controller = StandaloneTransferController(
            store = store,
            sendFile = { file ->
                sent.add(StandaloneRideBatchCodec.decode(file.readBytes()).batchId)
                BatchSendOutcome.Sent
            },
            elapsedNowMs = { elapsed },
            wallNowMs = { baseMinuteMs },
        )

        assertEquals(5_000L, controller.drainPending())
        assertEquals(1, sent.size)

        elapsed += 5_000L
        assertEquals(15_000L, controller.drainPending())
        assertEquals(2, sent.size)

        elapsed += 5_000L
        assertEquals(10_000L, controller.drainPending())
        assertEquals(2, sent.size)

        elapsed += 10_000L
        assertEquals(30_000L, controller.drainPending())
        assertEquals(3, sent.size)
    }

    @Test
    fun `M5 storage full clears recording status and GPS demand, and resumes when space frees`() {
        val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L })
        assertTrue(core.onBoardReady())
        assertTrue(standaloneGpsWanted(core.stateSnapshot, idlePaused = false, ridingThroughDropout = true))

        val fullState = core.markStorageFull(true)
        assertFalse(fullState.recording)
        assertTrue(fullState.recordingWanted)
        assertTrue(fullState.storageFull)
        assertFalse(standaloneGpsWanted(fullState, idlePaused = false, ridingThroughDropout = true))
        assertEquals(
            "Not recording (storage full)",
            standaloneRecordingStatusLabel(
                StandaloneRide("board-1", "Floatwheel", BoardPhase.Connected, recording = fullState.recording, recordingWanted = fullState.recordingWanted, storageFull = fullState.storageFull),
            ),
        )

        val freedState = core.markStorageFull(false)
        assertTrue(freedState.recording)
        assertFalse(freedState.storageFull)
        assertTrue(standaloneGpsWanted(freedState, idlePaused = false, ridingThroughDropout = true))
    }

    @Test
    fun `M6 recoverPartials quarantines corrupt or unsupported partials into cap and keeps files on IOException`() {
        val root = tempFolder.newFolder("rides-m6")
        val partialsDir = File(root, "partials").apply { mkdirs() }
        val corruptFile = File(partialsDir, "torn.json").apply { writeText("{corrupt json") }
        val futureFile = File(partialsDir, "future.json").apply {
            writeText("""{"schemaVersion":99,"minReaderVersion":99,"batchId":"future","boardId":"board-1"}""")
        }
        val ioFailFile = File(partialsDir, "iofail.json").apply { writeText("{}") }
        val corruptSize = corruptFile.length()
        val futureSize = futureFile.length()
        val expectedQuarantinedBytes = corruptSize + futureSize

        val store = StandaloneBatchStore(
            rootDir = root,
            nowMs = { baseMinuteMs },
            readFileBytes = { file ->
                if (file.name == "iofail.json") throw IOException("transient read error")
                file.readBytes()
            },
        )
        val result = store.recoverPartials()
        assertEquals(0, result.recovered)
        assertEquals(2, result.corrupt)
        assertTrue(ioFailFile.exists())
        assertFalse(corruptFile.exists())
        assertFalse(futureFile.exists())
        assertTrue(store.quarantinedFile("torn").exists())
        assertTrue(store.quarantinedFile("future").exists())

        val snap = store.snapshot()
        assertEquals(2, snap.corruptCount)
        assertEquals(expectedQuarantinedBytes + ioFailFile.length(), snap.usedBytes)
        assertTrue(snap.quarantinedPartials.any { it.id == "future" && it.reason.contains("Unsupported") })

        val afterDiscard = store.discardQuarantinedPartial("torn")
        assertEquals(1, afterDiscard.corruptCount)
        assertFalse(store.quarantinedFile("torn").exists())
        assertEquals(futureSize + ioFailFile.length(), afterDiscard.usedBytes)
    }

    @Test
    fun `M7 fix-carryover expires after TTL and tolerates malformed entries without crashing`() {
        val root = tempFolder.newFolder("rides-m7")
        var now = baseMinuteMs + 5_000L
        val store = StandaloneBatchStore(root, nowMs = { now })

        val carryoverFile = File(root, "fix-carryover.json")
        carryoverFile.writeText(
            """{"boards":{"board-1":[{"phoneMinuteStartMs":$baseMinuteMs,"savedAtMs":$now,"fixes":[{"fixAtMs":${baseMinuteMs + 1_000L},"latitudeE7":511000000,"longitudeE7":170000000},{"fixAtMs":${baseMinuteMs + 2_000L}}]}]}}""",
        )

        val loaded = store.carryoverPhoneFixesFor("board-1", baseMinuteMs)
        assertEquals(1, loaded.size)
        assertEquals(baseMinuteMs + 1_000L, loaded.single().fixAtMs)

        val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { now }, elapsedNowMs = { 0L }, newId = { "b-m7" })
        core.onBoardReady()
        core.onTelemetry(telemetry(now), 80.0, false)
        assertNotNull(store.sealBatch(core.finish(MARKER_DISCONNECTED).finalBatch!!))

        now += CARRYOVER_EXPIRY_MS + 1_000L
        store.applyAck(BatchAck(batchId = "b-m7", status = BatchAckStatus.COMMITTED))
        assertFalse(carryoverFile.exists())
        assertTrue(store.carryoverPhoneFixesFor("board-1", baseMinuteMs).isEmpty())
    }

    @Test
    fun `L1 and 837 seam preserve lastBattery and lastOdometer across rollover and omit finalBatchId on seal failure`() {
        val root = tempFolder.newFolder("rides-837")
        val store = StandaloneBatchStore(root, nowMs = { baseMinuteMs })
        val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L })
        core.onBoardReady()
        for (minute in 0..ROLLOVER_COMPLETED_MINUTES) {
            val atMs = baseMinuteMs + minute * STANDALONE_MINUTE_BUCKET_MS + 1_000L
            core.onTelemetry(telemetry(atMs, odometer = 2000.0 + minute * 100.0), batteryPercent = 88.0 - minute, idlePaused = false)
        }
        val rollover = requireNotNull(core.planRolloverIfDue())
        core.commitRollover(rollover)
        val finishPlan = core.finish(endMarker = null)
        assertNotNull(finishPlan.baseSummary.lastBattery)
        assertNotNull(finishPlan.baseSummary.lastOdometer)
        assertEquals(78.0, finishPlan.baseSummary.lastBattery!!.percent, 1e-6)
        assertEquals(3000.0, finishPlan.baseSummary.lastOdometer!!.meters, 1e-6)

        val recorder = StandaloneRideRecorder(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { 0L },
            store = store,
            onQueueChanged = {},
            onBatchSealed = {},
            onRecorderStateChanged = {},
            wallNowMs = { baseMinuteMs + 5_000L },
            elapsedNowMs = { 5_000L },
        )
        recorder.onBoardReady()
        recorder.onTelemetry(telemetry(baseMinuteMs + 5_000L, odometer = 4200.0), 65.0, false)
        val latch = CountDownLatch(1)
        var asyncSummary: StandaloneFinishSummary? = null
        recorder.finishAsync(endMarker = null) { summary ->
            asyncSummary = summary
            latch.countDown()
        }
        assertTrue(latch.await(5, TimeUnit.SECONDS))
        assertNotNull(asyncSummary?.finalBatchId)
        assertEquals(65.0, asyncSummary!!.lastBattery!!.percent, 1e-6)
        assertEquals(4200.0, asyncSummary!!.lastOdometer!!.meters, 1e-6)

        val blockedDir = tempFolder.newFile("not-a-dir")
        val brokenStore = StandaloneBatchStore(blockedDir, nowMs = { baseMinuteMs })
        val failingRecorder = StandaloneRideRecorder(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { 0L },
            store = brokenStore,
            onQueueChanged = {},
            onBatchSealed = {},
            onRecorderStateChanged = {},
            wallNowMs = { baseMinuteMs + 6_000L },
            elapsedNowMs = { 6_000L },
        )
        failingRecorder.onBoardReady()
        failingRecorder.onTelemetry(telemetry(baseMinuteMs + 6_000L), 60.0, false)
        val failLatch = CountDownLatch(1)
        var failSummary: StandaloneFinishSummary? = null
        failingRecorder.finishAsync(endMarker = null) { summary ->
            failSummary = summary
            failLatch.countDown()
        }
        assertTrue(failLatch.await(5, TimeUnit.SECONDS))
        assertNull(failSummary!!.finalBatchId)
    }

    @Test
    fun `crash recovery seals partial with its frozen offset and preserves whole-minute fixes across offset change`() {
        val root = tempFolder.newFolder("rides-crash")
        val diagnostics = mutableListOf<Pair<String, Boolean>>()
        val store = StandaloneBatchStore(root, nowMs = { baseMinuteMs }, onDiagnostic = { m, w -> diagnostics.add(m to w) })

        val offsetBeforeCrash = 30_000L
        val session1 = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { offsetBeforeCrash },
            wallNowMs = { baseMinuteMs + 5_000L },
            elapsedNowMs = { 1_000L },
            newId = { "batch-crashed" },
        )
        session1.onBoardReady()
        session1.onGpsFix(fix(baseMinuteMs + 5_000L, 0.0001), idlePaused = false)
        session1.onGpsFix(fix(baseMinuteMs + 10_000L, 0.0002), idlePaused = false)
        val partial1 = requireNotNull(session1.snapshotPartialForFlush()).batch
        assertTrue(store.writePartial(partial1) is PartialWriteResult.Written)

        File(File(root, "partials"), "torn-partial.json").writeText("{corrupt json")

        val recovery = store.recoverPartials()
        assertEquals(1, recovery.recovered)
        assertEquals(1, recovery.corrupt)
        assertTrue(diagnostics.any { it.second && it.first.contains("corrupt partial") })
        assertEquals(1, store.snapshot().corruptCount)

        val recoveredBatch = StandaloneRideBatchCodec.decode(store.batchFile("batch-crashed").readBytes())
        assertEquals(offsetBeforeCrash, recoveredBatch.clockOffsetMs)

        val offsetAfterRecovery = 32_000L
        val carryoverPhoneFixes = store.carryoverPhoneFixesFor("board-1", baseMinuteMs)
        assertEquals(2, carryoverPhoneFixes.size)

        val session2 = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { offsetAfterRecovery },
            initialCarryoverPhoneFixesByMinute = mapOf(baseMinuteMs to carryoverPhoneFixes),
            wallNowMs = { baseMinuteMs + 10_500L },
            elapsedNowMs = { 500L },
            newId = { "batch-resumed" },
        )
        session2.onBoardReady()
        session2.onGpsFix(fix(baseMinuteMs + 10_500L, 0.0003), idlePaused = false)
        val finishPlan = session2.finish(endMarker = MARKER_DISCONNECTED)
        val resumedBatch = requireNotNull(finishPlan.finalBatch)

        val normalized1 = recoveredBatch.normalizeClockOffset()
        val normalized2 = resumedBatch.normalizeClockOffset()

        val fixes1 = normalized1.rideTrackChunks.single { it.minuteStartMs == baseMinuteMs }
            .let { RideTrackChunkCodec.decode(it.payload) }
        val fixes2 = normalized2.rideTrackChunks.single { it.minuteStartMs == baseMinuteMs }
            .let { RideTrackChunkCodec.decode(it.payload) }

        val merged = mergeRideTrackFixes(fixes1, fixes2)
        assertEquals(
            listOf(baseMinuteMs + 35_000L, baseMinuteMs + 40_000L, baseMinuteMs + 42_500L),
            merged.map { it.fixAtMs },
        )
    }

    @Test
    fun `mid-ride rollover cuts on phoneMinuteStartMs into disjoint normalized minutes`() {
        val offsetMs = 30_000L
        var idCounter = 0
        val core = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(),
            readClockOffsetMs = { offsetMs },
            wallNowMs = { baseMinuteMs },
            elapsedNowMs = { 0L },
            newId = { "roll-${++idCounter}" },
        )
        core.onBoardReady()
        for (minute in 0..ROLLOVER_COMPLETED_MINUTES) {
            val rawAtMs = baseMinuteMs + minute * STANDALONE_MINUTE_BUCKET_MS + 29_000L
            core.onGpsFix(fix(rawAtMs, minute * 0.0001), idlePaused = false)
            core.onGpsFix(fix(rawAtMs + 1_000L, minute * 0.0001 + 0.00005), idlePaused = false)
        }
        val rollover = requireNotNull(core.planRolloverIfDue())
        core.commitRollover(rollover)
        val finishPlan = core.finish(endMarker = MARKER_DISCONNECTED)

        val norm1 = rollover.sealedBatch.normalizeClockOffset()
        val norm2 = finishPlan.finalBatch!!.normalizeClockOffset()
        val minutes1 = norm1.rideTrackChunks.map { it.minuteStartMs }.toSet()
        val minutes2 = norm2.rideTrackChunks.map { it.minuteStartMs }.toSet()
        assertTrue((minutes1 intersect minutes2).isEmpty())
    }

    @Test
    fun `queue cap warns before full, stops writes at cap, and never deletes unacknowledged rides`() {
        val root = tempFolder.newFolder("rides-cap")
        val core1 = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { "b-1" })
        core1.onBoardReady()
        for (i in 0 until 20) {
            core1.onTelemetry(telemetry(baseMinuteMs + i * 600L, speed = 15.0 + i * 0.5), 80.0, false)
        }
        val firstBatch = core1.finish(MARKER_DISCONNECTED).finalBatch!!
        val firstSize = StandaloneRideBatchCodec.encode(firstBatch).size.toLong()
        val store = StandaloneBatchStore(
            rootDir = root,
            nowMs = { baseMinuteMs },
            capBytes = firstSize + 100L,
            warnBytes = firstSize,
        )

        assertNotNull(store.sealBatch(firstBatch))
        val afterFirst = store.snapshot()
        assertEquals(1, afterFirst.records.size)
        assertEquals(StandaloneStorageLevel.NEAR_FULL, afterFirst.storageLevel)

        val core2 = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs + 60_000L }, elapsedNowMs = { 60_000L }, newId = { "b-2" })
        core2.onBoardReady()
        for (i in 0 until 40) {
            core2.onTelemetry(telemetry(baseMinuteMs + 60_000L + i * 600L, speed = 10.0 + i * 0.4), 75.0, false)
            core2.onGpsFix(fix(baseMinuteMs + 60_000L + i * 1_000L, i * 0.0001), false)
        }
        val oversizedPartial = requireNotNull(core2.snapshotPartialForFlush()).batch
        assertEquals(PartialWriteResult.CapReached, store.writePartial(oversizedPartial))
        assertTrue(store.batchFile("b-1").exists())
        assertEquals(listOf("b-1"), store.snapshot().records.map { it.batchId })
    }

    @Test
    fun `typed BatchAck handling deletes only on committed or fenced, pauses staged, and surfaces blocked or rejected`() {
        val root = tempFolder.newFolder("rides-acks")
        val diagnostics = mutableListOf<Pair<String, Boolean>>()
        val store = StandaloneBatchStore(root, nowMs = { baseMinuteMs }, onDiagnostic = { m, w -> diagnostics.add(m to w) })

        fun seed(id: String) {
            val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { id })
            core.onBoardReady()
            core.onTelemetry(telemetry(baseMinuteMs + 1_000L), 80.0, false)
            assertNotNull(store.sealBatch(core.finish(MARKER_DISCONNECTED).finalBatch!!))
        }

        seed("b-commit")
        seed("b-staged")
        seed("b-fenced")
        seed("b-blocked")
        seed("b-rejected")

        store.applyAck(BatchAck(batchId = "b-commit", status = BatchAckStatus.COMMITTED))
        assertFalse(store.batchFile("b-commit").exists())
        assertTrue(store.snapshot().records.none { it.batchId == "b-commit" })

        store.applyAck(BatchAck(batchId = "b-staged", status = BatchAckStatus.STAGED))
        assertTrue(store.batchFile("b-staged").exists())
        assertTrue(store.pendingBatches().none { it.batchId == "b-staged" })
        assertEquals(1, store.snapshot().stagedCount)

        store.applyAck(BatchAck(batchId = "b-fenced", status = BatchAckStatus.FENCED))
        assertFalse(store.batchFile("b-fenced").exists())
        assertTrue(store.snapshot().records.none { it.batchId == "b-fenced" })
        assertTrue(diagnostics.any { it.second && it.first.contains("fenced") })

        store.applyAck(BatchAck(batchId = "b-blocked", status = BatchAckStatus.BLOCKED, reason = "chunk too big"))
        store.applyAck(BatchAck(batchId = "b-rejected", status = BatchAckStatus.REJECTED, reason = "bad version"))
        assertTrue(store.batchFile("b-blocked").exists())
        assertTrue(store.batchFile("b-rejected").exists())
        assertEquals(setOf("b-blocked", "b-rejected"), store.snapshot().attentionRecords.map { it.batchId }.toSet())
        assertTrue(store.pendingBatches().isEmpty())

        store.retryBatch("b-blocked")
        assertEquals(listOf("b-blocked"), store.pendingBatches().map { it.batchId })
        assertEquals(listOf("b-rejected"), store.snapshot().attentionRecords.map { it.batchId })

        store.discardBatch("b-rejected")
        assertFalse(store.batchFile("b-rejected").exists())
        assertTrue(store.snapshot().attentionRecords.isEmpty())
    }

    @Test
    fun `transfer controller keeps stable batchId across resends and isolates missing files`() {
        val root = tempFolder.newFolder("rides-transfer")
        val store = StandaloneBatchStore(root, nowMs = { baseMinuteMs })
        val sentIds = mutableListOf<String>()
        var elapsed = 10_000L
        var outcome: BatchSendOutcome = BatchSendOutcome.TransientFailure("bt busy")

        fun seed(id: String) {
            val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), { 0L }, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { id })
            core.onBoardReady()
            core.onTelemetry(telemetry(baseMinuteMs + 1_000L), 80.0, false)
            assertNotNull(store.sealBatch(core.finish(MARKER_DISCONNECTED).finalBatch!!))
        }

        seed("missing-file")
        seed("stable-batch")
        assertTrue(store.batchFile("missing-file").delete())

        val controller = StandaloneTransferController(
            store = store,
            sendFile = { file ->
                val batch = StandaloneRideBatchCodec.decode(file.readBytes())
                sentIds.add(batch.batchId)
                outcome
            },
            elapsedNowMs = { elapsed },
            wallNowMs = { baseMinuteMs },
        )

        val delay1 = controller.drainPending()
        assertNotNull(delay1)
        assertEquals(listOf("stable-batch"), sentIds)
        assertEquals(QueuedBatchState.REJECTED, store.snapshot().records.single { it.batchId == "missing-file" }.state)

        assertNotNull(controller.drainPending())
        assertEquals(1, sentIds.size)

        elapsed += delay1!!
        outcome = BatchSendOutcome.Sent
        controller.drainPending()
        assertEquals(listOf("stable-batch", "stable-batch"), sentIds)
    }

    @Test
    fun `clock offset tracker rejects high RTT and watch clock jumps during ping`() {
        val file = File(tempFolder.newFolder("clock"), "offset.json")
        var wall = 100_000L
        var elapsed = 1_000L
        val tracker = StandaloneClockOffsetTracker(file, wallNowMs = { wall }, elapsedNowMs = { elapsed }, bootCount = { 1 })
        assertEquals(DEFAULT_CLOCK_OFFSET_MS, tracker.currentOffsetMs())
        assertFalse(tracker.current().synced)

        val (ping1, pending1) = tracker.beginPing()
        wall += 200L
        elapsed += 200L
        val accepted = tracker.acceptPong(ClockPong(watchSentAtMs = ping1.watchSentAtMs, phoneAtMs = 105_100L), pending1)
        assertNotNull(accepted)
        assertEquals(5_000L, accepted!!.offsetMs)
        assertEquals(200L, accepted.rttMs)

        val (pingHighRtt, pendingHighRtt) = tracker.beginPing()
        wall += MAX_CLOCK_SYNC_RTT_MS + 100L
        elapsed += MAX_CLOCK_SYNC_RTT_MS + 100L
        assertNull(tracker.acceptPong(ClockPong(watchSentAtMs = pingHighRtt.watchSentAtMs, phoneAtMs = 999_999L), pendingHighRtt))
        assertEquals(5_000L, tracker.currentOffsetMs())

        val (pingJump, pendingJump) = tracker.beginPing()
        wall += 10_000L
        elapsed += 50L
        assertNull(tracker.acceptPong(ClockPong(watchSentAtMs = pingJump.watchSentAtMs, phoneAtMs = 999_999L), pendingJump))
        assertEquals(-4_950L, tracker.currentOffsetMs())
    }

    @Test
    fun `watch GPS permission and provider status classification handles denied, approximate, and disabled GPS`() {
        assertEquals(WatchGpsStatus.DENIED, resolveWatchGpsPermissionStatus(fineGranted = false, coarseGranted = false))
        assertEquals(WatchGpsStatus.APPROXIMATE, resolveWatchGpsPermissionStatus(fineGranted = false, coarseGranted = true))
        assertNull(resolveWatchGpsPermissionStatus(fineGranted = true, coarseGranted = true))
        assertEquals(WatchGpsStatus.UNAVAILABLE, resolveWatchGpsProviderStatus(hasGpsProvider = false, gpsEnabled = false))
        assertEquals(WatchGpsStatus.UNAVAILABLE, resolveWatchGpsProviderStatus(hasGpsProvider = true, gpsEnabled = false))
        assertEquals(WatchGpsStatus.WAITING, resolveWatchGpsProviderStatus(hasGpsProvider = true, gpsEnabled = true))
        assertNotNull(standaloneGpsWarningLabel(WatchGpsStatus.DENIED))
        assertNotNull(standaloneGpsWarningLabel(WatchGpsStatus.APPROXIMATE))
        assertNotNull(standaloneGpsWarningLabel(WatchGpsStatus.UNAVAILABLE))
        assertNull(standaloneGpsWarningLabel(WatchGpsStatus.ACTIVE))
    }
}
