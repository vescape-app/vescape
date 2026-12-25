package expo.modules.vescapecore.telemetry

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useReaderConnection
import androidx.room.useWriterConnection
import androidx.sqlite.SQLiteException
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import app.vescape.core.faults.VescFaultCapture
import app.vescape.core.faults.VescFaultCaptureSample
import app.vescape.core.faults.VescFaultOccurrence
import app.vescape.core.faults.VescFaultOccurrenceTracker
import app.vescape.core.faults.VescFaultStore
import app.vescape.core.standalone.StandaloneBoardWarning
import app.vescape.core.standalone.StandaloneFaultCapture
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneLastOdometer
import app.vescape.core.warnings.BoardWarningSeverity
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.BoardSettingEntity
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescFaultOccurrenceEntity
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.database.VescapeRoomDatabase
import expo.modules.vescapecore.faults.toEntity
import expo.modules.vescapecore.sync.MAX_SYNC_WIRE_MS
import java.util.UUID
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** @parity /modules/vescape-core/persistence-macos/ExternalBoardStateContract.swift `runExternalBoardStateContract` */
class ExternalBoardStateIngestHostTest {
  private val t0 = 6_000_000L
  private val now = 600_000_000L
  private val board = "board-a"

  private fun withDb(block: suspend (VescapeRoomDatabase, VescapeDao) -> Unit): Unit = runBlocking {
    val db = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    try {
      db.vescapeDao().upsertBoard(BoardEntity(board, "Board", null, 1))
      block(db, db.vescapeDao())
    } finally { db.close() }
  }

  private suspend fun VescapeDao.ingest(
    faults: List<VescFaultOccurrence> = emptyList(), captures: List<StandaloneFaultCapture> = emptyList(),
    warnings: List<StandaloneBoardWarning> = emptyList(), battery: StandaloneLastBattery? = null, odometer: StandaloneLastOdometer? = null,
    telemetry: List<ExternalChunk> = emptyList(), owner: String = board,
    liveFaultId: (String) -> String? = { null }, isRecording: Boolean = false,
  ) = ingestExternalChunks({ this }, externalIngestEpoch(), ExternalChunkBatch(UUID.randomUUID().toString(), telemetry,
    boardState = ExternalBoardState(owner, faults, captures, warnings, battery, odometer)), now, liveFaultId) { isRecording }

  private fun committed(changed: Boolean) = ExternalChunkIngestResult.Committed(changed)

  private fun fault(id: String, lastObservedAtMs: Long, clearedAtMs: Long? = null, owner: String = board) =
    VescFaultOccurrence(id, owner, 9, t0, lastObservedAtMs, clearedAtMs, false)

  private fun capture(id: String, vararg atMs: Long) = StandaloneFaultCapture(
    VescFaultCapture(id, board, t0 - 5_000, t0, atMs.size), atMs.map { VescFaultCaptureSample(it, 12.5, null, null, null, null, null, null, null, null, null, null, null, null, null) })

  private fun warning(first: Long, last: Long, payload: String = "{\"last\":$last}", kind: String = "cell-spread", severity: BoardWarningSeverity = BoardWarningSeverity.WARN) =
    StandaloneBoardWarning(kind, severity, first, last, payload)

  private suspend fun VescapeRoomDatabase.long(sql: String): Long = useReaderConnection { connection ->
    connection.usePrepared(sql) { it.step(); it.getLong(0) }
  }

  @Test fun aRepeatedFaultAndCaptureAddsNoRowsAndUploadsNothingAgain() = withDb { db, dao ->
    val faults = listOf(fault("f", t0 + 100, t0 + 200))
    val captures = listOf(capture("f", t0 - 100, t0 - 50, t0 - 50), capture("f", t0 - 100))
    assertEquals(committed(true), dao.ingest(faults, captures))
    val seq = db.long("SELECT sync_seq FROM vesc_fault_occurrences")
    assertTrue("the fault is pending upload", seq > 0)
    assertEquals(committed(false), dao.ingest(faults, captures))
    assertEquals(listOf(t0 - 100, t0 - 50), dao.getVescFaultCaptureSamples("f").map { it.capturedAtMs })
    assertEquals(2, dao.getVescFaultCapture("f")?.sampleCount)
    assertEquals(faults.single().toEntity(), dao.getVescFault("f"))
    assertEquals(seq, db.long("SELECT sync_seq FROM vesc_fault_occurrences"))
  }

