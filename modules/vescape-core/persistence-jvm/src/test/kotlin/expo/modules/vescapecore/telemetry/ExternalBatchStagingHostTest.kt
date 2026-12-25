package expo.modules.vescapecore.telemetry

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useWriterConnection
import androidx.sqlite.SQLiteException
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import app.vescape.core.faults.VescFaultCapture
import app.vescape.core.faults.VescFaultOccurrence
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.StandaloneBoardWarning
import app.vescape.core.standalone.StandaloneFaultCapture
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneLastOdometer
import app.vescape.core.standalone.StandaloneMinuteChunk
import app.vescape.core.standalone.StandaloneRideBatch
import app.vescape.core.standalone.StandaloneRideBatchCodec
import app.vescape.core.standalone.StandaloneRideMarker
import app.vescape.core.warnings.BoardWarningSeverity
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.PlaceEntity
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescapeRoomDatabase
import expo.modules.vescapecore.database.prepareRestoredDatabase
import expo.modules.vescapecore.sync.MAX_SYNC_KEY_LENGTH
import expo.modules.vescapecore.sync.MAX_SYNC_WIRE_MS
import java.io.File
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

private const val MINUTE = 60_000L
private const val HOME_E7 = 520_000_000
private const val AWAY_E7 = 530_000_000

/** @parity /modules/vescape-core/persistence-macos/ExternalBatchStagingContract.swift `runExternalBatchStagingContract` */
class ExternalBatchStagingHostTest {
  private val t0 = 100 * MINUTE
  private val now = 10_000 * MINUTE
  private val board = "board-a"
  private val root: File = Files.createTempDirectory("external-batches").toFile()
  private val database = File(root, "test.db")
  private val staged = File(root, "staged")
  private var blocked = false
  private val changedBoards = mutableListOf<String>()
  private val changes get() = changedBoards.size
  private var afterChange: suspend () -> Unit = {}
  private val fence = DatabaseReplacementFence()
  private val failures = mutableListOf<String>()
  private var db = open()
  private var staging = staging()
  private val dao get() = db.vescapeDao()

  @After fun tearDown() {
    db.close()
    root.deleteRecursively()
  }

  private fun open() = Room.databaseBuilder<VescapeRoomDatabase>(database.path).addCallback(SyncSchema.onCreate)
    .setDriver(BundledSQLiteDriver()).build()

  private fun staging() = ExternalBatchStaging(staged, { db.vescapeDao() }, fence, { blocked }, { null }, { now },
    { operation, _ -> failures += operation }, { changedBoards += it; runBlocking { withTimeout(10_000) { afterChange() } } })

  private fun restart(whileClosed: () -> Unit = {}) {
    db.close()
    whileClosed()
    db = open()
    staging = staging()
  }

  private fun samples(vararg samples: TelemetrySample) = samples.groupBy { telemetryMinuteStart(it.capturedAtMs) }
    .map { (minute, group) -> StandaloneMinuteChunk(minute, TelemetryChunkCodec.VERSION, TelemetryChunkCodec.encode(group)) }

  private fun fixes(vararg fixes: RideTrackFix) = fixes.groupBy { telemetryMinuteStart(it.fixAtMs) }
    .map { (minute, group) -> StandaloneMinuteChunk(minute, RideTrackChunkCodec.VERSION, RideTrackChunkCodec.encode(group)) }

  private fun batch(id: String, atMs: Long = t0) = StandaloneRideBatch(batchId = id, boardId = board, telemetryChunks = samples(watchSample(atMs)))

  private suspend fun receive(batch: StandaloneRideBatch) = staging.receive(dao.externalIngestEpoch(), batch)

  private suspend fun drain(): List<Pair<String, BatchAckStatus>> =
    mutableListOf<BatchAck>().also { acks -> staging.drain(acks::add) }.map { it.batchId to it.status }

