package expo.modules.vescapecore.telemetry

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useReaderConnection
import androidx.room.useWriterConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.database.VescapeRoomDatabase
import expo.modules.vescapecore.sync.SyncStore
import expo.modules.vescapecore.sync.SyncTable
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/persistence-macos/RideTrackChunkStoreContract.swift `runRideTrackChunkStoreContract`
 */
class RideTrackChunkStoreHostTest {
  private val minute = 60_000L
  private val t0 = 100 * minute
  private val board = "board-a"
  private val other = "board-b"
  private val now = t0 + 60 * minute
  private val gapMs = 5 * minute

  private fun withDb(block: suspend VescapeRoomDatabase.(VescapeDao) -> Unit): Unit = runBlocking {
    val db = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    try {
      db.vescapeDao().upsertBoard(BoardEntity(board, "Board A", null, 1))
      db.vescapeDao().upsertBoard(BoardEntity(other, "Board B", null, 2))
      db.block(db.vescapeDao())
    } finally { db.close() }
  }

  private fun point(atMs: Long, boardId: String? = board, step: Int = 0) = RideTrackPoint(
    boardId = boardId, fixAtMs = atMs, latitudeE7 = 10_000_000 + step * 311, longitudeE7 = 20_000_000 - step * 97,
    accuracyCm = if (step % 7 == 0) null else if (step % 5 == 0) 9_000 else 400, gpsSpeedCentiMps = if (step % 4 == 0) null else 500 + step,
    bearingCentiDeg = if (step % 3 == 0) null else step * 100 % 36_000, altitudeCm = if (step % 6 == 0) null else 1_000 - step,
  )

  private fun recording(boardId: String?, fromMs: Long = t0, minutes: Int = 3) =
    (0 until minutes * 60).map { point(fromMs + it * 1_000L, boardId, it) }

  private suspend fun drain(dao: VescapeDao, nowMs: Long = now, failures: MutableList<ChunkSealFailure> = mutableListOf()): TelemetryDrainResult {
    val fence = DatabaseReplacementFence()
    return drainTelemetryBuffer(MaintenanceJobScope({ dao }, fence, fence.ticket(), { nowMs }), gapMs) { failures += it }
  }

  private suspend fun VescapeRoomDatabase.sql(statement: String) = useWriterConnection { it.execSQL(statement) }
  private suspend fun VescapeRoomDatabase.long(sql: String): Long = useReaderConnection { connection ->
    connection.usePrepared(sql) { it.step(); it.getLong(0) }
  }
  private suspend fun VescapeRoomDatabase.points() = long("SELECT COUNT(*) FROM ride_track_points")
  private suspend fun VescapeRoomDatabase.chunks() = long("SELECT COUNT(*) FROM ride_track_chunks")

  private suspend fun VescapeDao.exported(boardId: String?, page: Int): List<RideTrackPoint> = buildList {
    var afterMs = Long.MIN_VALUE
    var afterId = Long.MIN_VALUE
    while (true) {
      val rows = getRideExportTrackPage(t0 + 5_500, t0 + 2 * minute + 30_000, boardId, afterMs, afterId, page)
      if (rows.isEmpty()) return@buildList
      addAll(rows.map { it.copy(id = 0) })
      afterMs = rows.last().fixAtMs
      afterId = rows.last().id
    }
  }

  private suspend fun VescapeDao.reads(): Map<String, Any?> = buildMap {
    fun List<RideTrackPoint>.plain() = map { it.copy(id = 0) }
    for (owner in listOf(board, other, null, "board-missing")) {
      put("range $owner", getRideTrackPoints(t0 + 30_500, t0 + 90_000, owner, 10_000).plain().sortedBy { "${it.fixAtMs} ${it.boardId}" })
      put("route $owner", getBucketRouteTrack(t0 + minute, t0 + 2 * minute, owner).plain())
      for (page in listOf(1, 7, 500)) put("export $owner by $page", exported(owner, page))
    }
    put("limited", getRideTrackPoints(0, Long.MAX_VALUE, board, 70).plain())
    put("count", countRideTrackPoints())
    put("first", firstRideTrackAt())
    put("last", lastRideTrackAt())
    for (at in listOf(0, t0, t0 + 500, t0 + 59_500, t0 + 3 * minute)) put("first from $at", firstRideTrackAtOrAfter(at))
    for (at in listOf(t0 - 1, t0 + 59_500, now)) put("last before $at", lastSampleAtOrBefore(at))
    put("exists", rideTrackPointExists(t0 + 1_000, board))
    put("exists on another Board", rideTrackPointExists(t0 + 1_000, "board-missing"))
    put("exists between fixes", rideTrackPointExists(t0 + 1_500, board))
    put("precise", firstPreciseRideTrackFix(t0 + 34_500, t0 + 90_000)?.copy(id = 0, boardId = null))
    put("closed ride", activeRideStartMs(t0 + 3 * minute, gapMs))
  }