  @Test fun anOlderBatchNeverReopensOrRewindsAFault() = withDb { _, dao ->
    dao.upsertVescFault(fault("f", t0 + 500, t0 + 600).toEntity())
    dao.setVescFaultDismissed("f", true)
    assertEquals(committed(false), dao.ingest(listOf(fault("f", t0 + 100))))
    assertEquals(committed(false), dao.ingest(listOf(fault("f", t0 + 100, t0 + 700))))
    assertEquals(committed(true), dao.ingest(listOf(fault("f", t0 + 550, t0 + 580))))
    val stored = dao.getVescFault("f")!!
    assertEquals(listOf(t0 + 550, t0 + 580), listOf(stored.lastObservedAtMs, stored.clearedAtMs))
    assertTrue(stored.dismissed)
    dao.upsertVescFault(fault("f", t0 + 560).toEntity())
    assertEquals("a stale live observation cannot reopen it either", t0 + 580, dao.getVescFault("f")?.clearedAtMs)
  }

  @Test fun orphanFaultsCloseAtTheFirstLaterSampleInAnyArrivalOrder() = withDb { _, dao ->
    dao.upsertVescFault(fault("other", t0 + 100, owner = "board-b").toEntity())
    assertEquals(committed(true), dao.ingest(listOf(fault("f", t0 + 100)),
      telemetry = listOf(telemetryChunk(board, watchSample(t0 + 50), watchSample(t0 + 100)))))
    assertNull("a sample up to the last observation does not close it", dao.getVescFault("f")?.clearedAtMs)
    dao.ingest(telemetry = listOf(telemetryChunk(board, watchSample(t0 + 9_000), watchSample(t0 + 5_000))))
    assertEquals(t0 + 5_000, dao.getVescFault("f")?.clearedAtMs)
    assertEquals(t0 + 100, dao.getVescFault("f")?.lastObservedAtMs)
    assertEquals(committed(true), dao.ingest(listOf(fault("late", t0 + 6_000))))
    assertEquals(t0 + 9_000, dao.getVescFault("late")?.clearedAtMs)
    assertNull(dao.getVescFault("other")?.clearedAtMs)
  }

  @Test fun findingsMergeMonotonicallyAndNeverDelete() = withDb { db, dao ->
    assertEquals(committed(true), dao.ingest(warnings = listOf(warning(200, 300), warning(1, 900, kind = "battery-config-mismatch"))))
    assertEquals(committed(true), dao.ingest(warnings = listOf(warning(100, 250, severity = BoardWarningSeverity.CRITICAL))))
    with(dao.getBoardWarnings(board).single()) {
      assertEquals(listOf(100L, 300L), listOf(firstDetectedAt, lastDetectedAt))
      assertEquals("warn" to "{\"last\":300}", severity to payloadJson)
    }
    assertEquals(committed(false), dao.ingest(warnings = listOf(warning(150, 300, "{\"other\":1}"))))
    assertEquals(committed(true), dao.ingest(warnings = listOf(warning(350, 400, severity = BoardWarningSeverity.CRITICAL))))
    with(dao.getBoardWarnings(board).single()) {
      assertEquals(listOf(100L, 400L), listOf(firstDetectedAt, lastDetectedAt))
      assertEquals("critical" to "{\"last\":400}", severity to payloadJson)
    }
    assertEquals(committed(false), dao.ingest())
    assertEquals(0L, db.long("SELECT COUNT(*) FROM sync_actions"))
    assertEquals(1, dao.getBoardWarnings(board).size)
  }

  @Test fun everyLocalDeleteBlocksFindingsUpToItsStamp() = withDb { _, dao ->
    val deletes = listOf<suspend (Long) -> Unit>(
      { dao.deleteBoardWarning(board, "cell-spread", it) },
      { dao.clearBoardWarnings(board, it) },
    )
    var at = 1_000L
    for (delete in deletes) {
      assertEquals(committed(true), dao.ingest(warnings = listOf(warning(at - 10, at))))
      delete(at + 100)
      assertEquals(committed(false), dao.ingest(warnings = listOf(warning(at, at + 100))))
      assertTrue(dao.getBoardWarnings(board).isEmpty())
      at += 1_000
    }
    dao.deleteBoardWarning(board, "cell-spread", at)
    dao.deleteBoardWarning(board, "cell-spread", at - 500)
    assertEquals("a clean evaluation without a row still counts, and the stamp never moves back",
      committed(false), dao.ingest(warnings = listOf(warning(at - 100, at))))
    assertEquals(committed(true), dao.ingest(warnings = listOf(warning(at, at + 1))))
    dao.deleteBoardWithSettings(board, at + 50)
    assertEquals(at + 50, dao.getBoardWarningClearance(board, "cell-spread"))
  }

