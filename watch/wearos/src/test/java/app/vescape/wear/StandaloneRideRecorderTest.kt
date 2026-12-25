package app.vescape.wear

import app.vescape.core.connection.BoardPhase
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.STANDALONE_MINUTE_BUCKET_MS
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class StandaloneRideRecorderTest {
    @Rule
    @JvmField
    val tempFolder = TemporaryFolder()

    private fun syncedTo(offsetMs: Long, startWallMs: Long): (RideHarness) -> Long =
        { offsetMs - ((it.wallMs - it.elapsedMs) - (startWallMs - 1_000_000L)) }

    private fun jumpKeepsRideWhole(jumpMs: Long) {
        val startWallMs = BASE_MINUTE_MS + 1_000L
        val offsetMs = 5_000L
        val ride = RideHarness(
            root = tempFolder.newFolder("jump$jumpMs"),
            startWallMs = startWallMs,
            readClockOffsetMs = syncedTo(offsetMs, startWallMs),
        )
        ride.recorder.onBoardReady()
        ride.ride(samples = 10, withFixes = true)
        ride.recorder.onFaultObserved(5, ride.wallMs)
        ride.advance(2_000L)
        ride.jumpWall(jumpMs)
        ride.recorder.onFaultObserved(5, ride.wallMs)
        ride.advance(1_000L)
        ride.recorder.onFaultObserved(null, ride.wallMs)
        ride.ride(samples = 10, withFixes = true)
        ride.recorder.onTelemetry(testTelemetry(ride.wallMs, odometer = 9_999.0), 42.0, idlePaused = false)
        ride.expectedPhoneTimesMs += ride.expectedPhoneTimesMs.last() + 600L
        ride.finish()

        val merged = ride.merged()
        val expected = ride.expectedPhoneTimesMs.map { it + offsetMs }
        assertEquals(expected, merged.samples.map { it.capturedAtMs })
        assertEquals(expected.dropLast(1), merged.fixes.map { it.fixAtMs })
        assertEquals(listOf(MARKER_CONNECTED, MARKER_DISCONNECTED), merged.markers.map { it.type })
        assertEquals(1, merged.faults.map { it.id }.distinct().size)
        assertEquals(1, merged.faults.map { it.occurredAtMs }.distinct().size)
        val cleared = merged.faults.mapNotNull { it.clearedAtMs }.single()
        assertEquals(3_000L, cleared - merged.faults.first().occurredAtMs)
        val last = merged.batches.maxBy { it.lastBattery?.at ?: 0L }
        assertEquals(42.0, last.lastBattery!!.percent, 1e-6)
        assertEquals(9_999.0, last.lastOdometer!!.meters, 1e-6)
        assertEquals(expected.last(), last.lastBattery!!.at)
    }

    @Test
    fun `N1 a backward wall clock jump keeps recording on one timeline`() = jumpKeepsRideWhole(-3_600_000L)

    @Test
    fun `N1 a forward wall clock jump writes no gap and keeps one timeline`() = jumpKeepsRideWhole(7_200_000L)

    @Test
    fun `N2 a refused write reports storage full until a write succeeds`() {
        val ride = RideHarness(
            root = tempFolder.newFolder("refused"),
            capBytes = 12_000L,
            warnBytes = 11_000L,
            prepareStore = { it.sealBatch(testBatch("older", boardId = "x".repeat(9_000))) },
        )
        ride.recorder.onBoardReady()
        ride.ride(samples = 25)
        awaitUntil("first partial") { ride.partialFiles().isNotEmpty() }
        while (ride.states.none { it.storageFull }) {
            ride.recorder.onError("fill " + "x".repeat(200))
            Thread.sleep(5)
        }
        val published = ride.queues.size
        ride.recorder.onError("still full")
        awaitUntil("another refused flush") { ride.queues.size > published + 1 }
        assertTrue(ride.recorder.stateSnapshot.storageFull)
        val full = ride.recorder.stateSnapshot
        assertFalse(full.recording)
        assertFalse(standaloneGpsWanted(full, idlePaused = false, ridingThroughDropout = true))
        assertEquals(
            "Not recording (storage full)",
            standaloneRecordingStatusLabel(
                StandaloneRide("board-1", "Floatwheel", BoardPhase.Connected, recordingWanted = full.recordingWanted, storageFull = full.storageFull),
            ),
        )
        assertEquals(StandaloneStorageLevel.FULL, ride.queues.last().storageLevel)
        assertTrue(ride.queues.last().usedBytes < ride.queues.last().capBytes)

        ride.store.applyAck(BatchAck(batchId = "older", status = BatchAckStatus.COMMITTED))
        ride.recorder.onError("space is back")
        awaitUntil("recording resumes") { ride.recorder.stateSnapshot.recording }
        assertTrue(standaloneGpsWanted(ride.recorder.stateSnapshot, idlePaused = false, ridingThroughDropout = true))
        ride.finish()
        val errors = ride.merged().markers.filter { it.type == MARKER_ERROR }.map { it.message }
        assertTrue("still full" in errors)
        assertTrue("space is back" in errors)
        assertEquals(25, ride.merged().samples.size)
    }

    @Test
    fun `N2 full storage at first connect does not use up the automatic start`() {
        val ride = RideHarness(
            root = tempFolder.newFolder("full-first"),
            capBytes = 5_000L,
            warnBytes = 4_000L,
            initiallyFull = true,
            prepareStore = { it.sealBatch(testBatch("older", boardId = "x".repeat(5_000))) },
        )
        awaitUntil("queue published") { ride.queues.isNotEmpty() }
        assertFalse(ride.recorder.onBoardReady())
        assertTrue(ride.recorder.stateSnapshot.storageFull)
        assertFalse(ride.recorder.stateSnapshot.recordingWanted)

        ride.store.applyAck(BatchAck(batchId = "older", status = BatchAckStatus.COMMITTED))
        awaitUntil("automatic start") { ride.recorder.stateSnapshot.recording }
        ride.ride(samples = 5)
        ride.finish()
        assertEquals(5, ride.merged().samples.size)
        assertEquals(listOf(MARKER_CONNECTED, MARKER_DISCONNECTED), ride.merged().markers.map { it.type })
    }

    private fun rideToRollover(ride: RideHarness) {
        ride.recorder.onBoardReady()
        ride.ride(samples = ROLLOVER_COMPLETED_MINUTES * 2 + 1, stepMs = STANDALONE_MINUTE_BUCKET_MS / 2, withFixes = true)
    }

    @Test
    fun `N3 finishing while a rollover is being sealed keeps the tail and the end marker`() {
        val ride = RideHarness(tempFolder.newFolder("finish-in-flight"))
        rideToRollover(ride)
        val done = CountDownLatch(1)
        ride.onNextSeal {
            ride.ride(samples = 3, withFixes = true)
            ride.recorder.finishAsync(MARKER_DISCONNECTED) { done.countDown() }
        }
        ride.recorder.onError("roll over now")
        assertTrue(done.await(10, TimeUnit.SECONDS))

        val merged = ride.merged()
        assertEquals(2, merged.batches.size)
        assertEquals(ride.expectedPhoneTimesMs, merged.samples.map { it.capturedAtMs })
        assertEquals(ride.expectedPhoneTimesMs, merged.fixes.map { it.fixAtMs })
        assertEquals(1, merged.markers.count { it.type == MARKER_DISCONNECTED })
        assertTrue(ride.partialFiles().isEmpty())
    }

    @Test
    fun `N3 a clock jump while a rollover is being sealed neither loses data nor blocks recording`() {
        val startWallMs = BASE_MINUTE_MS + 1_000L
        val ride = RideHarness(
            root = tempFolder.newFolder("jump-in-flight"),
            startWallMs = startWallMs,
            readClockOffsetMs = syncedTo(0L, startWallMs),
        )
        rideToRollover(ride)
        ride.onNextSeal {
            ride.jumpWall(-900_000L)
            ride.ride(samples = 3, withFixes = true)
        }
        ride.recorder.onError("roll over now")
        awaitUntil("both halves sealed") { ride.store.pendingBatches().size >= 2 }
        ride.ride(samples = 3, withFixes = true)
        ride.finish()

        val merged = ride.merged()
        assertEquals(ride.expectedPhoneTimesMs, merged.samples.map { it.capturedAtMs })
        assertEquals(ride.expectedPhoneTimesMs, merged.fixes.map { it.fixAtMs })
        assertTrue(ride.states.none { it.writeFailure != null })
        assertNull(ride.recorder.stateSnapshot.writeFailure)
        assertTrue(File(ride.root, "queue").listFiles().orEmpty().isNotEmpty())
    }
}