  @Test fun packedTracksReadTheSameAsPoints() = withDb { dao ->
    for (owner in listOf(board, other, null)) dao.insertRideTrackPoints(recording(owner, minutes = if (owner == other) 2 else 3))
    dao.insertRideTrackPoints(listOf(point(t0 + 4_000, step = 99)))
    val before = dao.reads()
    dao.packRideTrackMinute(board, t0)
    assertEquals("half packed", before, dao.reads())
    assertEquals(TelemetryDrainResult(minutes = 7, sealedMinutes = 7, failures = 0, yielded = false), drain(dao))
    assertEquals(0L, points())
    assertEquals(8L, chunks())
    assertEquals(before, dao.reads())
    assertEquals(TelemetryDrainResult(0, 0, 0, false), drain(dao))
  }

  @Test fun latePointsMergeIntoTheirChunkAndRepeatedOnesDisappear() = withDb { dao ->
    dao.insertRideTrackPoints(recording(board, minutes = 1).filterIndexed { i, _ -> i != 30 })
    drain(dao)
    dao.insertRideTrackPoints(listOf(point(t0 + 30_000, step = 30), point(t0 + 5_000, step = 5)))
    drain(dao)
    assertEquals(0L, points())
    assertEquals(1L, chunks())
    assertEquals(recording(board, minutes = 1), dao.getRideTrackPoints(0, now, board, 100).map { it.copy(id = 0) })
  }

  @Test fun packingWaitsForTheRideToEnd() = withDb { dao ->
    dao.insertRideTrackPoints(recording(board))
    assertEquals(TelemetryDrainResult(minutes = 2, sealedMinutes = 0, failures = 0, yielded = true), drain(dao, nowMs = t0 + 3 * minute))
    assertEquals(180L, points())
  }

  @Test fun anUndecodableChunkKeepsItsLatePoints() = withDb { dao ->
    dao.insertRideTrackPoints(recording(board, minutes = 1))
    drain(dao)
    sql("UPDATE ride_track_chunks SET payload = X'7F'")
    dao.insertRideTrackPoints(listOf(point(t0 + 500)))
    val failures = mutableListOf<ChunkSealFailure>()
    assertEquals(TelemetryDrainResult(minutes = 1, sealedMinutes = 0, failures = 1, yielded = false), drain(dao, failures = failures))
    assertEquals("ride_track_pack" to TelemetryMinuteKey(board, t0), failures.single().let { it.operation to it.key })
    assertEquals(1L, points())
  }

  @Test fun anUnreadableChunkHidesOnlyItself() = withDb { dao ->
    dao.insertRideTrackPoints(recording(board))
    for (at in listOf(t0, t0 + minute)) sql("""
      INSERT INTO telemetry_frames (captured_at_ms, elapsed_realtime_ms, board_id, flags, changed_mask_1, changed_mask_2,
        speed_centi_kmh, battery_voltage_mv, motor_current_ma, battery_current_ma, duty_permille, erpm, odometer_cm)
      VALUES ($at, 0, '$board', 1, 2147483647, 0, 2000, 80000, 1000, 500, 100, 1000, 1)""")
    drain(dao)
    rebuildRideSummaries(dao)
    suspend fun firstBucket() = dao.getBucketsRange(t0, t0 + minute).single()
    val bucket = firstBucket()
    val bucketSeq = long("SELECT sync_seq FROM telemetry_minute_buckets WHERE bucket_start_ms = $t0")
    assertTrue(bucket.gpsPointCount > 0)

    sql("UPDATE ride_track_chunks SET payload = X'7F' WHERE minute_start_ms = $t0")
    val late = point(t0 + 500)
    dao.insertRideTrackPoints(listOf(late))
    val readable = listOf(late) + recording(board).drop(60)
    suspend fun track() = dao.getRideTrackPoints(0, now, board, 1_000).map { it.copy(id = 0) }
    assertEquals(readable, track())
    assertEquals(readable.filter { it.fixAtMs in t0 + 5_500..t0 + 2 * minute + 30_000 }, dao.exported(board, 7))
    assertEquals(t0 + 59_000, dao.firstRideTrackAtOrAfter(t0 + 1_000))
    assertFalse(dao.rideTrackPointExists(t0 + 1_000, board))
    assertNull(dao.firstPreciseRideTrackFix(t0 + 1_000, t0 + 59_000))

    rebuildRideSummaries(dao)
    dao.refreshBucketRoutePreview(t0, board)
    assertEquals("its minute keeps the stored summary", bucket, firstBucket())
    assertEquals(bucketSeq, long("SELECT sync_seq FROM telemetry_minute_buckets WHERE bucket_start_ms = $t0"))

    dao.deleteRange(t0 + 30_000, t0 + minute + 29_999, board)
    assertEquals("a partial delete reaches everything else", readable.filter { it.fixAtMs !in t0 + 30_000..t0 + minute + 29_999 }, track())
    assertEquals(3L, chunks())
    dao.deleteRange(t0, t0 + minute - 1, board)
    assertEquals("a covering delete removes it", 2L, chunks())
  }