  private suspend fun storedSamples() = dao.getTelemetryChunkHeaders(0, now, null, true)
    .flatMap { TelemetryChunks.samples(dao, it.id) }.map { it.capturedAtMs }.sorted()

  private suspend fun storedFixes() = dao.getRideTrackChunkHeaders(0, now, null, true)
    .flatMap { RideTrackChunks.samples(dao, it.id) }.sortedBy { it.fixAtMs }

  private fun stagedFiles() = staged.walk().filter { it.isFile }.toList()

  private suspend fun protect(latitudeE7: Int, enabled: Boolean = true) =
    dao.upsertPlace(PlaceEntity("zone-$latitudeE7", "custom", "Zone", "home", latitudeE7, 210_000_000, enabled, 200, 1, 1))

  @Test fun aCommittedBatchIsAnsweredFromTheLedgerAfterARestart(): Unit = runBlocking {
    assertEquals(BatchAck(batchId = "a", status = BatchAckStatus.COMMITTED), receive(batch("a")))
    restart()
    assertEquals(BatchAckStatus.COMMITTED, receive(batch("a", t0 + MINUTE)).status)
    assertEquals("a repeated id merges nothing", listOf(t0), storedSamples())
    assertEquals(1, changes)
  }

  @Test fun clockOffsetRegroupsMinutesBeforePrivacyZonesDropFixesAndMatchedSamples(): Unit = runBlocking {
    protect(HOME_E7)
    protect(AWAY_E7, enabled = false)
    val offsetMs = 45_000L
    val hiddenMs = t0 + 100_000
    val keptMs = listOf(hiddenMs - 15_001, hiddenMs + 11_000, hiddenMs + 40_000)
    val droppedMs = listOf(hiddenMs - 15_000, hiddenMs, hiddenMs + 10_000)
    val batch = StandaloneRideBatch(
      batchId = "a", boardId = board, clockOffsetMs = offsetMs,
      telemetryChunks = samples(*(keptMs + droppedMs).sorted().map { watchSample(it - offsetMs) }.toTypedArray()),
      rideTrackChunks = fixes(watchFix(hiddenMs - offsetMs, HOME_E7), watchFix(hiddenMs + 20_000 - offsetMs, AWAY_E7)),
    )
    assertEquals(BatchAckStatus.COMMITTED, receive(batch).status)
    assertEquals(keptMs, storedSamples())
    assertEquals(listOf(watchFix(hiddenMs + 20_000, AWAY_E7)), storedFixes())
    assertEquals(
      listOf(t0 + MINUTE, t0 + 2 * MINUTE), dao.getTelemetryChunkHeaders(0, now, null, true).map { it.minuteStartMs }.sorted(),
    )
  }

  @Test fun aGrowingMinuteRepeatsItsFixesWithoutLosingCloseOnes(): Unit = runBlocking {
    val all = List(12) { watchFix(t0 + it * 1_000L) }
    for ((id, count) in listOf("a" to 5, "b" to 12)) {
      val batch = StandaloneRideBatch(batchId = id, boardId = board, rideTrackChunks = fixes(*all.take(count).toTypedArray()))
      assertEquals(BatchAckStatus.COMMITTED, receive(batch).status)
    }
    assertEquals(all, storedFixes())
  }

