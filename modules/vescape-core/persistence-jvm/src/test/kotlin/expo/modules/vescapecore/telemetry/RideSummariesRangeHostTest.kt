package expo.modules.vescapecore.telemetry

import androidx.room.Room
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TELEMETRY_MASK_MOTOR_CURRENT
import app.vescape.core.recording.TELEMETRY_MASK_SPEED
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.TelemetryFrameEntity
import expo.modules.vescapecore.database.TelemetryMinuteBucketEntity
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.database.VescapeRoomDatabase
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

/** @parity /modules/vescape-core/persistence-macos/ExternalChunkContract.swift `runRideSummariesRangeContract` */
class RideSummariesRangeHostTest {
  private val minute = 60_000L
  private val hour = 60 * minute
  private val edge = 10 * hour
  private val now = 1_000 * hour
  private val board = "board-a"
  private val other = "board-b"
  private val fence = DatabaseReplacementFence()
  private val settings = AppSettings()

  private fun withDb(block: suspend (VescapeDao) -> Unit): Unit = runBlocking {
    val db = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    try { block(db.vescapeDao()) } finally { db.close() }
  }

  private fun scope(
    dao: VescapeDao, pullHeld: () -> Boolean = { false }, isRecording: () -> Boolean = { false }, committed: () -> Unit = {}, at: Long = now,
    rangeRebuilt: (List<RideSummariesWindow>) -> Unit = {},
  ) = MaintenanceJobScope({ dao }, fence, fence.ticket(), { at }, committed = committed, rangeRebuilt = rangeRebuilt, pullHeld = pullHeld, isRecording = isRecording)

  private suspend fun runJob(scope: MaintenanceJobScope): MaintenanceJobOutcome {
    assertTrue(RideSummariesJob.hasWork(scope, settings))
    RideSummariesJob.begin(scope, settings)
    val outcome = RideSummariesJob.run(scope, settings)
    if (outcome == MaintenanceJobOutcome.Completed) RideSummariesJob.complete(scope, settings)
    return outcome
  }

  private fun frame(at: Long, owner: String?, keyframe: Boolean, speed: Int, currentMa: Int) = TelemetryFrameEntity(
    capturedAtMs = at, elapsedRealtimeMs = at, boardId = owner, canId = null, flags = if (keyframe) TELEMETRY_FLAG_KEYFRAME else 0,
    changedMask1 = if (keyframe) Int.MAX_VALUE else TELEMETRY_MASK_SPEED or TELEMETRY_MASK_MOTOR_CURRENT, changedMask2 = 0,
    speedCentiKmh = speed, batteryVoltageMv = 80_000.takeIf { keyframe }, motorCurrentMa = currentMa, batteryCurrentMa = 500.takeIf { keyframe },
    dutyPermille = 100.takeIf { keyframe }, pitchCentiDeg = 0, rollCentiDeg = 0, balancePitchCentiDeg = 0, balanceCurrentMa = 0,
    erpm = 1_000, state = 1, switchState = 1, adc1Milli = 0, adc2Milli = 0, odometerCm = at.takeIf { keyframe },
    tempMosfetDeciC = 300, tempMotorDeciC = 300,
  )

  private suspend fun VescapeDao.phoneRide(fromMs: Long, toMs: Long, owner: String?, spins: List<LongRange> = emptyList(), latitudeE7: Int = 520_000_000) {
    insertFrames((fromMs until toMs step 500).map { at ->
      if (spins.any { at in it }) frame(at, owner, (at - fromMs) % 20_000 == 0L, 5_000, 1_000)
      else frame(at, owner, (at - fromMs) % 20_000 == 0L, 3_000, 20_000)
    })
    insertRideTrackPoints((fromMs until toMs step 7_000).map { at ->
      RideTrackPoint(boardId = owner, fixAtMs = at, latitudeE7 = latitudeE7 + (at / 1_000 % 10_000).toInt(), longitudeE7 = 210_000_000,
        accuracyCm = 500, gpsSpeedCentiMps = 500, bearingCentiDeg = null, altitudeCm = null)
    })
  }