  @Test fun boardStatsOnlyMoveForwardAndFutureTimesClampToNow() = withDb { _, dao ->
    suspend fun stored(key: String) = JSONObject(dao.getBoardSetting(board, key)!!.valueJson)
    assertEquals(committed(true), dao.ingest(battery = StandaloneLastBattery(80.0, null, 500), odometer = StandaloneLastOdometer(1_000.0, 500)))
    assertTrue(stored("lastBattery").isNull("voltage"))
    for (at in listOf(400L, 500L)) {
      assertEquals(committed(false), dao.ingest(battery = StandaloneLastBattery(10.0, 60.0, at), odometer = StandaloneLastOdometer(1.0, at)))
    }
    assertFalse("the live path is newer-only too", dao.saveNewerLastBattery(board, 5.0, 50.0, 499, now))
    assertEquals(committed(true), dao.ingest(battery = StandaloneLastBattery(70.0, 71.5, now + 99_999), odometer = StandaloneLastOdometer(2_000.0, 600)))
    assertEquals(listOf(70.0, 71.5, now.toDouble()), listOf("percent", "voltage", "at").map(stored("lastBattery")::getDouble))
    assertEquals(now, dao.getBoardSetting(board, "lastBattery")?.updatedAt)
    assertEquals(listOf(2_000.0, 600.0), listOf("meters", "at").map(stored("lastOdometer")::getDouble))
    for (unusable in listOf("{\"percent\":1,\"at\":${now + 5}}", "oops")) {
      dao.upsertBoardSetting(BoardSettingEntity(board, "lastBattery", unusable, 1))
      assertEquals(committed(true), dao.ingest(battery = StandaloneLastBattery(60.0, 70.0, 700)))
    }
  }

  @Test fun unknownBoardsKeepFaultsButGetNoWarningsOrStats() = withDb { _, dao ->
    val stats = StandaloneLastBattery(80.0, 70.0, 500)
    assertEquals(committed(false), dao.ingest(warnings = listOf(warning(1, 2)), battery = stats, owner = "gone"))
    assertEquals(committed(true), dao.ingest(listOf(fault("f", t0, owner = "gone")), warnings = listOf(warning(1, 2)), battery = stats, owner = "gone"))
    assertNotNull(dao.getBoardDeletedAt("gone"))
    assertEquals(1, dao.getVescFaults("gone").size)
    assertTrue(dao.getBoardWarnings("gone").isEmpty())
    assertNull(dao.getBoardSetting("gone", "lastBattery"))
  }

  @Test fun unusableStateIsRejectedAndAFailureRollsEverythingBack() = withDb { db, dao ->
    val rejected = listOf(
      dao.ingest(listOf(fault("", t0))),
      dao.ingest(listOf(fault("f", t0, owner = "board-b"))),
      dao.ingest(captures = listOf(capture(" ", t0))),
      dao.ingest(warnings = listOf(warning(1, 2, "not json"))),
      dao.ingest(battery = StandaloneLastBattery(Double.NaN, null, 1)),
      dao.ingest(odometer = StandaloneLastOdometer(-1.0, 1)),
      dao.ingest(listOf(fault("f", Long.MAX_VALUE))),
      dao.ingest(listOf(fault("f", t0, clearedAtMs = -1))),
      dao.ingest(captures = listOf(capture("f", MAX_SYNC_WIRE_MS + 1))),
      dao.ingest(warnings = listOf(warning(-1, 2))),
      dao.ingest(battery = StandaloneLastBattery(1.0, null, Long.MAX_VALUE)),
      dao.ingest(odometer = StandaloneLastOdometer(1.0, -1)),
    )
    assertTrue("$rejected", rejected.all { it is ExternalChunkIngestResult.Rejected })
    db.useWriterConnection { it.execSQL("CREATE TRIGGER fail_stats BEFORE INSERT ON board_settings BEGIN SELECT RAISE(ABORT, 'full'); END") }
    try {
      dao.ingest(listOf(fault("f", t0)), listOf(capture("f", t0)), listOf(warning(1, 2)), StandaloneLastBattery(1.0, null, 1))
      fail("the failure must surface")
    } catch (_: SQLiteException) {
    }
    for (table in listOf("vesc_fault_occurrences", "vesc_fault_captures", "vesc_fault_capture_samples", "board_warnings", "external_ingest_batches")) {
      assertEquals(table, 0L, db.long("SELECT COUNT(*) FROM $table"))
    }
  }

