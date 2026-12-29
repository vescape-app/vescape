package expo.modules.vescapecore.sync

import androidx.annotation.WorkerThread
import androidx.room.PooledConnection
import androidx.sqlite.SQLiteStatement
import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.recording.MinuteChunkBlob
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.recording.mergeTelemetrySamples
import app.vescape.core.recording.unionRideTrackFixes
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.telemetry.ChunkSealMismatch
import expo.modules.vescapecore.telemetry.EncodedChunk
import expo.modules.vescapecore.telemetry.MinuteChunkTable
import expo.modules.vescapecore.telemetry.RideTrackChunks
import expo.modules.vescapecore.telemetry.TELEMETRY_BUCKET_SIZE_MS
import expo.modules.vescapecore.telemetry.TelemetryChunks
import expo.modules.vescapecore.telemetry.TelemetryMinuteKey
import expo.modules.vescapecore.telemetry.TelemetryTimeRange
import expo.modules.vescapecore.telemetry.expandTelemetryRangeToBuckets
import expo.modules.vescapecore.telemetry.materializeTelemetry
import expo.modules.vescapecore.telemetry.subtractProtectedTelemetryRanges
import expo.modules.vescapecore.telemetry.telemetryMinuteStart

/** @parity /modules/vescape-core/ios/sync/SyncChunkMerge.swift `MAX_MERGED_CHUNK_BYTES` */
internal const val MAX_MERGED_CHUNK_BYTES = 700 * 1024

/** @parity /modules/vescape-core/ios/sync/SyncChunkMerge.swift `SyncPulledChunk` */
internal class SyncPulledChunk(
  val boardId: String,
  val boardKey: Long,
  val minuteStartMs: Long,
  val codecVersion: Long,
  val sampleCount: Long,
  val firstAtMs: Long,
  val lastAtMs: Long,
  val payload: ByteArray,
  val updatedAt: Long,
)

private class LocalChunk(val id: Long, val codecVersion: Long, val updatedAt: Long, val baseUpdatedAt: Long?, val dirty: Boolean)

private class DeletedRange(val allBoards: Boolean, val boardId: String?, val range: TelemetryTimeRange)

