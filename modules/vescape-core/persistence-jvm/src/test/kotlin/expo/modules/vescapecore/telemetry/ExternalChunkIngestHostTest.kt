package expo.modules.vescapecore.telemetry

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useReaderConnection
import androidx.room.useWriterConnection
import androidx.sqlite.SQLiteException
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import app.vescape.core.recording.MinuteChunkBlob
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TELEMETRY_CHUNK_VALUE_COLUMNS
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TELEMETRY_MASK_SPEED
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.TelemetryFrameEntity
import expo.modules.vescapecore.database.TelemetryMarkerEntity
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.database.VescapeRoomDatabase
import expo.modules.vescapecore.sync.MAX_MERGED_CHUNK_BYTES
import java.nio.file.Files
import java.util.UUID
import kotlin.random.Random
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

private const val MINUTE = 60_000L

internal fun watchSample(atMs: Long, speed: Long = 7_000) = TelemetrySample(atMs, 0, 9, TELEMETRY_FLAG_KEYFRAME,
  listOf<Long?>(speed, 70_000, 2_000, 1_000, 200) + List(TELEMETRY_CHUNK_VALUE_COLUMNS - 5) { 3L })

internal fun watchFix(atMs: Long, latitudeE7: Int = 530_000_000) = RideTrackFix(atMs, latitudeE7, 210_000_000, 500, 600, null, null)

internal fun telemetryChunk(boardId: String?, vararg samples: TelemetrySample) =
  ExternalChunk(boardId, telemetryMinuteStart(samples.first().capturedAtMs), TelemetryChunkCodec.VERSION, TelemetryChunkCodec.encode(samples.toList()))

internal fun trackChunk(boardId: String?, vararg fixes: RideTrackFix) =
  ExternalChunk(boardId, telemetryMinuteStart(fixes.first().fixAtMs), RideTrackChunkCodec.VERSION, RideTrackChunkCodec.encode(fixes.toList()))

internal fun externalBatch(
  telemetry: List<ExternalChunk> = emptyList(), rideTrack: List<ExternalChunk> = emptyList(), markers: List<ExternalMarker> = emptyList(),
) = ExternalChunkBatch(UUID.randomUUID().toString(), telemetry, rideTrack, markers)

/** @parity /modules/vescape-core/persistence-macos/ExternalChunkContract.swift `runExternalChunkIngestContract` */
class ExternalChunkIngestHostTest {
  private val t0 = 100 * MINUTE
  private val now = 10_000 * MINUTE
  private val board = "board-a"
  private val fence = DatabaseReplacementFence()

  private fun withDb(block: suspend (VescapeRoomDatabase, VescapeDao) -> Unit): Unit = runBlocking {
    val db = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    try { block(db, db.vescapeDao()) } finally { db.close() }
  }

  private suspend fun VescapeDao.ingest(
    telemetry: List<ExternalChunk> = emptyList(), rideTrack: List<ExternalChunk> = emptyList(), markers: List<ExternalMarker> = emptyList(),
    epoch: String? = null, isRecording: () -> Boolean = { false },
  ) = ingestExternalChunks({ this }, fence, epoch ?: externalIngestEpoch(), externalBatch(telemetry, rideTrack, markers), now, isRecording)

  private fun keyframe(at: Long, speed: Int, owner: String? = board) = TelemetryFrameEntity(
    capturedAtMs = at, elapsedRealtimeMs = at, boardId = owner, canId = 4, flags = TELEMETRY_FLAG_KEYFRAME,
    changedMask1 = (1 shl TELEMETRY_CHUNK_VALUE_COLUMNS) - 1, changedMask2 = 0, speedCentiKmh = speed, batteryVoltageMv = 80_000,
    motorCurrentMa = 1_000, batteryCurrentMa = 500, dutyPermille = 100, pitchCentiDeg = 1, rollCentiDeg = 1, balancePitchCentiDeg = 1,
    balanceCurrentMa = 0, erpm = 1_200, state = 2, switchState = 1, adc1Milli = 10, adc2Milli = 20, odometerCm = 5_000,
    tempMosfetDeciC = 300, tempMotorDeciC = 250,
  )