  @Test fun rangeDeletesReachBothForms() = withDb { dao ->
    for (owner in listOf(board, other)) dao.insertRideTrackPoints(recording(owner))
    for (at in listOf(t0, t0 + minute)) dao.packRideTrackMinute(board, at)
    dao.deleteRange(t0 + 30_000, t0 + 2 * minute + 29_999, board)
    val kept = recording(board).filter { it.fixAtMs !in t0 + 30_000..t0 + 2 * minute + 29_999 }
    assertEquals(kept, dao.getRideTrackPoints(0, now, board, 1_000).map { it.copy(id = 0) })
    assertEquals("the fully covered minute's chunk is gone", 1L, chunks())
    assertEquals(t0 + 29_000, long("SELECT last_at_ms FROM ride_track_chunks"))
    assertEquals(180, dao.getRideTrackPoints(0, now, other, 1_000).size)
    dao.packRideTrackMinute(other, t0)
    dao.deleteRangeAllDevices(0, now)
    assertEquals(0L, dao.countRideTrackPoints())
    for (protected in listOf(listOf(TelemetryTimeRange(t0 + 10_000, t0 + 19_999)), emptyList())) {
      dao.insertRideTrackPoints(recording(board))
      dao.packRideTrackMinute(board, t0)
      dao.clearExcept(protected, now)
      assertEquals("Clear History keeps only protected fixes", protected.size * 10L, dao.countRideTrackPoints())
    }
  }

  @Test fun onlyChunksHoldingThisPhonesFixesUpload() = withDb { dao ->
    val chunkStore = SyncStore({ this }, tables = listOf(SyncTable.RIDE_TRACK_CHUNKS))
    chunkStore.bindAccount("acct-1", "https://sync.example", 1L)
    suspend fun pendingChunks() = chunkStore.pendingCount()

    dao.insertRideTrackPoints(recording(board, minutes = 2))
    sql("UPDATE ride_track_points SET pulled = 1 WHERE fix_at_ms < ${t0 + minute}")
    drain(dao)
    assertEquals("the pulled minute stays local", 1, pendingChunks())
    assertEquals(0L, long("SELECT sync_seq + updated_at FROM ride_track_chunks WHERE minute_start_ms = $t0"))
    assertEquals(0L, long("SELECT value FROM sync_sequences WHERE name = 'pull_active'"))

    val stamped = long("SELECT updated_at FROM ride_track_chunks WHERE minute_start_ms = ${t0 + minute}")
    dao.insertRideTrackPoints(listOf(point(t0 + minute + 500)))
    sql("UPDATE ride_track_points SET pulled = 1")
    drain(dao)
    assertEquals("a pulled point joins without a new change time", stamped, long("SELECT updated_at FROM ride_track_chunks WHERE minute_start_ms = ${t0 + minute}"))

    dao.insertRideTrackPoints(listOf(point(t0 + 500)))
    drain(dao)
    assertEquals("a fix from this phone makes the minute upload", 2, pendingChunks())
  }

  @Test fun anotherAccountNeverReceivesAPreviousAccountsTrack() = withDb { dao ->
    val store = SyncStore({ this })
    store.bindAccount("acct-1", "https://sync.example", 1L)
    dao.insertRideTrackPoints(recording(board, minutes = 1))
    dao.packRideTrackMinute(board, t0)
    dao.insertRideTrackPoints(recording(board, fromMs = t0 + minute, minutes = 1))
    store.bindAccount("acct-2", "https://sync.example", 2L)
    drain(dao)
    assertEquals(2L, chunks())
    assertEquals(0, store.pendingCount())
    dao.insertRideTrackPoints(recording(board, fromMs = t0 + 2 * minute, minutes = 1))
    drain(dao)
    assertEquals(1, store.pendingCount())
  }

  @Test fun telemetryStorageHasWorkWhileAClosedTrackMinuteIsUnpacked() = withDb { dao ->
    val fence = DatabaseReplacementFence()
    val scope = MaintenanceJobScope({ dao }, fence, fence.ticket(), { now })
    val settings = AppSettings()
    val job = TelemetryStorageJob()
    assertFalse(job.hasWork(scope, settings))
    dao.insertRideTrackPoints(recording(board, minutes = 1))
    assertTrue(job.hasWork(scope, settings))
    assertEquals(MaintenanceJobOutcome.Completed, job.run(scope, settings))
    assertFalse(job.hasWork(scope, settings))
    assertNull(dao.firstPreciseRideTrackFix(now, now + minute))
  }
}
