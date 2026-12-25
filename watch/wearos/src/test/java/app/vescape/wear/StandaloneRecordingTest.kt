package app.vescape.wear

import app.vescape.core.location.LocationSnapshot
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.mergeRideTrackFixes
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
            clockOffsetMs = 0L,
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
        core.onFaultObserved(faultCode = 5, atMs = wallMs)
        wallMs += 1_200L
        elapsedMs += 1_200L
        core.onFaultObserved(faultCode = 5, atMs = wallMs)
        wallMs += 1_000L
        elapsedMs += 1_000L
        core.onFaultObserved(faultCode = null, atMs = wallMs)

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

        val (plan, summary) = core.finish(
            endMarker = MARKER_RECORDING_STOP,
            endMarkerMessage = "Recording stopped",
        )
        val batch = requireNotNull(plan.finalBatch)
        assertTrue(summary.wasRecording)
        assertEquals(batch.batchId, summary.finalBatchId)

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
    fun `finish supports app_stop, disconnected, and omitting recording_stop for takeover yield`() {
        val board = testBoard()
        var wallMs = baseMinuteMs + 5_000L

        val appStopCore = StandaloneRideRecorderCore(board, StandaloneSettings(), 0L, wallNowMs = { wallMs }, elapsedNowMs = { 5_000L })
        appStopCore.onBoardReady()
        val (appStopPlan, _) = appStopCore.finish(endMarker = MARKER_APP_STOP)
        assertEquals(listOf(MARKER_CONNECTED, MARKER_APP_STOP), appStopPlan.finalBatch!!.markers.map { it.type })

        val discCore = StandaloneRideRecorderCore(board, StandaloneSettings(), 0L, wallNowMs = { wallMs }, elapsedNowMs = { 5_000L })
        discCore.onBoardReady()
        val (discPlan, _) = discCore.finish(endMarker = MARKER_DISCONNECTED, errorMessage = "Lost Floatwheel")
        assertEquals(
            listOf(MARKER_CONNECTED, MARKER_ERROR, MARKER_DISCONNECTED),
            discPlan.finalBatch!!.markers.map { it.type },
        )

        val yieldCore = StandaloneRideRecorderCore(board, StandaloneSettings(), 1_500L, wallNowMs = { wallMs }, elapsedNowMs = { 5_000L })
        yieldCore.onBoardReady()
        yieldCore.onTelemetry(telemetry(wallMs, odometer = 500.0), batteryPercent = 70.0, idlePaused = false)
        wallMs += 1_000L
        yieldCore.onFaultObserved(faultCode = 7, atMs = wallMs)
        val (yieldPlan, summary) = yieldCore.finish(endMarker = null)
        assertEquals(listOf(MARKER_CONNECTED), yieldPlan.finalBatch!!.markers.map { it.type })
        assertEquals(1_500L, summary.clockOffsetMs)
        assertEquals(7, summary.openFault?.code)
        assertNull(summary.openFault?.clearedAtMs)
        assertEquals(70.0, summary.lastBattery!!.percent, 1e-6)
        assertEquals(500.0, summary.lastOdometer!!.meters, 1e-6)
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
            clockOffsetMs = offsetBeforeCrash,
            wallNowMs = { baseMinuteMs + 5_000L },
            elapsedNowMs = { 1_000L },
            newId = { "batch-crashed" },
        )
        session1.onBoardReady()
        session1.onGpsFix(fix(baseMinuteMs + 5_000L, 0.0001), idlePaused = false)
        session1.onGpsFix(fix(baseMinuteMs + 10_000L, 0.0002), idlePaused = false)
        val partial1 = requireNotNull(session1.snapshotPartialForFlush())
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
        val carryover = store.carryoverFixesFor("board-1", baseMinuteMs, offsetAfterRecovery)
        assertEquals(2, carryover.size)

        val session2 = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(),
            clockOffsetMs = offsetAfterRecovery,
            initialCarryoverByPhoneMinute = mapOf(baseMinuteMs to carryover),
            wallNowMs = { baseMinuteMs + 10_500L },
            elapsedNowMs = { 500L },
            newId = { "batch-resumed" },
        )
        session2.onBoardReady()
        session2.onGpsFix(fix(baseMinuteMs + 10_500L, 0.0003), idlePaused = false)
        val (finishPlan, _) = session2.finish(endMarker = MARKER_RECORDING_STOP, endMarkerMessage = "Recording stopped")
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
            clockOffsetMs = offsetMs,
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
        val rollover = requireNotNull(core.prepareRolloverIfDue())
        val (finishPlan, _) = core.finish(endMarker = MARKER_RECORDING_STOP)

        val norm1 = rollover.sealedBatch.normalizeClockOffset()
        val norm2 = finishPlan.finalBatch!!.normalizeClockOffset()
        val minutes1 = norm1.rideTrackChunks.map { it.minuteStartMs }.toSet()
        val minutes2 = norm2.rideTrackChunks.map { it.minuteStartMs }.toSet()
        assertTrue((minutes1 intersect minutes2).isEmpty())
    }

    @Test
    fun `queue cap warns before full, stops writes at cap, and never deletes unacknowledged rides`() {
        val root = tempFolder.newFolder("rides-cap")
        val core1 = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), 0L, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { "b-1" })
        core1.onBoardReady()
        for (i in 0 until 20) {
            core1.onTelemetry(telemetry(baseMinuteMs + i * 600L, speed = 15.0 + i * 0.5), 80.0, false)
        }
        val (plan1, _) = core1.finish(MARKER_RECORDING_STOP)
        val firstBatch = plan1.finalBatch!!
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

        val core2 = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), 0L, wallNowMs = { baseMinuteMs + 60_000L }, elapsedNowMs = { 60_000L }, newId = { "b-2" })
        core2.onBoardReady()
        for (i in 0 until 40) {
            core2.onTelemetry(telemetry(baseMinuteMs + 60_000L + i * 600L, speed = 10.0 + i * 0.4), 75.0, false)
            core2.onGpsFix(fix(baseMinuteMs + 60_000L + i * 1_000L, i * 0.0001), false)
        }
        val oversizedPartial = requireNotNull(core2.snapshotPartialForFlush())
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
            val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), 0L, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { id })
            core.onBoardReady()
            core.onTelemetry(telemetry(baseMinuteMs + 1_000L), 80.0, false)
            val (plan, _) = core.finish(MARKER_RECORDING_STOP)
            assertNotNull(store.sealBatch(plan.finalBatch!!))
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
            val core = StandaloneRideRecorderCore(testBoard(), StandaloneSettings(), 0L, wallNowMs = { baseMinuteMs }, elapsedNowMs = { 0L }, newId = { id })
            core.onBoardReady()
            core.onTelemetry(telemetry(baseMinuteMs + 1_000L), 80.0, false)
            val (plan, _) = core.finish(MARKER_RECORDING_STOP)
            assertNotNull(store.sealBatch(plan.finalBatch!!))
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
    fun `clock offset tracker defaults to 0, uses RTT midpoint with phone minus watch sign, and persists`() {
        val file = File(tempFolder.newFolder("clock"), "offset.json")
        var wall = 100_000L
        var elapsed = 1_000L
        val tracker = StandaloneClockOffsetTracker(file, wallNowMs = { wall }, elapsedNowMs = { elapsed })
        assertEquals(DEFAULT_CLOCK_OFFSET_MS, tracker.currentOffsetMs())
        assertFalse(tracker.current().synced)

        val (ping1, pending1) = tracker.beginPing()
        wall += 200L
        elapsed += 200L
        val accepted = tracker.acceptPong(ClockPong(watchSentAtMs = ping1.watchSentAtMs, phoneAtMs = 105_100L), pending1)
        assertNotNull(accepted)
        assertEquals(5_000L, accepted!!.offsetMs)
        assertEquals(200L, accepted.rttMs)

        val reloaded = StandaloneClockOffsetTracker(file, wallNowMs = { wall }, elapsedNowMs = { elapsed })
        assertEquals(5_000L, reloaded.currentOffsetMs())
        assertTrue(reloaded.current().synced)

        val (pingHighRtt, pendingHighRtt) = tracker.beginPing()
        wall += MAX_CLOCK_SYNC_RTT_MS + 100L
        elapsed += MAX_CLOCK_SYNC_RTT_MS + 100L
        assertNull(tracker.acceptPong(ClockPong(watchSentAtMs = pingHighRtt.watchSentAtMs, phoneAtMs = 999_999L), pendingHighRtt))
        assertEquals(5_000L, tracker.currentOffsetMs())

        val (pingJump, pendingJump) = tracker.beginPing()
        wall += 10_000L
        elapsed += 50L
        assertNull(tracker.acceptPong(ClockPong(watchSentAtMs = pingJump.watchSentAtMs, phoneAtMs = 999_999L), pendingJump))
        assertEquals(5_000L, tracker.currentOffsetMs())
    }

    @Test
    fun `watch GPS permission classification distinguishes denied, approximate, and fine`() {
        assertEquals(WatchGpsStatus.DENIED, resolveWatchGpsPermissionStatus(fineGranted = false, coarseGranted = false))
        assertEquals(WatchGpsStatus.APPROXIMATE, resolveWatchGpsPermissionStatus(fineGranted = false, coarseGranted = true))
        assertNull(resolveWatchGpsPermissionStatus(fineGranted = true, coarseGranted = true))
        assertNotNull(standaloneGpsWarningLabel(WatchGpsStatus.DENIED))
        assertNotNull(standaloneGpsWarningLabel(WatchGpsStatus.APPROXIMATE))
        assertNull(standaloneGpsWarningLabel(WatchGpsStatus.ACTIVE))
    }
}