  private fun delta(at: Long, speed: Int, owner: String? = board) = TelemetryFrameEntity(
    capturedAtMs = at, elapsedRealtimeMs = at, boardId = owner, canId = null, flags = 0, changedMask1 = TELEMETRY_MASK_SPEED,
    changedMask2 = 0, speedCentiKmh = speed, batteryVoltageMv = null, motorCurrentMa = null, batteryCurrentMa = null,
    dutyPermille = null, pitchCentiDeg = null, rollCentiDeg = null, balancePitchCentiDeg = null, balanceCurrentMa = null, erpm = null,
    state = null, switchState = null, adc1Milli = null, adc2Milli = null, odometerCm = null, tempMosfetDeciC = null, tempMotorDeciC = null,
  )

  private suspend fun VescapeDao.telemetry(owner: String?, minute: Long): List<TelemetrySample> =
    getTelemetryChunkId(owner?.let { getBoardKey(it) }, minute)?.let { TelemetryChunks.samples(this, it) }.orEmpty()

  private suspend fun VescapeDao.track(owner: String?, minute: Long): List<RideTrackFix> =
    getRideTrackChunkId(owner?.let { getBoardKey(it) }, minute)?.let { RideTrackChunks.samples(this, it) }.orEmpty()

  private suspend fun VescapeRoomDatabase.chunkSyncStates(): List<List<Long>> = useReaderConnection { connection ->
    connection.usePrepared("SELECT minute_start_ms, sync_seq, updated_at FROM telemetry_chunks UNION ALL " +
      "SELECT minute_start_ms, sync_seq, updated_at FROM ride_track_chunks") { rows ->
      buildList { while (rows.step()) add(List(3) { rows.getLong(it) }) }
    }
  }

  @Test fun handoffMinuteMaterializesThePhoneDeltaChainThroughTheNextKeyframe() = withDb { db, dao ->
    dao.upsertBoard(BoardEntity(board, "Board", null, 1))
    val phone = listOf(keyframe(t0 - 30_000, 100), delta(t0 + 1_000, 200), delta(t0 + 59_000, 300),
      delta(t0 + MINUTE + 1_000, 400), delta(t0 + 2 * MINUTE + 1_000, 500), keyframe(t0 + 2 * MINUTE + 5_000, 600),
      delta(t0 + 3 * MINUTE, 700))
    dao.insertFrames(phone + listOf(keyframe(t0, 1, owner = null), delta(t0 + MINUTE, 2, owner = null)))
    assertEquals(ExternalChunkIngestResult.Committed(true), dao.ingest(listOf(telemetryChunk(board, watchSample(t0 + 30_000)))))

    val buffered = dao.getBufferFramesPage(0, now, board, false, Long.MIN_VALUE, Long.MIN_VALUE, 100).map { it.capturedAtMs }
    assertEquals("only the frames before the handoff and from the next self-contained minute stay buffered",
      listOf(t0 - 30_000, t0 + 3 * MINUTE), buffered)
    assertEquals("another owner's buffer is untouched", 2,
      dao.getBufferFramesPage(0, now, null, false, Long.MIN_VALUE, Long.MIN_VALUE, 100).size)
    dao.sealTelemetryMinute(board, t0 + 3 * MINUTE)
    val all = (0L..3L).flatMap { dao.telemetry(board, t0 + it * MINUTE) }
    assertEquals(listOf(200L, 7_000L, 300L, 400L, 500L, 600L, 700L), all.map { it.values[0] })
    assertEquals("phone samples keep the phone's voltage", listOf(80_000L, 70_000L, 80_000L, 80_000L, 80_000L, 80_000L, 80_000L), all.map { it.values[1] })
  }

  @Test fun aMinuteWithoutPhoneFramesStillBreaksNoChainThatCrossesIt() = withDb { db, dao ->
    dao.upsertBoard(BoardEntity(board, "Board", null, 1))
    dao.insertFrames(listOf(keyframe(t0 - 1_000, 100), delta(t0 + MINUTE, 200)))
    dao.ingest(listOf(telemetryChunk(board, watchSample(t0 + 30_000))))
    dao.sealTelemetryMinute(board, t0 + MINUTE)
    assertEquals(listOf(200L, 80_000L), dao.telemetry(board, t0 + MINUTE).single().values.take(2))
  }