  private suspend fun VescapeDao.watchRide(minutes: LongProgression, owner: String?, speed: Long = 7_000) = ingestExternalChunks({ this }, externalIngestEpoch(),
    externalBatch(
      minutes.map { start -> telemetryChunk(owner, *(0 until minute step 500).map { watchSample(start + it, speed) }.toTypedArray()) },
      minutes.map { start -> trackChunk(owner, *(0 until minute step 1_000).map { watchFix(start + it, 520_100_000 + it.toInt() / 10) }.toTypedArray()) },
    ), now, { null }) { false }

  private fun TelemetryMinuteBucketEntity.syncState() = this to (syncSeq to updatedAt)

  private suspend fun VescapeDao.excludedMs(): Set<Pair<String, Long>> =
    getExclusions(Long.MIN_VALUE, Long.MAX_VALUE, null).flatMap { range -> (range.startMs..range.endMs step 500).map { range.boardId to it } }.toSet()

  @Test fun rangeRebuildEqualsAFullRebuildAcrossEveryCarry() = withDb { dao ->
    dao.phoneRide(edge - 90 * minute, edge - 80 * minute, other)
    dao.phoneRide(edge - 6 * minute, edge - 2 * minute, board, spins = listOf(edge - 2 * minute - 3_000 until edge - 2 * minute))
    dao.phoneRide(edge - 6 * minute, edge + 9 * minute, other, latitudeE7 = 525_000_000)
    dao.phoneRide(edge + 4 * minute, edge + 12 * minute, board, spins = listOf(edge + 4 * minute until edge + 5 * minute + 20_000))
    dao.phoneRide(edge + 30 * hour, edge + 30 * hour + 3 * minute, board)
    dao.phoneRide(edge + 30 * hour + minute, edge + 30 * hour + 3 * minute, other)
    assertEquals(MaintenanceJobOutcome.Completed, runJob(scope(dao)))
    val before = dao.getAllHistoryBucketsAsc().associate { (it.bucketStartMs to it.boardId) to it.syncState() }
    val fingerprint = dao.storedMaintenanceFingerprint(RideSummariesJob.id)

    assertEquals(ExternalChunkIngestResult.Committed(true), dao.watchRide(edge - 2 * minute until edge + 4 * minute step minute, board))
    assertEquals("a current history only needs the range", MaintenanceJobOutcome.RangeCompleted, runJob(scope(dao)))
    assertEquals(fingerprint, dao.storedMaintenanceFingerprint(RideSummariesJob.id))
    assertNull(dao.pendingRideSummariesRange())
    assertFalse(RideSummariesJob.hasWork(scope(dao), settings))

    val ranged = dao.getAllHistoryBucketsAsc().map { it.syncState() }
    val rangedExclusions = dao.excludedMs()
    assertEquals(MaintenanceJobOutcome.Completed, rebuildRideSummaries(dao, nowMs = now))
    assertEquals("a full rebuild changes nothing, not even sync state", ranged, dao.getAllHistoryBucketsAsc().map { it.syncState() })
    assertEquals(rangedExclusions, dao.excludedMs())

    val changed = ranged.filter { (bucket, state) -> before[bucket.bucketStartMs to bucket.boardId]?.let { it.first != bucket || it.second != state } ?: true }
      .map { (bucket, _) -> bucket.bucketStartMs to bucket.boardId }.toSet()
    val ingested = (edge - 2 * minute until edge + 4 * minute step minute).map { it to board }.toSet()
    assertTrue(changed.containsAll(ingested))
    assertTrue("only the carry tail changes outside the range, got ${changed - ingested}",
      (changed - ingested).all { it.first in edge - 2 * minute..edge + 5 * minute })
  }

