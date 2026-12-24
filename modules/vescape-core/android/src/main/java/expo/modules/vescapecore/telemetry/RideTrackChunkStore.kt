package expo.modules.vescapecore.telemetry

import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import expo.modules.vescapecore.database.MinuteChunkHeader
import expo.modules.vescapecore.database.RideTrackChunkEntity
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.RideTrackPointEntity
import expo.modules.vescapecore.database.VescapeDao

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackChunkStore.swift `rideTrackChunks`
 */
internal object RideTrackChunks : MinuteChunkTable<RideTrackFix>(
  RideTrackChunkCodec.VERSION, RideTrackChunkCodec::encode, RideTrackChunkCodec::decode, RideTrackFix::fixAtMs,
) {
  override suspend fun VescapeDao.headers(fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean) =
    getRideTrackChunkHeaders(fromMs, toMs, boardId, allBoards)
  override suspend fun VescapeDao.payload(id: Long) = getRideTrackChunkPayload(id)
  override suspend fun VescapeDao.idOf(boardKey: Long?, minuteStartMs: Long) = getRideTrackChunkId(boardKey, minuteStartMs)
  override suspend fun VescapeDao.firstStartAfterMinute(minuteStartMs: Long) = firstRideTrackChunkStartAfterMinute(minuteStartMs)
  override suspend fun VescapeDao.insert(boardKey: Long?, minuteStartMs: Long, chunk: EncodedChunk) {
    insertRideTrackChunk(RideTrackChunkEntity(boardKey = boardKey, minuteStartMs = minuteStartMs,
      codecVersion = chunk.codecVersion, sampleCount = chunk.sampleCount, firstAtMs = chunk.firstAtMs,
      lastAtMs = chunk.lastAtMs, payload = chunk.payload))
  }
  override suspend fun VescapeDao.update(id: Long, chunk: EncodedChunk) =
    updateRideTrackChunk(id, chunk.codecVersion, chunk.sampleCount, chunk.firstAtMs, chunk.lastAtMs, chunk.payload)
  override suspend fun VescapeDao.delete(id: Long) = deleteRideTrackChunk(id)
}

private fun RideTrackPointEntity.toFix() =
  RideTrackFix(fixAtMs, latitudeE7, longitudeE7, accuracyCm, gpsSpeedCentiMps, bearingCentiDeg, altitudeCm)

internal fun RideTrackFix.toPoint(boardId: String?, id: Long = 0) =
  RideTrackPoint(id, boardId, fixAtMs, latitudeE7, longitudeE7, accuracyCm, gpsSpeedCentiMps, bearingCentiDeg, altitudeCm)

private val trackOrder = compareBy<RideTrackPoint>({ it.fixAtMs }, { it.id })

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackChunkStore.swift `rideTrackPage`
 */
internal suspend fun VescapeDao.rideTrackPageImpl(
  fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean, afterMs: Long, afterId: Long, limit: Int,
  onUnreadable: (MinuteChunkHeader) -> Unit = {},
): List<RideTrackPoint> {
  val points = getBufferedRideTrackPage(fromMs, toMs, boardId, allBoards, afterMs, afterId, limit) +
    RideTrackChunks.page(this, fromMs, toMs, boardId, allBoards, afterMs, afterId, limit,
      onUnreadable = { header, _ -> onUnreadable(header) }) { id, owner, fix -> fix.toPoint(owner, id) }
  return points.sortedWith(trackOrder).take(limit)
}

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackChunkStore.swift `packRideTrackMinute`
 */
internal suspend fun VescapeDao.packRideTrackMinuteImpl(boardId: String?, minuteStartMs: Long): Int {
  val boardKey = boardId?.let { resolveBoardKey(it) }
  val rows = getBufferedRideTrackMinute(boardKey, minuteStartMs, minuteStartMs + TELEMETRY_BUCKET_SIZE_MS)
  if (rows.isEmpty()) return 0
  val packed = getRideTrackChunkId(boardKey, minuteStartMs)?.let { RideTrackChunks.samples(this, it) }.orEmpty()
  val packedAtMs = packed.mapTo(HashSet()) { it.fixAtMs }
  val added = rows.filter { it.fixAtMs !in packedAtMs }
  if (added.isNotEmpty()) {
    val fixes = (packed + added.map { it.toFix() }).sortedBy { it.fixAtMs }
    val chunk = RideTrackChunks.verified(boardId, minuteStartMs, fixes)
    val onlyPulled = added.all { it.pulled }
    if (onlyPulled) setPullActive(1)
    RideTrackChunks.write(this, boardKey, minuteStartMs, chunk)
    if (onlyPulled) setPullActive(0)
  }
  deleteBufferedRideTrackPoints(rows.map { it.id })
  return rows.size
}

/**
 * @parity /modules/vescape-core/ios/telemetry/RideTrackChunkStore.swift `dropPackedRideTrackPoints`
 */
internal suspend fun VescapeDao.dropPackedRideTrackPointsImpl(boardKey: Long, minuteStartMs: Long) {
  val rows = getBufferedRideTrackMinute(boardKey, minuteStartMs, minuteStartMs + TELEMETRY_BUCKET_SIZE_MS)
  if (rows.isEmpty()) return
  val chunkId = getRideTrackChunkId(boardKey, minuteStartMs) ?: return
  val packedAtMs = try {
    RideTrackChunks.samples(this, chunkId).mapTo(HashSet()) { it.fixAtMs }
  } catch (_: ChunkFormatException) {
    return
  }
  deleteBufferedRideTrackPoints(rows.filter { it.fixAtMs in packedAtMs }.map { it.id })
}

/** @parity /modules/vescape-core/ios/telemetry/RideTrackChunkStore.swift `firstPreciseRideTrackFix` */
internal suspend fun VescapeDao.firstPreciseRideTrackFix(fromMs: Long, toMs: Long): RideTrackPoint? {
  var afterMs = Long.MIN_VALUE
  var afterId = Long.MIN_VALUE
  while (true) {
    val page = rideTrackPageImpl(fromMs, toMs, null, true, afterMs, afterId, PRECISE_FIX_PAGE)
    page.firstOrNull { it.isPrecise() }?.let { return it }
    val last = page.lastOrNull() ?: return null
    afterMs = last.fixAtMs
    afterId = last.id
  }
}

private const val PRECISE_FIX_PAGE = 500
