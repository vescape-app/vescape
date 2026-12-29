package expo.modules.vescapecore.telemetry

import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.recording.MinuteChunkBlob
import expo.modules.vescapecore.database.MinuteChunkHeader
import expo.modules.vescapecore.database.VescapeDao

data class TelemetryMinuteKey(val boardId: String?, val minuteStartMs: Long)

internal class ChunkSealMismatch(boardId: String?, minuteStartMs: Long) :
  Exception("Chunk verification failed for ${boardId ?: "unowned"} at $minuteStartMs")

internal fun telemetryMinuteStart(atMs: Long) = Math.floorDiv(atMs, TELEMETRY_BUCKET_SIZE_MS) * TELEMETRY_BUCKET_SIZE_MS

/**
 * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `chunkSampleOrdinal`
 */
internal fun chunkSampleOrdinal(chunkId: Long, index: Int): Long =
  -(chunkId * MinuteChunkBlob.MAX_SAMPLES + (MinuteChunkBlob.MAX_SAMPLES - 1 - index))

/**
 * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `MinuteChunkTable`
 */
internal abstract class MinuteChunkTable<Sample>(
  val codecVersion: Int,
  val encode: (List<Sample>) -> ByteArray,
  val decode: (ByteArray) -> List<Sample>,
  val atMs: (Sample) -> Long,
) {
  abstract suspend fun VescapeDao.headers(fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean): List<MinuteChunkHeader>
  abstract suspend fun VescapeDao.payload(id: Long): ByteArray?
  abstract suspend fun VescapeDao.idOf(boardKey: Long?, minuteStartMs: Long): Long?
  abstract suspend fun VescapeDao.firstStartAfterMinute(minuteStartMs: Long): Long?
  abstract suspend fun VescapeDao.insert(boardKey: Long?, minuteStartMs: Long, chunk: EncodedChunk)
  abstract suspend fun VescapeDao.update(id: Long, chunk: EncodedChunk)
  abstract suspend fun VescapeDao.delete(id: Long)

  suspend fun samples(dao: VescapeDao, id: Long): List<Sample> = dao.payload(id)?.let(decode).orEmpty()

  /** @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `stored` */
  suspend fun stored(dao: VescapeDao, boardKey: Long?, minuteStartMs: Long): List<Sample> =
    dao.idOf(boardKey, minuteStartMs)?.let { samples(dao, it) }.orEmpty()

  /** @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `readableSamples` */
  private suspend fun readableSamples(dao: VescapeDao, id: Long): List<Sample>? =
    try { samples(dao, id) } catch (_: ChunkFormatException) { null }

  fun encoded(samples: List<Sample>) =
    EncodedChunk(codecVersion, samples.size, atMs(samples.first()), atMs(samples.last()), encode(samples))

  /**
   * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `verified`
   */
  fun verified(boardId: String?, minuteStartMs: Long, samples: List<Sample>): EncodedChunk {
    val chunk = encoded(samples)
    if (decode(chunk.payload) != samples) throw ChunkSealMismatch(boardId, minuteStartMs)
    return chunk
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `write`
   */
  suspend fun write(dao: VescapeDao, boardKey: Long?, minuteStartMs: Long, chunk: EncodedChunk) {
    val existing = dao.idOf(boardKey, minuteStartMs)
    if (existing == null) dao.insert(boardKey, minuteStartMs, chunk) else dao.update(existing, chunk)
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `page`
   */
  suspend fun <Row> page(
    dao: VescapeDao, fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean, afterMs: Long, afterId: Long,
    limit: Int, onUnreadable: (MinuteChunkHeader, ChunkFormatException) -> Unit, row: (id: Long, boardId: String?, sample: Sample) -> Row,
  ): List<Row> {
    val rows = ArrayList<Row>()
    var lastMinute: Long? = null
    for (header in dao.headers(maxOf(fromMs, afterMs), toMs, boardId, allBoards)) {
      if (rows.size >= limit && header.minuteStartMs != lastMinute) break
      lastMinute = header.minuteStartMs
      val samples = try {
        samples(dao, header.id)
      } catch (failure: ChunkFormatException) {
        onUnreadable(header, failure)
        continue
      }
      samples.forEachIndexed { index, sample ->
        val t = atMs(sample)
        val id = chunkSampleOrdinal(header.id, index)
        if (t < fromMs || t > toMs || t < afterMs || (t == afterMs && id <= afterId)) return@forEachIndexed
        rows += row(id, header.boardId, sample)
      }
    }
    return rows
  }

  /** @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `firstAtOrAfter` */
  suspend fun firstAtOrAfter(dao: VescapeDao, fromMs: Long): Long? {
    val minute = telemetryMinuteStart(fromMs)
    val straddling = dao.headers(fromMs, minute + TELEMETRY_BUCKET_SIZE_MS - 1, null, true)
      .mapNotNull { header ->
        if (header.firstAtMs >= fromMs) header.firstAtMs
        else readableSamples(dao, header.id).let { samples -> if (samples == null) header.lastAtMs else samples.map(atMs).firstOrNull { it >= fromMs } }
      }
    return (straddling + listOfNotNull(dao.firstStartAfterMinute(minute))).minOrNull()
  }

  /** @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `contains` */
  suspend fun contains(dao: VescapeDao, atMs: Long, boardId: String?): Boolean =
    dao.headers(atMs, atMs, boardId, false).any { header -> readableSamples(dao, header.id).orEmpty().any { atMs(it) == atMs } }

  /**
   * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `trim`
   */
  suspend fun trim(dao: VescapeDao, fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean): Int {
    var removed = 0
    for (header in dao.headers(fromMs, toMs, boardId, allBoards)) {
      if (header.firstAtMs >= fromMs && header.lastAtMs <= toMs) {
        dao.delete(header.id)
        removed += header.sampleCount
        continue
      }
      val samples = readableSamples(dao, header.id) ?: continue
      val kept = samples.filter { atMs(it) < fromMs || atMs(it) > toMs }
      removed += samples.size - kept.size
      when {
        kept.isEmpty() -> dao.delete(header.id)
        kept.size != samples.size -> dao.update(header.id, encoded(kept))
      }
    }
    return removed
  }
}

internal class EncodedChunk(
  val codecVersion: Int,
  val sampleCount: Int,
  val firstAtMs: Long,
  val lastAtMs: Long,
  val payload: ByteArray,
)

/**
 * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `MinuteDrain`
 */
class MinuteDrain internal constructor(
  internal val operation: String,
  internal val hasClosed: suspend (dao: VescapeDao, beforeMs: Long) -> Boolean,
  internal val closed: suspend (dao: VescapeDao, beforeMs: Long) -> List<TelemetryMinuteKey>,
  internal val seal: suspend (dao: VescapeDao, key: TelemetryMinuteKey) -> Int,
)

/** @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `minuteDrains` */
internal val MINUTE_DRAINS = listOf(
  MinuteDrain(
    "telemetry_seal", VescapeDao::hasClosedTelemetryMinute, VescapeDao::closedTelemetryMinutes,
    { dao, key -> dao.sealTelemetryMinuteImpl(key.boardId, key.minuteStartMs) },
  ),
  MinuteDrain(
    "ride_track_pack", VescapeDao::hasClosedRideTrackMinute, VescapeDao::closedRideTrackMinutes,
    { dao, key -> dao.packRideTrackMinuteImpl(key.boardId, key.minuteStartMs) },
  ),
)

/** @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `ChunkSealFailure` */
internal data class ChunkSealFailure(val operation: String, val key: TelemetryMinuteKey, val error: Exception)

class MinuteDrainBatch internal constructor(internal val sealedMinutes: Int, internal val failures: List<ChunkSealFailure>)

/**
 * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `drainMinutes`
 */
internal suspend fun VescapeDao.drainMinutesImpl(
  drain: MinuteDrain, keys: List<TelemetryMinuteKey>, nowMs: Long, gapMs: Long,
): MinuteDrainBatch? {
  if (activeRideStartMs(nowMs, gapMs) != null) return null
  var sealedMinutes = 0
  val failures = mutableListOf<ChunkSealFailure>()
  for (key in keys) {
    try {
      if (drain.seal(this, key) > 0) sealedMinutes++
    } catch (failure: ChunkSealMismatch) {
      failures += ChunkSealFailure(drain.operation, key, failure)
    } catch (failure: ChunkFormatException) {
      failures += ChunkSealFailure(drain.operation, key, failure)
    }
  }
  return MinuteDrainBatch(sealedMinutes, failures)
}

internal const val TELEMETRY_SEAL_GRACE_MS = 10_000L

/**
 * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `telemetryDrainCutoffMs`
 */
internal fun telemetryDrainCutoffMs(nowMs: Long) = telemetryMinuteStart(nowMs - TELEMETRY_SEAL_GRACE_MS)

/** @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `TELEMETRY_DRAIN_BATCH_MINUTES` */
internal const val TELEMETRY_DRAIN_BATCH_MINUTES = 30

internal data class TelemetryDrainResult(val minutes: Int, val sealedMinutes: Int, val failures: Int, val yielded: Boolean)

/**
 * @parity /modules/vescape-core/ios/telemetry/MinuteChunkStore.swift `drainTelemetryBuffer`
 */
internal suspend fun drainTelemetryBuffer(
  scope: MaintenanceJobScope,
  gapMs: Long,
  batch: Int = TELEMETRY_DRAIN_BATCH_MINUTES,
  onFailure: (ChunkSealFailure) -> Unit,
): TelemetryDrainResult {
  val work = scope.chunk { dao ->
    val cutoffMs = telemetryDrainCutoffMs(scope.nowMs())
    MINUTE_DRAINS.flatMap { drain -> drain.closed(dao, cutoffMs).chunked(batch).map { drain to it } }
  }
  val total = work.sumOf { (_, keys) -> keys.size }
  var sealedMinutes = 0
  var failures = 0
  var done = 0
  for ((drain, keys) in work) {
    val result = scope.chunk { it.drainMinutes(drain, keys, scope.nowMs(), gapMs) }
      ?: return TelemetryDrainResult(total, sealedMinutes, failures, yielded = true)
    sealedMinutes += result.sealedMinutes
    failures += result.failures.size
    result.failures.forEach(onFailure)
    done += keys.size
    scope.progress(done, total)
    scope.committed()
  }
  return TelemetryDrainResult(total, sealedMinutes, failures, yielded = false)
}