  @Test fun aGapBeforeTheWindowSettlesFreeSpinWithoutReadingTheEarlierRide() = withDb { dao ->
    val endMs = edge - 10 * minute
    dao.phoneRide(edge - 40 * minute, endMs, board, spins = listOf(endMs - 3_000 until endMs))
    assertEquals(MaintenanceJobOutcome.Completed, runJob(scope(dao)))
    dao.watchRide(edge..edge + minute step minute, board, speed = 5_000)
    assertEquals(MaintenanceJobOutcome.RangeCompleted, runJob(scope(dao)))
    val ranged = dao.getAllHistoryBucketsAsc().map { it.syncState() }
    val rangedExclusions = dao.excludedMs()
    assertEquals(MaintenanceJobOutcome.Completed, rebuildRideSummaries(dao, nowMs = now))
    assertEquals(ranged, dao.getAllHistoryBucketsAsc().map { it.syncState() })
    assertEquals(rangedExclusions, dao.excludedMs())

    val afterGap = dao.settledHistory(board, edge, edge)
    assertEquals("the last state stays for delta frames", endMs - 500, afterGap.last().at)
    assertTrue("one anchor piece is enough", afterGap.first().at >= endMs - minute)
    val withoutGap = dao.settledHistory(board, endMs, endMs)
    assertEquals("a continuing ride is still read back to where it settles", edge - 40 * minute, withoutGap.first().at)
    assertEquals(withoutGap.sortedBy { it.at }, withoutGap)
  }

  @Test fun theNextRidesFirstFixIsRebuiltAfterAGap() = withDb { dao ->
    dao.phoneRide(edge + 30 * minute, edge + 32 * minute, board)
    runJob(scope(dao))
    suspend fun distance() = dao.getAllHistoryBucketsAsc().single { it.bucketStartMs == edge + 30 * minute }.gpsDistanceCm
    val alone = distance()
    dao.watchRide(edge..edge step minute, board)
    runJob(scope(dao))
    assertTrue("the first phone fix now continues from the watch's last fix", distance() > alone)
  }

  @Test fun neighboursKeepTheirBucketsWithoutBeingRead() = withDb { dao ->
    dao.phoneRide(edge, edge + minute, board)
    dao.phoneRide(edge + 20 * minute, edge + 21 * minute, board)
    runJob(scope(dao))
    val sentinel = dao.getAllHistoryBucketsAsc().first().copy(maxAbsSpeedCentiKmh = 9_999)
    dao.updateBucket(sentinel)
    dao.watchRide(edge + 10 * minute..edge + 10 * minute step minute, board)
    runJob(scope(dao))
    assertEquals(9_999, dao.getAllHistoryBucketsAsc().first().maxAbsSpeedCentiKmh)
    assertEquals(3, dao.getAllHistoryBucketsAsc().size)
  }

  @Test fun aHeldPullRebuildsOnlyTheRangeAndLeavesTheHistoryStale() = withDb { dao ->
    dao.phoneRide(edge - 50 * hour, edge - 50 * hour + minute, board)
    dao.phoneRide(now - 3 * minute, now - 2 * minute, board)
    val held = scope(dao, pullHeld = { true })
    assertFalse("a held full rebuild is not runnable work", RideSummariesJob.hasWork(held, settings))
    dao.watchRide(now - 2 * minute..now - 2 * minute step minute, board)
    assertEquals("a just closed ride is not deferred by the split gap", MaintenanceJobOutcome.RangeCompleted, runJob(held))
    assertEquals(listOf(now - 2 * minute), dao.getAllHistoryBucketsAsc().map { it.bucketStartMs })
    assertNull(dao.storedMaintenanceFingerprint(RideSummariesJob.id))
    assertFalse(RideSummariesJob.hasWork(held, settings))
    assertTrue(RideSummariesJob.hasWork(scope(dao), settings))
    assertEquals(MaintenanceJobOutcome.Completed, runJob(scope(dao, at = now + hour)))
    assertNotNull(dao.storedMaintenanceFingerprint(RideSummariesJob.id))
  }

  @Test fun aHoldThatStartsDuringTheRangeStopsTheFullRebuild() = withDb { dao ->
    dao.phoneRide(edge, edge + minute, board)
    dao.watchRide(edge + 50 * hour..edge + 50 * hour step minute, board)
    var held = false
    assertEquals(MaintenanceJobOutcome.RangeCompleted, runJob(scope(dao, pullHeld = { held }, committed = { held = true })))
    assertNull(dao.storedMaintenanceFingerprint(RideSummariesJob.id))
    assertEquals(listOf(edge + 50 * hour), dao.getAllHistoryBucketsAsc().map { it.bucketStartMs })
  }

