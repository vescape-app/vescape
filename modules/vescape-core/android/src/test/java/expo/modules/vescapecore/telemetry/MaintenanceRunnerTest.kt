package expo.modules.vescapecore.telemetry

import app.vescape.core.recording.TELEMETRY_CHUNK_VALUE_COLUMNS
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.sync.SyncCoordinator
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** @parity /modules/vescape-core/ios/telemetry/MaintenanceRunnerTests.swift `MaintenanceRunnerTests` */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class MaintenanceRunnerTest {
  private val context = RuntimeEnvironment.getApplication()
  private val dao get() = VescapeDatabase.get(context).vescapeDao()
  private val startMs = 1_700_000_040_000L

  @Before fun setUp() {
    TelemetryRepository.resetForDatabaseSwap()
    AppDataRepository.resetForDatabaseSwap()
    ProfileStatsRepository.resetForDatabaseSwap()
    RideHistoryRepository.resetForDatabaseSwap()
    VescapeDatabase.closeAndReset()
  }

  @After fun tearDown() {
    SyncCoordinator.get(context).setRidingSamples(false)
    TelemetryRepository.resetForDatabaseSwap()
    AppDataRepository.resetForDatabaseSwap()
    ProfileStatsRepository.resetForDatabaseSwap()
    RideHistoryRepository.resetForDatabaseSwap()
    VescapeDatabase.closeAndReset()
  }

  @Suppress("UNCHECKED_CAST")
  private fun status(): Any? = (MaintenanceRunner.snapshot()["jobs"] as List<Map<String, Any?>>)
    .single { it["id"] == RideSummariesJob.id }["status"]

  private suspend fun until(what: String, condition: suspend () -> Boolean) = try {
    withTimeout(20_000) { while (!condition()) delay(20) }
  } catch (timeout: kotlinx.coroutines.TimeoutCancellationException) {
    throw AssertionError("Timed out waiting for $what, status ${status()}", timeout)
  }

  private fun batch(minuteStartMs: Long) = ExternalChunkBatch(listOf(ExternalChunk(null, minuteStartMs, TelemetryChunkCodec.VERSION,
    TelemetryChunkCodec.encode(List(60) {
      TelemetrySample(minuteStartMs + it * 1_000L, 0, null, TELEMETRY_FLAG_KEYFRAME, List(TELEMETRY_CHUNK_VALUE_COLUMNS) { 1_000L })
    }))))

  private suspend fun ingest(minuteStartMs: Long) =
    ExternalChunkIngest.ingest(context, ExternalChunkIngest.transferTicket(), batch(minuteStartMs))

  private suspend fun bucketStarts() = dao.getAllHistoryBucketsAsc().map { it.bucketStartMs }

  @Test fun anIngestedRangeBypassesThePullHoldAndWaitsForTheRecordingToEnd(): Unit = runBlocking {
    MaintenanceRunner.start(context, launchDelayMs = 0)
    until("the launch pass") { status() == "done" }

    MaintenanceRunner.invalidateRideSummaries(context)
    MaintenanceRunner.trigger("test")
    until("the hold") { status() == "pending" }
    assertEquals(ExternalChunkIngestResult.Committed(true), ingest(startMs))
    until("the range rebuild") { dao.pendingRideSummariesRange() == null }
    until("the job to settle") { MaintenanceRunner.snapshot()["running"] == false }
    assertEquals(listOf(startMs), bucketStarts())
    assertEquals("the held full rebuild is still owed", "pending", status())
    assertNull(dao.storedMaintenanceFingerprint(RideSummariesJob.id))

    MaintenanceRunner.onSyncDrained()
    until("the full rebuild") { status() == "done" }
    assertNotNull(dao.storedMaintenanceFingerprint(RideSummariesJob.id))

    val sync = SyncCoordinator.get(context)
    sync.setRidingSamples(true)
    assertEquals(ExternalChunkIngestResult.Deferred, ingest(startMs + 600_000))
    dao.widenRideSummariesRange(startMs, startMs + 60_000, startMs)
    MaintenanceRunner.trigger("test")
    until("the recording to defer the range") { status() == "pending" }
    assertTrue(dao.pendingRideSummariesRange() != null)
    sync.setRidingSamples(false)
    MaintenanceRunner.onRecordingEnded()
    until("the range after the recording") { dao.pendingRideSummariesRange() == null }
  }
}