  @Test fun aLiveFaultAndFutureSamplesNeverCloseAFault() = withDb { _, dao ->
    dao.upsertVescFault(fault("live", t0 + 100).toEntity())
    dao.upsertVescFault(fault("orphan", t0 + 100).toEntity())
    dao.upsertVescFault(fault("recent", now - 1_000).toEntity())
    dao.upsertVescFault(fault("ahead", Long.MAX_VALUE).toEntity())
    dao.ingest(telemetry = listOf(telemetryChunk(board, watchSample(t0 + 5_000)), telemetryChunk(board, watchSample(now + 5_000))),
      liveFaultId = { owner -> "live".takeIf { owner == board } })
    assertEquals(t0 + 5_000, dao.getVescFault("orphan")?.clearedAtMs)
    for (id in listOf("live", "recent", "ahead")) assertNull(id, dao.getVescFault(id)?.clearedAtMs)
    assertEquals("a later batch closes it once the session is gone", committed(true), dao.ingest())
    assertEquals(t0 + 5_000, dao.getVescFault("live")?.clearedAtMs)
    assertNull(dao.getVescFault("recent")?.clearedAtMs)
  }

  @Test fun futureFindingsClampToNowSoAClearStillBlocksThem() = withDb { _, dao ->
    assertEquals(committed(true), dao.ingest(warnings = listOf(warning(now + 100, now + 500))))
    with(dao.getBoardWarnings(board).single()) { assertEquals(listOf(now, now), listOf(firstDetectedAt, lastDetectedAt)) }
    dao.deleteBoardWarning(board, "cell-spread", now)
    assertEquals(committed(false), dao.ingest(warnings = listOf(warning(now - 100, now + 900))))
    assertTrue(dao.getBoardWarnings(board).isEmpty())
  }

  @Test fun clearAllKeepsTheClearanceThatBlocksStaleFindings() = withDb { _, dao ->
    dao.ingest(warnings = listOf(warning(100, 200)))
    dao.deleteBoardWarning(board, "cell-spread", 300)
    dao.clearExcept(emptyList(), now)
    assertEquals(300L, dao.getBoardWarningClearance(board, "cell-spread"))
    assertEquals(committed(false), dao.ingest(warnings = listOf(warning(250, 300))))
    assertEquals(committed(true), dao.ingest(warnings = listOf(warning(250, 301))))
  }

  private class DaoFaultStore(private val dao: VescapeDao) : VescFaultStore {
    private fun VescFaultOccurrenceEntity.model() =
      VescFaultOccurrence(id, boardId, code, occurredAtMs, lastObservedAtMs, clearedAtMs, dismissed)
    override suspend fun getForBoard(boardId: String) = dao.getVescFaults(boardId).map { it.model() }
    override suspend fun getAll() = dao.getAllVescFaults().map { it.model() }
    override suspend fun openLive(boardId: String) = dao.getOpenVescFault(boardId)?.model()
    override suspend fun upsert(occurrence: VescFaultOccurrence) { dao.upsertVescFault(occurrence.toEntity()) }
    override suspend fun setDismissed(id: String, dismissed: Boolean) = dao.setVescFaultDismissed(id, dismissed) > 0
  }

  @Test fun aTakenOverFaultStaysOneRowWhileItsFinalBatchIsDeferred() = withDb { _, dao ->
    var clock = t0 + 2_000
    val tracker = VescFaultOccurrenceTracker(DaoFaultStore(dao), now = { clock }, newId = { "phone" })
    val finalBatch = listOf(fault("watch", t0 + 100))
    val finalTelemetry = listOf(telemetryChunk(board, watchSample(t0 - 1_000), watchSample(t0 - 500)))

    tracker.adopt(fault("watch", t0 + 100))
    assertEquals(ExternalChunkIngestResult.Deferred, dao.ingest(finalBatch, telemetry = finalTelemetry, isRecording = true))
    tracker.onActiveFault(board, 9)
    clock = t0 + 4_000
    tracker.onActiveFault(board, 9)
    dao.ingest(finalBatch, telemetry = finalTelemetry, liveFaultId = tracker::openFaultId)
    tracker.refresh(board)
    clock = t0 + 6_000
    tracker.onActiveFault(board, 9)
    clock = t0 + 7_000
    tracker.onFaultCleared(board)
    dao.ingest(finalBatch)

    assertEquals(listOf(fault("watch", t0 + 7_000, t0 + 7_000).toEntity()), dao.getVescFaults(board))
  }
}