  @Test fun recordingAndInterruptionsKeepTheRangeAndAWiderIngestIsNotDropped() = withDb { dao ->
    dao.watchRide(edge until edge + 3 * hour step 30 * minute, board)
    val range = dao.pendingRideSummariesRange()
    assertTrue(runJob(scope(dao, isRecording = { true })) is MaintenanceJobOutcome.Deferred)
    assertEquals(range, dao.pendingRideSummariesRange())
    assertTrue(dao.getAllHistoryBucketsAsc().isEmpty())

    var recording = false
    val rebuilt = mutableListOf<List<RideSummariesWindow>>()
    assertTrue(runJob(scope(dao, isRecording = { recording }, committed = { recording = true }, rangeRebuilt = rebuilt::add)) is MaintenanceJobOutcome.Deferred)
    assertEquals("an interrupted rebuild restarts from the durable range", range, dao.pendingRideSummariesRange())

    assertTrue("an unfinished range reports nothing", rebuilt.isEmpty())
    var steps = 0
    val outcome = runJob(scope(dao, pullHeld = { true }, committed = {
      if (steps++ == 1) runBlocking { dao.watchRide(edge + minute..edge + minute step minute, board) }
    }, rangeRebuilt = { runBlocking { assertEquals(7, dao.getAllHistoryBucketsAsc().size) }; rebuilt += it }))
    assertEquals("the range reports once, after its last bucket", listOf(edge to edge + 2 * hour + 31 * minute),
      rebuilt.map { windows -> windows.minOf { it.fromMs } to windows.maxOf { it.toMs } })
    assertEquals(MaintenanceJobOutcome.RangeCompleted, outcome)
    assertNull(dao.pendingRideSummariesRange())
    assertTrue("a minute ingested behind the rebuild cursor is rebuilt too",
      dao.getAllHistoryBucketsAsc().any { it.bucketStartMs == edge + minute })
    assertEquals(7, dao.getAllHistoryBucketsAsc().size)
  }

  @Test fun aRangeWhoseDataWasDeletedStillClears() = withDb { dao ->
    dao.watchRide(edge..edge step minute, board)
    TelemetryMaintenancePersistence(dao).deleteRanges(listOf(TelemetryTimeRange(edge, edge + minute - 1)), board, allBoards = false)
    assertEquals(MaintenanceJobOutcome.RangeCompleted, runJob(scope(dao, pullHeld = { true })))
    assertNull(dao.pendingRideSummariesRange())
    assertTrue(dao.getAllHistoryBucketsAsc().isEmpty())
  }

  @Test fun theWeatherWatermarkRewindsOnlyWhenTheRangeCommits() = withDb { dao ->
    suspend fun watermark() = parseWeatherBackfillWatermark(dao.storedMaintenanceFingerprint(RideWeatherJob.id), RideWeatherJob.version)
    suspend fun rebuild(start: Long) {
      dao.watchRide(start until start + 90 * minute step 30 * minute, board)
      runJob(scope(dao))
    }
    rebuild(edge)
    assertNull("missing stays missing", watermark())
    dao.publishMaintenanceFingerprint(RideWeatherJob.id, weatherBackfillWatermarkValue(RideWeatherJob.version, edge + 10 * hour), now)
    rebuild(edge + 20 * hour)
    assertEquals("a later range never advances it", edge + 10 * hour, watermark())

    dao.watchRide(edge + 3 * hour until edge + 3 * hour + 90 * minute step 30 * minute, board)
    var recording = false
    runJob(scope(dao, isRecording = { recording }, committed = { recording = true }))
    assertEquals("an unfinished range does not rewind", edge + 10 * hour, watermark())
    runJob(scope(dao))
    assertEquals(edge + 3 * hour, watermark())
  }
}