  @Test fun aBatchStagedWhileBlockedSurvivesARestartAndHoldsNoHiddenData(): Unit = runBlocking {
    protect(HOME_E7)
    blocked = true
    val batch = StandaloneRideBatch(
      batchId = "a", boardId = board, clockOffsetMs = 1_000,
      telemetryChunks = samples(watchSample(t0), watchSample(t0 + 30_000)), rideTrackChunks = fixes(watchFix(t0, HOME_E7)),
      markers = listOf(StandaloneRideMarker(t0, 1, "recording_stop")),
    )
    repeat(2) { assertEquals(BatchAck(batchId = "a", status = BatchAckStatus.STAGED), receive(batch)) }
    val onDisk = StandaloneRideBatchCodec.decode(stagedFiles().single().readBytes())
    assertTrue("no in-zone fix reaches the disk", onDisk.rideTrackChunks.isEmpty())
    assertEquals(listOf(t0 + 31_000), onDisk.telemetryChunks.flatMap { TelemetryChunkCodec.decode(it.payload) }.map { it.capturedAtMs })

    restart()
    assertTrue("still recording", drain().isEmpty())
    assertTrue(storedSamples().isEmpty())
    blocked = false
    assertEquals(listOf("a" to BatchAckStatus.COMMITTED), drain())
    assertEquals(listOf(t0 + 31_000), storedSamples())
    assertEquals(listOf(t0 + 1_000), dao.getMarkers(0, now, null).map { it.occurredAtMs })
    assertTrue(stagedFiles().isEmpty())
    assertTrue(drain().isEmpty())
    assertEquals(BatchAckStatus.COMMITTED, receive(batch).status)
    assertEquals(1, changes)
  }

  @Test fun clearAllFencesStagedAndInFlightBatchesEvenWhenTheProcessDiesBeforeThePurge(): Unit = runBlocking {
    for ((id, protected) in listOf("plain" to emptyList(), "favorites" to listOf(TelemetryTimeRange(1, 2)))) {
      blocked = true
      val arrival = dao.externalIngestEpoch()
      assertEquals(BatchAckStatus.STAGED, receive(batch(id)).status)
      dao.clearExcept(protected, now)
      assertEquals("a transfer from before the wipe is fenced", BatchAckStatus.FENCED, staging.receive(arrival, batch("$id-late")).status)
      restart()
      blocked = false
      assertEquals(listOf(id to BatchAckStatus.FENCED), drain())
      assertTrue(stagedFiles().isEmpty())
      for (resent in listOf(id, "$id-late")) assertEquals(BatchAckStatus.FENCED, receive(batch(resent)).status)
      assertTrue("cleared rides stay cleared", storedSamples().isEmpty())
    }
    assertEquals(BatchAckStatus.COMMITTED, receive(batch("next")).status)
  }

  @Test fun aCommittedBatchStaysCommittedAfterClearAll(): Unit = runBlocking {
    receive(batch("a"))
    dao.clearExcept(emptyList(), now)
    assertEquals(BatchAckStatus.COMMITTED, receive(batch("a")).status)
    assertTrue(storedSamples().isEmpty())
  }

  @Test fun aRestoredBackupOfTheSameDatabaseFencesStagedBatches(): Unit = runBlocking {
    dao.externalIngestEpoch()
    val backup = File(root, "backup.db")
    restart { database.copyTo(backup) }
    blocked = true
    assertEquals(BatchAckStatus.STAGED, receive(batch("a")).status)
    restart {
      root.listFiles { file -> file.name.startsWith(database.name) }!!.forEach { it.delete() }
      backup.copyTo(database)
      BundledSQLiteDriver().open(database.path).use(::prepareRestoredDatabase)
    }
    blocked = false
    assertEquals(listOf("a" to BatchAckStatus.FENCED), drain())
    assertTrue(storedSamples().isEmpty())
  }

  @Test fun aStorageFailureStagesTheBatchUntilTheDatabaseAcceptsIt(): Unit = runBlocking {
    db.useWriterConnection {
      it.execSQL("CREATE TRIGGER full_disk BEFORE INSERT ON telemetry_chunks BEGIN SELECT RAISE(ABORT, 'full disk'); END")
    }
    assertEquals(BatchAckStatus.STAGED, receive(batch("a")).status)
    assertEquals(listOf("external_batch_ingest"), failures)
    assertNull("the ledger rolls back with the merge", dao.externalBatchOutcome("a"))
    db.useWriterConnection { it.execSQL("DROP TRIGGER full_disk") }
    assertEquals(listOf("a" to BatchAckStatus.COMMITTED), drain())
    assertEquals(listOf(t0), storedSamples())
  }