/** @parity /modules/vescape-core/ios/sync/SyncChunkMerge.swift `SyncChunkMerge` */
internal class SyncChunkMerge(
  private val conn: PooledConnection,
  private val dao: VescapeDao,
  private val merges: Boolean,
  private val pageDeletes: List<SyncPullDelete>,
) {
  private var deletedRanges: List<DeletedRange>? = null

  @WorkerThread
  suspend fun writePulled(table: SyncTable, pulled: SyncPulledChunk): Boolean {
    val sqlTable = table.cursorName
    if (merges && table == SyncTable.TELEMETRY_CHUNKS) sealBuffered(pulled)
    val local = local(sqlTable, pulled)
    val dirty = merges && local?.dirty == true
    val clockDecides = !merges || local?.baseUpdatedAt == null
    if (!dirty && local != null && clockDecides && pulled.updatedAt < local.updatedAt) return false
    val deleted = if (merges) deletedIn(pulled) else emptyList()
    if (!dirty && deleted.isEmpty()) return store(sqlTable, pulled)
    return if (table == SyncTable.TELEMETRY_CHUNKS) {
      merge(TelemetryChunks, sqlTable, pulled, local?.takeIf { dirty }, deleted, TELEMETRY_UNION)
    } else {
      merge(RideTrackChunks, sqlTable, pulled, local?.takeIf { dirty }, deleted, RIDE_TRACK_UNION)
    }
  }

  @WorkerThread
  suspend fun rearmConflicted(delete: SyncPullDelete, startMs: Long, endMs: Long) {
    for (table in SyncSchema.MINUTE_CHUNK_TABLES) {
      val (rearm, bumpSequence) = SyncSchema.rearmConflictedChunksSql(table)
      execute(rearm) { stmt ->
        stmt.bindLong(1, startMs)
        stmt.bindLong(2, endMs)
        stmt.bindText(3, delete.scope.orEmpty())
        if (delete.boardId == null) stmt.bindNull(4) else stmt.bindText(4, delete.boardId)
      }
      execute(bumpSequence)
    }
  }

  @WorkerThread
  suspend fun remember(delete: SyncPullDelete) = execute(REMEMBER_RANGE_SQL) { stmt ->
    if (delete.boardId == null) stmt.bindNull(1) else stmt.bindText(1, delete.boardId)
    stmt.bindText(2, delete.scope.orEmpty())
    stmt.bindLong(3, delete.startMs!!)
    stmt.bindLong(4, delete.endMs!!)
    stmt.bindLong(5, delete.deletedAt)
  }

  @WorkerThread
  suspend fun <T> withTriggers(block: suspend () -> T): T {
    dao.setPullActive(0)
    return block().also { dao.setPullActive(1) }
  }

  private suspend fun sealBuffered(pulled: SyncPulledChunk) = withTriggers {
    try {
      dao.materializeTelemetry(TelemetryMinuteKey(pulled.boardId, pulled.minuteStartMs))
      // intentional-suppression: a minute that cannot be sealed stays buffered and must not stall the pull
    } catch (_: ChunkFormatException) {
      Unit
      // intentional-suppression: a minute that cannot be sealed stays buffered and must not stall the pull
    } catch (_: ChunkSealMismatch) {
      Unit
    }
  }

  private suspend fun <Sample> merge(
    samples: MinuteChunkTable<Sample>,
    sqlTable: String,
    pulled: SyncPulledChunk,
    dirty: LocalChunk?,
    deleted: List<TelemetryTimeRange>,
    union: (stored: List<Sample>, incoming: List<Sample>) -> List<Sample>,
  ): Boolean {
    val pulledSamples = readable(samples, pulled.codecVersion, pulled.minuteStartMs) { pulled.payload }
    val localSamples = if (dirty == null) emptyList() else {
      readable(samples, dirty.codecVersion, pulled.minuteStartMs) { with(samples) { dao.payload(dirty.id) } }
    }
    if (pulledSamples == null || localSamples == null) return keepNewest(sqlTable, pulled, dirty)

    val kept = union(pulledSamples, localSamples).filter { sample -> deleted.none { samples.atMs(sample) in it.startMs..it.endMs } }
    if (kept == pulledSamples) return store(sqlTable, pulled)
    if (kept.isEmpty()) return delete(sqlTable, pulled)
    val chunk = encoded(samples, pulled, kept) ?: return false
    store(sqlTable, pulled, updatedAt = maxOf(pulled.updatedAt, dirty?.updatedAt ?: 0L))
    withTriggers { samples.write(dao, pulled.boardKey, pulled.minuteStartMs, chunk) }
    return true
  }

  private suspend fun <Sample> readable(
    samples: MinuteChunkTable<Sample>,
    codecVersion: Long,
    minuteStartMs: Long,
    payload: suspend () -> ByteArray?,
  ): List<Sample>? {
    if (codecVersion != samples.codecVersion.toLong()) return null
    return try {
      payload()?.let(samples.decode)?.takeIf { decoded -> decoded.all { telemetryMinuteStart(samples.atMs(it)) == minuteStartMs } }
      // intentional-suppression: an unreadable chunk keeps newest-wins
    } catch (_: ChunkFormatException) {
      null
    }
  }

  private fun <Sample> encoded(samples: MinuteChunkTable<Sample>, pulled: SyncPulledChunk, kept: List<Sample>): EncodedChunk? {
    if (kept.size > MinuteChunkBlob.MAX_SAMPLES) return null
    return try {
      samples.verified(pulled.boardId, pulled.minuteStartMs, kept).takeIf { it.payload.size <= MAX_MERGED_CHUNK_BYTES }
      // intentional-suppression: a minute that cannot be merged keeps both versions where they are
    } catch (_: ChunkFormatException) {
      null
      // intentional-suppression: a minute that cannot be merged keeps both versions where they are
    } catch (_: ChunkSealMismatch) {
      null
    }
  }

  private suspend fun keepNewest(sqlTable: String, pulled: SyncPulledChunk, dirty: LocalChunk?): Boolean {
    if (dirty == null || pulled.updatedAt >= dirty.updatedAt) return store(sqlTable, pulled)
    execute("UPDATE $sqlTable SET base_updated_at = ? WHERE id = ?") { stmt ->
      stmt.bindLong(1, pulled.updatedAt)
      stmt.bindLong(2, dirty.id)
    }
    withTriggers { execute("UPDATE $sqlTable SET payload = payload WHERE id = ?") { it.bindLong(1, dirty.id) } }
    return false
  }

  private suspend fun store(sqlTable: String, pulled: SyncPulledChunk, updatedAt: Long = pulled.updatedAt): Boolean {
    execute(
      "INSERT INTO $sqlTable (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload, " +
        "updated_at, base_updated_at, sync_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0) " +
        "ON CONFLICT(board_key, minute_start_ms) DO UPDATE SET codec_version = excluded.codec_version, " +
        "sample_count = excluded.sample_count, first_at_ms = excluded.first_at_ms, last_at_ms = excluded.last_at_ms, " +
        "payload = excluded.payload, updated_at = excluded.updated_at, base_updated_at = excluded.base_updated_at, sync_seq = 0",
    ) { stmt ->
      stmt.bindLong(1, pulled.boardKey)
      stmt.bindLong(2, pulled.minuteStartMs)
      stmt.bindLong(3, pulled.codecVersion)
      stmt.bindLong(4, pulled.sampleCount)
      stmt.bindLong(5, pulled.firstAtMs)
      stmt.bindLong(6, pulled.lastAtMs)
      stmt.bindBlob(7, pulled.payload)
      stmt.bindLong(8, updatedAt)
      stmt.bindLong(9, pulled.updatedAt)
    }
    return true
  }

  private suspend fun delete(sqlTable: String, pulled: SyncPulledChunk): Boolean {
    execute("DELETE FROM $sqlTable WHERE board_key = ? AND minute_start_ms = ?") { stmt ->
      stmt.bindLong(1, pulled.boardKey)
      stmt.bindLong(2, pulled.minuteStartMs)
    }
    return true
  }

  private suspend fun local(sqlTable: String, pulled: SyncPulledChunk): LocalChunk? =
    conn.usePrepared(
      "SELECT id, codec_version, updated_at, base_updated_at, ${SyncSchema.dirtyChunkSql(sqlTable)} FROM $sqlTable " +
        "WHERE board_key = ? AND minute_start_ms = ?",
    ) { stmt ->
      stmt.bindLong(1, pulled.boardKey)
      stmt.bindLong(2, pulled.minuteStartMs)
      if (!stmt.step()) return@usePrepared null
      val baseUpdatedAt = if (stmt.isNull(3)) null else stmt.getLong(3)
      LocalChunk(stmt.getLong(0), stmt.getLong(1), stmt.getLong(2), baseUpdatedAt, stmt.getLong(4) != 0L)
    }

  private suspend fun deletedIn(pulled: SyncPulledChunk): List<TelemetryTimeRange> {
    val ranges = deletedRanges ?: loadDeletedRanges().also { deletedRanges = it }
    return ranges.filter {
      (it.allBoards || it.boardId == pulled.boardId) &&
        it.range.startMs < pulled.minuteStartMs + TELEMETRY_BUCKET_SIZE_MS && it.range.endMs >= pulled.minuteStartMs
    }.map { it.range }
  }

  private suspend fun loadDeletedRanges(): List<DeletedRange> {
    val stored = conn.usePrepared(
      "SELECT scope, board_id, start_ms, MIN(end_ms, deleted_at) FROM sync_actions " +
        "WHERE target = 'telemetryRange' AND start_ms <= MIN(end_ms, deleted_at)",
    ) { stmt ->
      buildList {
        while (stmt.step()) {
          val boardId = if (stmt.isNull(1)) null else stmt.getText(1)
          add(DeletedRange(stmt.getText(0) == "all", boardId, TelemetryTimeRange(stmt.getLong(2), stmt.getLong(3))))
        }
      }
    }
    val paged = pageDeletes.mapNotNull { delete -> delete.boundedRange()?.let { DeletedRange(delete.scope == "all", delete.boardId, it) } }
    val known = stored + paged
    if (known.isEmpty()) return known
    val favorites = favoriteRanges()
    return known.flatMap { deleted ->
      subtractProtectedTelemetryRanges(deleted.range, favorites).map { DeletedRange(deleted.allBoards, deleted.boardId, it) }
    }
  }

  @WorkerThread
  suspend fun favoriteRanges(): List<TelemetryTimeRange> =
    conn.usePrepared("SELECT start_ms, end_ms FROM favorites") { stmt ->
      buildList {
        while (stmt.step()) add(expandTelemetryRangeToBuckets(TelemetryTimeRange(stmt.getLong(0), stmt.getLong(1))))
      }
    }

  private suspend fun execute(sql: String, bind: (SQLiteStatement) -> Unit = {}) {
    conn.usePrepared(sql) { stmt ->
      bind(stmt)
      stmt.step()
    }
  }

  private companion object {
    val TELEMETRY_UNION: (List<TelemetrySample>, List<TelemetrySample>) -> List<TelemetrySample> = ::mergeTelemetrySamples
    val RIDE_TRACK_UNION: (List<RideTrackFix>, List<RideTrackFix>) -> List<RideTrackFix> = ::unionRideTrackFixes

    const val REMEMBER_RANGE_SQL =
      "INSERT INTO sync_actions (id, target, board_id, scope, start_ms, end_ms, deleted_at) " +
        "SELECT MIN(0, COALESCE((SELECT MIN(id) FROM sync_actions), 0)) - 1, 'telemetryRange', ?, ?, ?, ?, ?"
  }
}

/** @parity /modules/vescape-core/ios/sync/SyncChunkMerge.swift `boundedRange` */
internal fun SyncPullDelete.boundedRange(): TelemetryTimeRange? {
  val fromMs = startMs ?: return null
  val toMs = minOf(endMs ?: return null, deletedAt)
  return if (fromMs <= toMs) TelemetryTimeRange(fromMs, toMs) else null
}