  @Test fun phoneSamplesAndFixesWinAndRepeatedIngestWritesNothing() = withDb { db, dao ->
    dao.upsertBoard(BoardEntity(board, "Board", null, 1))
    dao.insertFrames(listOf(keyframe(t0 + 1_000, 100)))
    dao.insertRideTrackPoints(listOf(RideTrackPoint(boardId = board, fixAtMs = t0 + 10_000, latitudeE7 = 520_000_000,
      longitudeE7 = 210_000_000, accuracyCm = 500, gpsSpeedCentiMps = 500, bearingCentiDeg = null, altitudeCm = null)))
    val telemetry = listOf(telemetryChunk(board, watchSample(t0 + 40_000), watchSample(t0 + 1_000), watchSample(t0 + 20_000)),
      telemetryChunk(board, watchSample(t0 + 50_000), watchSample(t0 + 20_000, 1)))
    val track = listOf(trackChunk(board, watchFix(t0 + 30_000), watchFix(t0 + 5_000), watchFix(t0 + 15_000), watchFix(t0 + 15_001)),
      trackChunk(board, watchFix(t0 + 4_999), watchFix(t0 + 30_000)))
    val markers = listOf(ExternalMarker(t0 + 50_000, 7, "recording_stop", board, null, null),
      ExternalMarker(t0 + 50_000, 9, "recording_stop", board, null, null), ExternalMarker(t0, 7, "gap", null, "m", 5))
    dao.insertMarkers(listOf(TelemetryMarkerEntity(occurredAtMs = t0, elapsedRealtimeMs = 1, type = "gap", boardId = null, message = "m", gapMs = 5)))

    assertEquals(ExternalChunkIngestResult.Committed(true), dao.ingest(telemetry, track, markers))
    val samples = dao.telemetry(board, t0)
    assertEquals(listOf(1_000L, 20_000L, 40_000L, 50_000L), samples.map { it.capturedAtMs - t0 })
    assertEquals(listOf(100L, 7_000L, 7_000L, 7_000L), samples.map { it.values[0] })
    val fixes = dao.track(board, t0)
    assertEquals(listOf(4_999L, 10_000L, 15_001L, 30_000L), fixes.map { it.fixAtMs - t0 })
    assertEquals(520_000_000, fixes[1].latitudeE7)
    assertEquals(0, dao.getBufferedRideTrackPage(0, now, null, true, Long.MIN_VALUE, Long.MIN_VALUE, 10).size)

    val chunks = db.chunkSyncStates()
    assertEquals(2, chunks.size)
    assertTrue("chunks upload", chunks.all { it[1] > 0 })
    val stored = dao.getMarkers(0, now, null)
    assertEquals(2, stored.size)
    assertTrue(stored.none { it.pulled })
    val range = dao.pendingRideSummariesRange()
    assertEquals(t0 to t0 + MINUTE, range!!.fromMs to range.toMs)

    repeat(2) { assertEquals(ExternalChunkIngestResult.Committed(false), dao.ingest(telemetry.reversed(), track.reversed(), markers)) }
    assertEquals(chunks, db.chunkSyncStates())
    assertEquals(samples, dao.telemetry(board, t0))
    assertEquals(fixes, dao.track(board, t0))
    assertEquals(stored, dao.getMarkers(0, now, null))
    assertEquals("a no-op retry leaves the pending range alone", range, dao.pendingRideSummariesRange())
  }