  @Test fun clearAllDuringADrainAcksEachBatchOnceAndCallbacksRunOutsideTheFence(): Unit = runBlocking {
    blocked = true
    receive(batch("a"))
    receive(batch("b", t0 + MINUTE))
    blocked = false
    val acks = mutableListOf<BatchAck>()
    afterChange = {
      acks += fence.fence {
        dao.clearExcept(emptyList(), now)
        staging.discardFenced()
      }
    }
    staging.drain { ack ->
      runBlocking { withTimeout(10_000) { fence.writeCurrent {} } }
      acks += ack
    }
    assertEquals(listOf("a", "b"), acks.map { it.batchId }.sorted())
    assertEquals(listOf(BatchAckStatus.COMMITTED, BatchAckStatus.FENCED), acks.map { it.status }.sorted())
    assertEquals(1, changes)
    assertTrue(stagedFiles().isEmpty())
    assertTrue("cleared rides stay cleared", storedSamples().isEmpty())
  }

  @Test fun aStrayFileInTheStagingDirectoryIsRemoved(): Unit = runBlocking {
    staged.mkdirs()
    val stray = File(staged, "stray")
    stray.writeText("x")
    assertTrue(drain().isEmpty())
    assertFalse(stray.exists())
    blocked = true
    receive(batch("a"))
    stray.writeText("x")
    blocked = false
    assertEquals(listOf("a" to BatchAckStatus.COMMITTED), drain())
    assertTrue(failures.isEmpty())
  }

  @Test fun aDatabaseThatOnlyReadsStillStagesFilteredBatchesAndFencesStaleOnes(): Unit = runBlocking {
    protect(HOME_E7)
    val stale = dao.externalIngestEpoch()
    dao.clearExcept(emptyList(), now)
    val ticket = dao.externalIngestEpoch()
    db.useWriterConnection { it.execSQL("PRAGMA query_only = 1") }
    assertEquals("a ticket needs no write", ticket, dao.externalIngestEpoch())
    val batch = batch("a", t0 + MINUTE).copy(
      telemetryChunks = samples(watchSample(t0), watchSample(t0 + MINUTE)), rideTrackChunks = fixes(watchFix(t0, HOME_E7)),
    )
    assertEquals(BatchAckStatus.STAGED, staging.receive(ticket, batch).status)
    assertEquals(listOf("external_batch_ingest"), failures)
    assertTrue("no in-zone fix reaches the disk", StandaloneRideBatchCodec.decode(stagedFiles().single().readBytes()).rideTrackChunks.isEmpty())
    assertEquals(BatchAckStatus.FENCED, staging.receive(stale, batch("stale")).status)
    assertEquals("a stale batch is never staged", 1, stagedFiles().size)
    db.useWriterConnection { it.execSQL("PRAGMA query_only = 0") }
    assertEquals(listOf("a" to BatchAckStatus.COMMITTED), drain())
    assertEquals(listOf(t0 + MINUTE), storedSamples())
  }

  @Test fun aBatchIsNotStagedWhenPrivacyZonesAreUnreadable(): Unit = runBlocking {
    val ticket = dao.externalIngestEpoch()
    db.useWriterConnection { it.execSQL("ALTER TABLE places RENAME TO unreadable_places") }
    val failure = runCatching { staging.receive(ticket, batch("a")) }.exceptionOrNull()
    assertTrue("$failure", failure is SQLiteException)
    assertTrue(stagedFiles().isEmpty())
  }

