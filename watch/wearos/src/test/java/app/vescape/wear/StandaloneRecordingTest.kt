package app.vescape.wear

import android.location.LocationManager
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.ClockPong
import app.vescape.core.standalone.DEFAULT_CLOCK_OFFSET_MS
import app.vescape.core.standalone.STANDALONE_MINUTE_BUCKET_MS
import app.vescape.core.standalone.StandaloneRecordingIntent
import app.vescape.core.standalone.StandaloneRideBatchCodec
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSeverity
import com.google.android.gms.wearable.ChannelClient
import java.io.ByteArrayOutputStream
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

    private fun seedBatch(store: StandaloneBatchStore, id: String) {
        assertTrue(store.sealBatch(testBatch(id)) is BatchSealResult.Sealed)
    }

    @Test
    fun `records 2Hz telemetry, GPS, full markers, faults with 5s captures, cell-spread warnings, and stats`() {
        val ride = RideHarness(tempFolder.newFolder("full"))
        val recorder = ride.recorder
        fun frame(battery: Double, odometer: Double? = 1000.0, speed: Double = 18.0, state: Int = 1, idle: Boolean = false) =
            recorder.onTelemetry(testTelemetry(ride.wallMs, speed, state, odometer), battery, idlePaused = idle)

        assertTrue(recorder.onBoardReady())
        frame(85.0)
        ride.advance(200L)
        frame(85.0, odometer = 1001.0)
        ride.advance(400L)
        frame(84.5, odometer = 1005.0)
        recorder.onGpsFix(testFix(ride.wallMs), idlePaused = false)

        recorder.onIdlePauseChanged(true)
        ride.advance(1_000L)
        frame(84.0, speed = 0.0, state = 0, idle = true)
        recorder.onGpsFix(testFix(ride.wallMs, 0.001), idlePaused = true)
        recorder.onIdlePauseChanged(false)

        ride.advance(1_000L)
        recorder.onFaultObserved(5, ride.wallMs)
        ride.advance(1_200L)
        recorder.onFaultObserved(5, ride.wallMs)
        ride.advance(1_000L)
        recorder.onFaultObserved(null, ride.wallMs)

        recorder.onBoardWarning(BoardWarningKind.CELL_SPREAD, BoardWarningSeverity.WARN, """{"peakSpread":0.22}""")
        ride.advance(500L)
        recorder.onBoardWarning(BoardWarningKind.CELL_SPREAD, BoardWarningSeverity.CRITICAL, """{"peakSpread":0.42}""")
        recorder.onBoardWarning(BoardWarningKind.FOOTPAD_DISABLED, BoardWarningSeverity.WARN, """{"ignored":true}""")
        recorder.onOdometer(1050.0)

        recorder.onConnectionLost(ride.wallMs, "link dropped")
        recorder.onConnectionLost(ride.wallMs, "link dropped again")

        ride.advance(95_000L)
        frame(82.0, odometer = 1090.0)
        recorder.onError("transient ble error")
        ride.finish()

        val merged = ride.merged()
        val batch = merged.batches.single()
        assertEquals(3, merged.samples.size)
        assertEquals(1, merged.fixes.size)
        assertEquals(
            listOf(
                MARKER_CONNECTED,
                MARKER_AUTO_PAUSE,
                MARKER_CONNECTION_LOST,
                MARKER_GAP,
                MARKER_ERROR,
                MARKER_DISCONNECTED,
            ),
            merged.markers.map { it.type },
        )
        assertEquals(5, merged.faults.single().code)
        assertNotNull(merged.faults.single().clearedAtMs)
        assertTrue(batch.faultCaptures.single().samples.size >= 2)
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

    private fun RideHarness.rideMinutes(minutes: Int) =
        ride(samples = minutes * 2, stepMs = STANDALONE_MINUTE_BUCKET_MS / 2, withFixes = true)

    private fun RideHarness.rollOver() {
        rideMinutes(ROLLOVER_COMPLETED_MINUTES + 1)
        recorder.onError("roll over now")
    }

    @Test
    fun `H2 a failed rollover keeps the ride in memory and resumes once writes work`() {
        val ride = RideHarness(tempFolder.newFolder("h2"))
        val blocker = File(ride.root, "queue").apply { writeText("not a directory") }
        ride.recorder.onBoardReady()
        ride.rollOver()
        awaitUntil("write failure") { ride.recorder.stateSnapshot.writeFailure != null }
        assertFalse(ride.recorder.stateSnapshot.recording)
        assertTrue(ride.recorder.stateSnapshot.recordingWanted)
        assertTrue(ride.store.pendingBatches().isEmpty())

        assertTrue(blocker.delete())
        ride.recorder.onError("try again")
        awaitUntil("recording resumes") { ride.recorder.stateSnapshot.recording }
        ride.ride(samples = 3, withFixes = true)
        ride.finish()

        val merged = ride.merged()
        assertEquals(ride.expectedPhoneTimesMs, merged.samples.map { it.capturedAtMs })
        assertEquals(ride.expectedPhoneTimesMs, merged.fixes.map { it.fixAtMs })
    }

    @Test
    fun `H2 a finish that cannot seal reports failure and leaves the ride recoverable`() {
        val ride = RideHarness(tempFolder.newFolder("h2-finish"))
        val blocker = File(ride.root, "queue").apply { writeText("not a directory") }
        ride.recorder.onBoardReady()
        ride.ride(samples = 5, withFixes = true)
        val summary = ride.finish()
        assertTrue(summary.seal is RideSealResult.Failed)
        assertEquals(1, ride.partialFiles().size)

        assertTrue(blocker.delete())
        assertEquals(1, ride.store.recoverPartials().recovered)
        assertTrue(ride.partialFiles().isEmpty())
        val merged = ride.merged()
        assertEquals(ride.expectedPhoneTimesMs, merged.samples.map { it.capturedAtMs })
        assertEquals(listOf(MARKER_CONNECTED, MARKER_DISCONNECTED), merged.markers.map { it.type })
    }

    @Test
    fun `an exception while sealing still finishes the ride`() {
        val ride = RideHarness(tempFolder.newFolder("crash-seal"))
        ride.recorder.onBoardReady()
        ride.ride(samples = 5)
        ride.storeCrash = IllegalStateException("boom")
        val summary = ride.finish()
        assertEquals(RideSealResult.Failed("boom"), summary.seal)
        assertTrue(ride.recorder.awaitFinished(1_000L))

        ride.storeCrash = null
        ride.store.recoverPartials()
        assertEquals(ride.expectedPhoneTimesMs, ride.merged().samples.map { it.capturedAtMs })
        assertTrue(ride.partialFiles().isEmpty())
    }

    @Test
    fun `H3 recovery leaves the partial of a running ride alone and never reuses a sealed id`() {
        val ride = RideHarness(tempFolder.newFolder("h3"))
        assertEquals(PartialWriteResult.Written, ride.store.writePartial(testBatch("crashed")))
        ride.recorder.onBoardReady()
        ride.ride(samples = PARTIAL_FLUSH_SAMPLE_THRESHOLD)
        awaitUntil("live partial") { ride.partialFiles().any { it.name != "crashed.json" } }

        ride.store.recoverPartials()
        assertEquals(listOf("crashed"), ride.store.pendingBatches().map { it.batchId })
        assertEquals(1, ride.partialFiles().size)

        val differentSameId = testBatch("crashed").copy(controllerId = "other")
        assertEquals(BatchSealResult.IdInUse, ride.store.sealBatch(differentSameId))
        ride.finish()
        assertEquals(ride.expectedPhoneTimesMs, ride.merged().samples.map { it.capturedAtMs })
    }

    private fun copyThrough(bytes: Int, stallTimeoutMs: Long, output: OutputStream, onStalled: () -> Unit): BatchSendOutcome {
        val payload = File(tempFolder.newFolder(), "batch.json").apply { writeBytes(ByteArray(bytes)) }
        val io = Executors.newSingleThreadExecutor()
        return try {
            copyFileUntilStalled(payload, output, stallTimeoutMs, io, onStalled)
        } finally {
            io.shutdownNow()
        }
    }

    @Test
    fun `N7 a slow but moving copy outlives the stall timeout`() {
        val received = ByteArrayOutputStream()
        val slow = object : OutputStream() {
            override fun write(b: Int) = received.write(b)
            override fun write(b: ByteArray, off: Int, len: Int) {
                Thread.sleep(60L)
                received.write(b, off, len)
            }
        }
        val bytes = 10 * 16 * 1024
        assertEquals(BatchSendOutcome.Sent, copyThrough(bytes, stallTimeoutMs = 200L, output = slow) { error("not stalled") })
        assertEquals(bytes, received.size())
    }

    @Test
    fun `N7 a copy without progress is aborted`() {
        val unblock = CountDownLatch(1)
        val stalled = AtomicBoolean(false)
        val stuck = object : OutputStream() {
            override fun write(b: Int) = blocked()
            override fun write(b: ByteArray, off: Int, len: Int) = blocked()
            override fun close() = unblock.countDown()
            private fun blocked() {
                unblock.await(5, TimeUnit.SECONDS)
                throw IOException("closed")
            }
        }
        val outcome = copyThrough(bytes = 16, stallTimeoutMs = 50L, output = stuck) { stalled.set(true) }
        assertTrue(outcome is BatchSendOutcome.TransientFailure)
        assertTrue(stalled.get())
    }

    @Test
    fun `N7 a batch counts as sent only once the phone has closed its side`() {
        val read = ReceiverClose()
        val closer = Thread { read.onChannelClosed(ChannelClient.ChannelCallback.CLOSE_REASON_REMOTE_CLOSE) }
        closer.start()
        assertEquals(BatchSendOutcome.Sent, read.await(5_000L))
        closer.join()

        val dropped = ReceiverClose()
        dropped.onChannelClosed(ChannelClient.ChannelCallback.CLOSE_REASON_DISCONNECTED)
        assertTrue(dropped.await(5_000L) is BatchSendOutcome.TransientFailure)
        assertTrue(ReceiverClose().await(20L) is BatchSendOutcome.TransientFailure)
    }

    @Test
    fun `N7 a batch that keeps failing does not block the next one`() {
        val store = StandaloneBatchStore(tempFolder.newFolder("n7"), nowMs = { BASE_MINUTE_MS })
        seedBatch(store, "stuck")
        seedBatch(store, "fine")
        var elapsed = 0L
        val sent = mutableListOf<String>()
        val controller = StandaloneTransferController(
            store = store,
            sendFile = { file ->
                val id = file.name.removeSuffix(".json")
                sent.add(id)
                if (id == "stuck") BatchSendOutcome.TransientFailure("channel write stalled") else BatchSendOutcome.Sent
            },
            elapsedNowMs = { elapsed },
            wallNowMs = { BASE_MINUTE_MS },
        )
        assertEquals(5_000L, controller.drainPending())
        assertEquals(listOf("stuck", "fine"), sent)
        store.applyAck(BatchAck(batchId = "fine", status = BatchAckStatus.COMMITTED))
        assertEquals(5_000L, controller.drainPending())
        elapsed += 5_000L
        assertEquals(15_000L, controller.drainPending())
        assertEquals(listOf("stuck", "fine", "stuck"), sent)
    }

    @Test
    fun `N6 a batch corrupted on the watch is parked instead of resent forever`() {
        val store = StandaloneBatchStore(tempFolder.newFolder("n6"), nowMs = { BASE_MINUTE_MS })
        seedBatch(store, "torn")
        store.batchFile("torn").writeText("""{"schemaVersion":1,"batchId":"torn"""")
        var elapsed = 0L
        var sends = 0
        val controller = StandaloneTransferController(
            store = store,
            sendFile = {
                sends += 1
                BatchSendOutcome.Sent
            },
            elapsedNowMs = { elapsed },
            wallNowMs = { BASE_MINUTE_MS },
        )
        controller.drainPending()
        elapsed += RETRY_BACKOFF_MS.last()
        assertNull(controller.drainPending())
        assertEquals(1, sends)
        val record = store.snapshot().attentionRecords.single()
        assertEquals(QueuedBatchState.REJECTED, record.state)
        assertTrue(record.reason!!.startsWith("Local batch file corrupt"))
        assertTrue(store.batchFile("torn").exists())
    }

    @Test
    fun `H4 transfer controller resends old STAGED batches after interval and STAGED cannot replace REJECTED`() {
        val root = tempFolder.newFolder("rides-h4")
        var wallMs = BASE_MINUTE_MS
        var elapsedMs = 1_000L
        val store = StandaloneBatchStore(root, nowMs = { wallMs })

        seedBatch(store, "b-staged")
        seedBatch(store, "b-rejected")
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
    fun `H6 a healthy frame without an open fault does not dirty the ride`() {
        var wallMs = BASE_MINUTE_MS + 1_000L
        val core = StandaloneRideRecorderCore(
            board = testBoard(),
            settings = StandaloneSettings(autoRecording = false),
            readClockOffsetMs = { 0L },
            wallNowMs = { wallMs },
            elapsedNowMs = { wallMs - BASE_MINUTE_MS },
        )
        core.onFaultObserved(null, wallMs)
        assertFalse(core.needsImmediateFlush)
        assertNull(core.partial())

        repeat(2) { cleared ->
            core.onFaultObserved(if (cleared == 1) null else 5, wallMs)
            assertTrue(core.needsImmediateFlush)
            core.beginFlush()
            core.markPartialWritten(requireNotNull(core.partial()))
            assertNull(core.partial())
            wallMs += 1_000L
        }
        core.onFaultObserved(null, wallMs)
        assertFalse(core.needsImmediateFlush)
        assertNull(core.partial())
    }

    @Test
    fun `M1 late fixes for a sealed minute survive the phone merge`() {
        val ride = RideHarness(tempFolder.newFolder("m1"))
        ride.recorder.onBoardReady()
        ride.rollOver()
        awaitUntil("rollover sealed") { ride.store.pendingBatches().size == 1 }
        val lastSealedFixMs = ride.merged().fixes.last().fixAtMs
        ride.recorder.onGpsFix(testFix(lastSealedFixMs + 5_000L, 0.009), idlePaused = false)
        ride.finish()
        assertEquals(
            (ride.expectedPhoneTimesMs + (lastSealedFixMs + 5_000L)).sorted(),
            ride.merged().fixes.map { it.fixAtMs },
        )
    }

    private inner class SyncedClock {
        private val file = File(tempFolder.newFolder(), "offset.json")
        var wall = 100_000L
        var elapsed = 1_000L

        fun tracker(boot: Int = 1) =
            StandaloneClockOffsetTracker(file, wallNowMs = { wall }, elapsedNowMs = { elapsed }, bootCount = { boot })

        fun advance(ms: Long) {
            wall += ms
            elapsed += ms
        }

        fun sync(tracker: StandaloneClockOffsetTracker, offsetMs: Long) {
            val (ping, pending) = tracker.beginPing()
            advance(200L)
            assertNotNull(tracker.acceptPong(ClockPong(watchSentAtMs = ping.watchSentAtMs, phoneAtMs = wall - 100L + offsetMs), pending))
        }
    }

    @Test
    fun `M2 clock offset follows wall clock jumps in both directions`() {
        val clock = SyncedClock()
        val tracker = clock.tracker()
        clock.sync(tracker, offsetMs = 5_000L)
        assertEquals(5_000L, tracker.currentOffsetMs())

        clock.wall += 61_000L
        clock.elapsed += 1_000L
        assertEquals(-55_000L, tracker.currentOffsetMs())
        clock.wall -= 90_000L
        clock.elapsed += 1_000L
        assertEquals(36_000L, tracker.currentOffsetMs())
        assertEquals(36_000L, clock.tracker().currentOffsetMs())
    }

    @Test
    fun `N4 clock offset never expires within a boot and only asks for a new sync`() {
        val clock = SyncedClock()
        val tracker = clock.tracker()
        clock.sync(tracker, offsetMs = 5_000L)
        assertFalse(tracker.shouldSync())
        clock.advance(72L * 60L * 60L * 1_000L)
        assertEquals(5_000L, tracker.currentOffsetMs())
        assertTrue(tracker.current().synced)
        assertTrue(tracker.shouldSync())
    }

    @Test
    fun `N4 clock offset survives a reboot as unsynced`() {
        val clock = SyncedClock()
        clock.sync(clock.tracker(), offsetMs = 5_000L)
        val rebooted = clock.tracker(boot = 2)
        assertEquals(5_000L, rebooted.currentOffsetMs())
        assertFalse(rebooted.current().synced)
        assertTrue(rebooted.shouldSync())

        clock.elapsed = 100L
        val elapsedReset = clock.tracker()
        assertEquals(5_000L, elapsedReset.currentOffsetMs())
        assertFalse(elapsedReset.current().synced)
    }

    @Test
    fun `N4 a pong after a sealed rollover does not shift the rest of the ride`() {
        val ride = RideHarness(tempFolder.newFolder("n4"))
        ride.recorder.onBoardReady()
        ride.rollOver()
        awaitUntil("rollover sealed") { ride.store.pendingBatches().size == 1 }
        ride.clockOffsetMs = 45_000L
        ride.ride(samples = 5, withFixes = true)
        val summary = ride.finish()
        assertEquals(0L, summary.clockOffsetMs)
        assertEquals(ride.expectedPhoneTimesMs, ride.merged().samples.map { it.capturedAtMs })
        assertEquals(ride.expectedPhoneTimesMs, ride.merged().fixes.map { it.fixAtMs })
    }

    @Test
    fun `N4 a pong before the first sealed batch applies to the whole ride`() {
        val ride = RideHarness(tempFolder.newFolder("n4-first"))
        ride.recorder.onBoardReady()
        ride.ride(samples = PARTIAL_FLUSH_SAMPLE_THRESHOLD)
        awaitUntil("partial") { ride.partialFiles().isNotEmpty() }
        ride.clockOffsetMs = 45_000L
        ride.ride(samples = 5)
        assertEquals(45_000L, ride.finish().clockOffsetMs)
        assertEquals(ride.expectedPhoneTimesMs.map { it + 45_000L }, ride.merged().samples.map { it.capturedAtMs })
    }

    @Test
    fun `M3 disconnect and give-up emit disconnected, stop recording emits recording_stop`() {
        assertEquals(MARKER_DISCONNECTED, standaloneDisconnectEndMarker())
        assertEquals(MARKER_DISCONNECTED, standaloneGiveUpEndMarker(everConnected = true))
        assertNull(standaloneGiveUpEndMarker(everConnected = false))

        fun markersAfter(endMarker: String?, beforeEnd: (StandaloneRideRecorder) -> Unit = {}): List<String> {
            val ride = RideHarness(tempFolder.newFolder())
            ride.recorder.onBoardReady()
            beforeEnd(ride.recorder)
            ride.finish(endMarker)
            return ride.merged().markers.map { it.type }
        }
        assertEquals(listOf(MARKER_CONNECTED, MARKER_DISCONNECTED), markersAfter(standaloneDisconnectEndMarker()))
        assertEquals(listOf(MARKER_CONNECTED, MARKER_APP_STOP), markersAfter(MARKER_APP_STOP))
        assertEquals(listOf(MARKER_CONNECTED), markersAfter(null))
        assertEquals(
            listOf(MARKER_CONNECTED, MARKER_RECORDING_STOP),
            markersAfter(standaloneDisconnectEndMarker()) { it.setRecordingEnabled(false) },
        )
    }

    @Test
    fun `M4 transfer controller backs off per batch by attempts after Sent`() {
        val root = tempFolder.newFolder("rides-m4")
        val store = StandaloneBatchStore(root, nowMs = { BASE_MINUTE_MS })
        seedBatch(store, "b-backoff")

        val sent = mutableListOf<String>()
        var elapsed = 10_000L
        val controller = StandaloneTransferController(
            store = store,
            sendFile = { file ->
                sent.add(StandaloneRideBatchCodec.decode(file.readBytes()).batchId)
                BatchSendOutcome.Sent
            },
            elapsedNowMs = { elapsed },
            wallNowMs = { BASE_MINUTE_MS },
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
            nowMs = { BASE_MINUTE_MS },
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
    fun `N9 raw carryover fixes are pruned on time after an early commit`() {
        val ride = RideHarness(tempFolder.newFolder("n9"))
        val carryoverFile = File(ride.root, "fix-carryover.json")
        ride.recorder.onBoardReady()
        ride.ride(samples = 5, withFixes = true)
        val sealed = ride.finish().seal as RideSealResult.Sealed
        ride.store.applyAck(BatchAck(batchId = sealed.finalBatchId, status = BatchAckStatus.COMMITTED))
        assertTrue(carryoverFile.readText().contains("latitudeE7"))
        assertTrue(ride.store.needsBackgroundSync())

        ride.advance(60_000L)
        val nextPruneMs = requireNotNull(ride.store.pruneExpiredCarryover())
        assertEquals(CARRYOVER_EXPIRY_MS - 60_000L, nextPruneMs)
        assertTrue(carryoverFile.exists())

        ride.advance(nextPruneMs)
        assertNull(ride.store.pruneExpiredCarryover())
        assertFalse(carryoverFile.exists())
        assertFalse(ride.store.needsBackgroundSync())
    }

    @Test
    fun `M7 carryover skips malformed entries and removes an unreadable file`() {
        val root = tempFolder.newFolder("m7")
        val nowMs = BASE_MINUTE_MS + 5_000L
        val store = StandaloneBatchStore(root, nowMs = { nowMs })
        val carryoverFile = File(root, "fix-carryover.json")
        carryoverFile.writeText(
            """{"boards":{"board-1":[{"phoneMinuteStartMs":$BASE_MINUTE_MS,"savedAtMs":$nowMs,"fixes":[{"fixAtMs":${BASE_MINUTE_MS + 1_000L},"latitudeE7":511000000,"longitudeE7":170000000},{"fixAtMs":${BASE_MINUTE_MS + 2_000L}}]}]}}""",
        )
        assertEquals(
            listOf(BASE_MINUTE_MS + 1_000L),
            store.carryoverPhoneFixesFor("board-1", BASE_MINUTE_MS).map { it.fixAtMs },
        )
        carryoverFile.writeText("""{"boards":{"board-1":[{"latitudeE7":5110""")
        assertNull(store.pruneExpiredCarryover())
        assertFalse(carryoverFile.exists())
    }

    @Test
    fun `N5 summary carries battery, odometer, open fault and recording intent across a rollover`() {
        val ride = RideHarness(tempFolder.newFolder("n5"), readClockOffsetMs = { 1_500L })
        val startedAtMs = ride.wallMs
        ride.recorder.onBoardReady()
        ride.rollOver()
        awaitUntil("rollover sealed") { ride.store.pendingBatches().size == 1 }
        ride.recorder.onFaultObserved(7, ride.wallMs)
        val summary = ride.finish(endMarker = null)

        assertEquals(RideSealResult.Sealed(ride.store.pendingBatches().last().batchId), summary.seal)
        assertEquals(StandaloneRecordingIntent.CONTINUE, summary.recordingIntent)
        assertEquals(startedAtMs, summary.recordingStartedAtMs)
        assertEquals(7, summary.openFault!!.code)
        assertNull(summary.openFault!!.clearedAtMs)
        assertEquals(80.0, summary.lastBattery!!.percent, 1e-6)
        assertEquals(1234.0, summary.lastOdometer!!.meters, 1e-6)
        assertEquals(1_500L, summary.clockOffsetMs)
    }

    @Test
    fun `N5 summary tells a stopped recording from the default and an empty ride from a failed one`() {
        val stopped = RideHarness(tempFolder.newFolder("n5-stopped"))
        stopped.recorder.onBoardReady()
        stopped.recorder.setRecordingEnabled(false)
        val stoppedSummary = stopped.finish(endMarker = null)
        assertEquals(StandaloneRecordingIntent.STOPPED, stoppedSummary.recordingIntent)
        assertNull(stoppedSummary.recordingStartedAtMs)
        assertTrue(stoppedSummary.seal is RideSealResult.Sealed)

        val untouched = RideHarness(tempFolder.newFolder("n5-default"), settings = StandaloneSettings(autoRecording = false))
        untouched.recorder.onBoardReady()
        val defaultSummary = untouched.finish(endMarker = null)
        assertEquals(StandaloneRecordingIntent.DEFAULT, defaultSummary.recordingIntent)
        assertEquals(RideSealResult.NothingToSeal, defaultSummary.seal)
    }

    @Test
    fun `N5 every stop caller gets the current ride once the seal and the Board link are both done`() {
        val summary = RideHarness(tempFolder.newFolder("n5-end")).finish()
        val end = StandaloneRideEnd()
        val results = mutableListOf<StandaloneFinishSummary?>()
        end.whenDone { results.add(it) }
        end.onSealed(summary)
        end.whenDone { results.add(it) }
        assertTrue(results.isEmpty())
        end.onLinkReleased()
        assertEquals(listOf<StandaloneFinishSummary?>(summary, summary), results)
        end.whenDone { results.add(it) }
        end.onLinkReleased()
        assertEquals(3, results.size)
    }

    @Test
    fun `crash recovery keeps the old offset and whole-minute fixes across an offset change`() {
        val root = tempFolder.newFolder("crash")
        val crashed = RideHarness(root, startWallMs = BASE_MINUTE_MS + 5_000L, readClockOffsetMs = { 30_000L })
        crashed.recorder.onBoardReady()
        crashed.ride(samples = 2, stepMs = 5_000L, withFixes = true)
        crashed.recorder.onError("flush")
        awaitUntil("partial") {
            crashed.partialFiles().any { RideTrackChunkCodec.decode(StandaloneRideBatchCodec.decode(it.readBytes()).rideTrackChunks.single().payload).size == 2 }
        }

        val resumed = RideHarness(root, startWallMs = BASE_MINUTE_MS + 15_500L, readClockOffsetMs = { 32_000L })
        resumed.recorder.onBoardReady()
        resumed.recorder.onGpsFix(testFix(BASE_MINUTE_MS + 15_500L, 0.0003), idlePaused = false)
        resumed.finish()

        assertEquals(2, resumed.merged().batches.size)
        assertEquals(
            listOf(BASE_MINUTE_MS + 35_000L, BASE_MINUTE_MS + 40_000L, BASE_MINUTE_MS + 47_500L),
            resumed.merged().fixes.map { it.fixAtMs },
        )
    }

    @Test
    fun `mid-ride rollover cuts on phone minutes`() {
        val ride = RideHarness(tempFolder.newFolder("phone-minutes"), readClockOffsetMs = { 30_000L })
        ride.recorder.onBoardReady()
        ride.rollOver()
        awaitUntil("rollover sealed") { ride.store.pendingBatches().size == 1 }
        ride.finish()
        val (first, second) = ride.merged().batches.map { batch -> batch.rideTrackChunks.map { it.minuteStartMs }.toSet() }
        assertTrue(first.isNotEmpty() && second.isNotEmpty())
        assertTrue((first intersect second).isEmpty())
    }

    @Test
    fun `queue cap warns before full, refuses writes at cap, and never deletes unacknowledged rides`() {
        val sizeBytes = StandaloneRideBatchCodec.encode(testBatch("b-1")).size.toLong()
        val store = StandaloneBatchStore(
            rootDir = tempFolder.newFolder("cap"),
            nowMs = { BASE_MINUTE_MS },
            capBytes = sizeBytes + 100L,
            warnBytes = sizeBytes,
        )
        seedBatch(store, "b-1")
        assertEquals(StandaloneStorageLevel.NEAR_FULL, store.snapshot().storageLevel)
        assertEquals(PartialWriteResult.CapReached, store.writePartial(testBatch("b-2")))
        assertEquals(StandaloneStorageLevel.FULL, store.snapshot().storageLevel)
        assertTrue(store.batchFile("b-1").exists())
        assertEquals(listOf("b-1"), store.snapshot().records.map { it.batchId })
    }

    @Test
    fun `typed BatchAck handling deletes only on committed or fenced, pauses staged, and surfaces blocked or rejected`() {
        val root = tempFolder.newFolder("rides-acks")
        val diagnostics = mutableListOf<Pair<String, Boolean>>()
        val store = StandaloneBatchStore(root, nowMs = { BASE_MINUTE_MS }, onDiagnostic = { m, w -> diagnostics.add(m to w) })

        seedBatch(store, "b-commit")
        seedBatch(store, "b-staged")
        seedBatch(store, "b-fenced")
        seedBatch(store, "b-blocked")
        seedBatch(store, "b-rejected")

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
        val store = StandaloneBatchStore(root, nowMs = { BASE_MINUTE_MS })
        val sentIds = mutableListOf<String>()
        var elapsed = 10_000L
        var outcome: BatchSendOutcome = BatchSendOutcome.TransientFailure("bt busy")

        seedBatch(store, "missing-file")
        seedBatch(store, "stable-batch")
        assertTrue(store.batchFile("missing-file").delete())

        val controller = StandaloneTransferController(
            store = store,
            sendFile = { file ->
                val batch = StandaloneRideBatchCodec.decode(file.readBytes())
                sentIds.add(batch.batchId)
                outcome
            },
            elapsedNowMs = { elapsed },
            wallNowMs = { BASE_MINUTE_MS },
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