  @Test fun invalidBatchesRollBackCompletely() = withDb { db, dao ->
    dao.upsertBoard(BoardEntity(board, "Board", null, 1))
    dao.insertFrames(listOf(keyframe(t0, 100)))
    val good = telemetryChunk("ghost", watchSample(t0 + 1_000))
    val payload = TelemetryChunkCodec.encode(listOf(watchSample(t0 + 1_000)))
    val invalid = mapOf(
      "codec" to ExternalChunk(board, t0, 2, payload),
      "payload" to ExternalChunk(board, t0, 1, byteArrayOf(0x7F)),
      "outside minute" to ExternalChunk(board, t0 + MINUTE, 1, payload),
      "unaligned" to ExternalChunk(board, t0 + 1, 1, payload),
      "negative" to ExternalChunk(board, -MINUTE, 1, TelemetryChunkCodec.encode(listOf(watchSample(-1)))),
      "blank board" to ExternalChunk(" ", t0, 1, payload),
      "oversized" to ExternalChunk(board, t0, 1, ByteArray(MAX_MERGED_CHUNK_BYTES + 1)),
      "long board" to ExternalChunk("b".repeat(129), t0, 1, payload),
    )
    for ((name, chunk) in invalid) {
      assertTrue(name, dao.ingest(listOf(good, chunk)) is ExternalChunkIngestResult.Rejected)
    }
    val marker = ExternalMarker(t0, 0, "gap", null, null, null)
    val unsyncable = listOf(
      marker.copy(occurredAtMs = -1), marker.copy(elapsedRealtimeMs = -1), marker.copy(gapMs = -5),
      marker.copy(type = "t".repeat(129)), marker.copy(boardId = "b".repeat(129)),
      marker.copy(message = "m".repeat(MAX_MARKER_MESSAGE_LENGTH + 1)),
    )
    for (invalidMarker in unsyncable) {
      assertTrue("$invalidMarker", dao.ingest(listOf(good), markers = listOf(invalidMarker)) is ExternalChunkIngestResult.Rejected)
    }

    dao.sealTelemetryMinute(board, t0)
    val local = dao.getTelemetryChunkHeaders(t0, t0, board, false).single()
    dao.updateTelemetryChunk(local.id, 1, 1, t0, t0, byteArrayOf(0x7F))
    dao.insertFrames(listOf(keyframe(t0 + MINUTE, 100)))
    val unreadable = dao.ingest(listOf(good, telemetryChunk(board, watchSample(t0 + 2_000))))
    assertTrue("the sender keeps good data for an unreadable local minute", unreadable is ExternalChunkIngestResult.Blocked)
    val bad = dao.ingest(listOf(telemetryChunk(board, watchSample(t0 + 2_000)), invalid.getValue("payload")))
    assertTrue("a bad incoming chunk is still the sender's fault", bad is ExternalChunkIngestResult.Rejected)
    assertArrayEquals(byteArrayOf(0x7F), dao.getTelemetryChunkPayload(local.id))
    assertNull("no placeholder survives a rejected batch", dao.getBoardKey("ghost"))
    assertNull(dao.pendingRideSummariesRange())
    assertEquals(1, dao.getTelemetryChunkHeaders(0, now, null, true).size)
  }

  @Test fun aMergedMinuteOverTheByteLimitIsBlockedWithoutTouchingTheStoredChunk() = withDb { db, dao ->
    fun noisy(offsetMs: Long): Array<TelemetrySample> {
      val random = Random(offsetMs)
      return Array(6_000) { watchSample(t0 + offsetMs + it * 2L).copy(values = List(TELEMETRY_CHUNK_VALUE_COLUMNS) { random.nextInt().toLong() }) }
    }
    assertEquals(ExternalChunkIngestResult.Committed(true), dao.ingest(listOf(telemetryChunk(null, *noisy(0)))))
    val stored = db.chunkSyncStates()
    assertTrue(dao.ingest(listOf(telemetryChunk(null, *noisy(1)))) is ExternalChunkIngestResult.Blocked)
    assertEquals(stored, db.chunkSyncStates())
    assertEquals(noisy(0).toList(), dao.telemetry(null, t0))
  }

  @Test fun aMergedMinuteOverTheSampleLimitIsBlockedWithoutTouchingTheStoredChunk() = withDb { db, dao ->
    val limit = MinuteChunkBlob.MAX_SAMPLES
    val stored = List(limit - 1) { watchSample(t0 + 1) }
    dao.insertTelemetryChunkSamples(null, t0, stored)
    val result = dao.ingest(listOf(telemetryChunk(null, watchSample(t0 + 2), watchSample(t0 + 3))))
    assertTrue(result is ExternalChunkIngestResult.Blocked)
    assertEquals(limit - 1, dao.getTelemetryChunkHeaders(t0, t0 + MINUTE - 1, null, false).single().sampleCount)
    assertNull(dao.pendingRideSummariesRange())
  }

  private suspend fun VescapeDao.insertTelemetryChunkSamples(boardKey: Long?, minute: Long, samples: List<TelemetrySample>) =
    TelemetryChunks.write(this, boardKey, minute, TelemetryChunks.encoded(samples))

  @Test fun emptyChunksAndUnownedMinutesAreAccepted() = withDb { db, dao ->
    val empty = ExternalChunk("ghost", t0, 1, TelemetryChunkCodec.encode(emptyList()))
    assertEquals(ExternalChunkIngestResult.Committed(false), dao.ingest(listOf(empty)))
    assertNull(dao.getBoardKey("ghost"))
    repeat(2) { dao.ingest(listOf(telemetryChunk(null, watchSample(t0))), listOf(trackChunk(null, watchFix(t0)))) }
    assertEquals(1, dao.getTelemetryChunkHeaders(0, now, null, false).size)
    assertEquals(1, dao.getRideTrackChunkHeaders(0, now, null, false).size)
  }