  @Test fun invalidBoardIdsAndTimesAreRejectedBeforeAndAfterTheClockShift(): Unit = runBlocking {
    fun extras(id: String, atMs: Long, offsetMs: Long): List<StandaloneRideBatch> {
      val base = StandaloneRideBatch(batchId = id, boardId = board, clockOffsetMs = offsetMs)
      val occurrence = VescFaultOccurrence("fault", board, 1, t0, t0, null, false)
      val capture = VescFaultCapture("fault", board, t0, t0, 0)
      val warning = StandaloneBoardWarning("kind", BoardWarningSeverity.entries.first(), t0, t0, "{}")
      return listOf(
        base.copy(faultOccurrences = listOf(occurrence.copy(occurredAtMs = atMs))),
        base.copy(faultOccurrences = listOf(occurrence.copy(lastObservedAtMs = atMs))),
        base.copy(faultOccurrences = listOf(occurrence.copy(clearedAtMs = atMs))),
        base.copy(faultCaptures = listOf(StandaloneFaultCapture(capture.copy(startedAtMs = atMs), emptyList()))),
        base.copy(faultCaptures = listOf(StandaloneFaultCapture(capture.copy(openedAtMs = atMs), emptyList()))),
        base.copy(boardWarnings = listOf(warning.copy(firstDetectedAtMs = atMs))),
        base.copy(boardWarnings = listOf(warning.copy(lastDetectedAtMs = atMs))),
        base.copy(lastBattery = StandaloneLastBattery(percent = 50.0, at = atMs)),
        base.copy(lastOdometer = StandaloneLastOdometer(meters = 1.0, at = atMs)),
      )
    }
    val invalid = listOf(" ", "", "b".repeat(MAX_SYNC_KEY_LENGTH + 1)).map { StandaloneRideBatch(batchId = "board", boardId = it) } +
      extras("before", -1, 1) + extras("early", 0, -1) + extras("late", MAX_SYNC_WIRE_MS, 1)
    for (batch in invalid) assertEquals("$batch", BatchAckStatus.REJECTED, receive(batch).status)
    for ((index, batch) in (extras("first", 1, -1) + extras("last", MAX_SYNC_WIRE_MS - 1, 1)).withIndex()) {
      assertEquals("$batch", BatchAckStatus.COMMITTED, receive(batch.copy(batchId = "valid-$index")).status)
    }
  }

  @Test fun rejectedAndBlockedBatchesWriteNothing(): Unit = runBlocking {
    blocked = true
    val invalid = listOf(
      batch(" "),
      batch("codec").let { it.copy(telemetryChunks = it.telemetryChunks.map { chunk -> chunk.copy(codecVersion = 2) }) },
      batch("payload").let { it.copy(clockOffsetMs = 5, telemetryChunks = it.telemetryChunks.map { chunk -> chunk.copy(payload = byteArrayOf(0x7F)) }) },
      batch("offset").copy(clockOffsetMs = Long.MIN_VALUE),
      batch("early").copy(clockOffsetMs = -2 * t0),
      batch("marker").copy(clockOffsetMs = 1, markers = listOf(StandaloneRideMarker(Long.MAX_VALUE, 0, "gap"))),
    )
    for (batch in invalid) {
      val ack = receive(batch)
      assertEquals(batch.batchId, BatchAckStatus.REJECTED, ack.status)
      assertNotNull(ack.reason)
    }
    assertTrue(stagedFiles().isEmpty())
    blocked = false

    receive(batch("stored"))
    db.useWriterConnection { it.execSQL("UPDATE telemetry_chunks SET payload = x'7F'") }
    val refused = receive(batch("late", t0 + 1))
    assertEquals(BatchAckStatus.BLOCKED, refused.status)
    assertNotNull(refused.reason)
    assertNull(dao.externalBatchOutcome("late"))

    blocked = true
    assertEquals(BatchAckStatus.STAGED, receive(batch("late", t0 + 1)).status)
    blocked = false
    repeat(2) { assertEquals(listOf("late" to BatchAckStatus.BLOCKED), drain()) }
    assertEquals("a blocked batch stays staged", 1, stagedFiles().size)
  }
}