  @Test fun recordingDefersAndAStaleTicketAborts() = withDb { db, dao ->
    val chunk = listOf(telemetryChunk(board, watchSample(t0)))
    assertEquals(ExternalChunkIngestResult.Deferred, dao.ingest(chunk, isRecording = { true }))
    var checks = 0
    assertEquals("a recording that starts before the write wins", ExternalChunkIngestResult.Deferred, dao.ingest(chunk, isRecording = { checks++ > 0 }))
    val arrival = dao.externalIngestEpoch()
    dao.rotateExternalIngestEpoch()
    assertEquals(ExternalChunkIngestResult.Fenced, dao.ingest(chunk, epoch = arrival))
    assertEquals(0L, dao.countFrames())
    assertNull(dao.getBoardKey(board))
    assertNull(dao.pendingRideSummariesRange())
  }

  @Test fun unknownBoardsGetASilentPlaceholderAndKnownBoardsStayAsTheyWere() = withDb { db, dao ->
    dao.upsertBoard(BoardEntity(board, "Board", null, 1))
    dao.upsertBoard(BoardEntity("deleted", "Gone", null, 1, deletedAt = 5))
    val known = listOf(board, "deleted").map { dao.getBoard(it)!!.let { row -> Triple(row, row.syncSeq, row.updatedAt) } }
    dao.ingest(listOf(board, "deleted", "ghost").map { telemetryChunk(it, watchSample(t0)) },
      listOf(trackChunk("track-ghost", watchFix(t0))))
    assertEquals(known, listOf(board, "deleted").map { dao.getBoard(it)!!.let { row -> Triple(row, row.syncSeq, row.updatedAt) } })
    for (id in listOf("ghost", "track-ghost")) {
      val ghost = dao.getBoard(id)!!
      assertNotNull(ghost.deletedAt)
      assertEquals("$id is not uploaded", 0L to 0L, ghost.syncSeq to ghost.updatedAt)
    }
    assertTrue("triggers are active again for the chunks", db.chunkSyncStates().all { it[1] > 0 })
    dao.upsertBoard(BoardEntity("next", "Next", null, 1))
    assertTrue(dao.getBoard("next")!!.syncSeq > 0)
  }

  @Test fun aFailureAtTheLastStepRollsBackTheMergeAndTheRange() = withDb { db, dao ->
    dao.insertFrames(listOf(keyframe(t0, 100, owner = null)))
    db.useWriterConnection {
      it.execSQL("CREATE TRIGGER full_disk BEFORE INSERT ON telemetry_markers BEGIN SELECT RAISE(ABORT, 'full disk'); END")
    }
    try {
      dao.ingest(listOf(telemetryChunk(null, watchSample(t0 + 1_000))), markers = listOf(ExternalMarker(t0, 0, "gap", null, null, null)))
      fail("a storage failure never reads as a commit")
    } catch (failure: SQLiteException) {
      assertTrue(failure.message!!.contains("full disk"))
    }
    assertEquals(1, dao.getBufferFramesPage(0, now, null, true, Long.MIN_VALUE, Long.MIN_VALUE, 10).size)
    assertTrue(dao.getTelemetryChunkHeaders(0, now, null, true).isEmpty())
    assertNull(dao.pendingRideSummariesRange())
  }

  @Test fun rangesUnionSurviveReopenAndDisappearWithClearAll(): Unit = runBlocking {
    val path = Files.createTempDirectory("external-chunks").resolve("test.db").toFile()
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.path).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    var db = open()
    try {
      db.vescapeDao().ingest(listOf(telemetryChunk(null, watchSample(t0 + 5 * MINUTE))))
      val first = db.vescapeDao().pendingRideSummariesRange()!!
      db.vescapeDao().ingest(rideTrack = listOf(trackChunk(null, watchFix(t0))))
      db.close()
      db = open()
      val dao = db.vescapeDao()
      val range = dao.pendingRideSummariesRange()!!
      assertEquals(t0 to t0 + 6 * MINUTE, range.fromMs to range.toMs)
      assertNotEquals(first.token, range.token)
      dao.clearExcept(emptyList(), now)
      assertNull(dao.pendingRideSummariesRange())
    } finally {
      db.close()
      path.parentFile.deleteRecursively()
    }
  }
}
