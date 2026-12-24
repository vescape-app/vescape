package expo.modules.vescapecore.telemetry

import app.vescape.core.recording.TELEMETRY_CHUNK_VALUE_COLUMNS
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.recording.reconstructTelemetryValues
import app.vescape.core.recording.telemetryColumnValues
import expo.modules.vescapecore.database.TelemetryChunkEntity
import expo.modules.vescapecore.database.TelemetryFrameEntity
import expo.modules.vescapecore.database.VescapeDao

private const val ALL_VALUE_BITS = (1 shl TELEMETRY_CHUNK_VALUE_COLUMNS) - 1

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `telemetryChunks`
 */
internal object TelemetryChunks : MinuteChunkTable<TelemetrySample>(
  TelemetryChunkCodec.VERSION, TelemetryChunkCodec::encode, TelemetryChunkCodec::decode, TelemetrySample::capturedAtMs,
) {
  override suspend fun VescapeDao.headers(fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean) =
    getTelemetryChunkHeaders(fromMs, toMs, boardId, allBoards)
  override suspend fun VescapeDao.payload(id: Long) = getTelemetryChunkPayload(id)
  override suspend fun VescapeDao.idOf(boardKey: Long?, minuteStartMs: Long) = getTelemetryChunkId(boardKey, minuteStartMs)
  override suspend fun VescapeDao.firstStartAfterMinute(minuteStartMs: Long) = firstChunkStartAfterMinute(minuteStartMs)
  override suspend fun VescapeDao.insert(boardKey: Long?, minuteStartMs: Long, chunk: EncodedChunk) {
    insertTelemetryChunk(TelemetryChunkEntity(boardKey = boardKey, minuteStartMs = minuteStartMs,
      codecVersion = chunk.codecVersion, sampleCount = chunk.sampleCount, firstAtMs = chunk.firstAtMs,
      lastAtMs = chunk.lastAtMs, payload = chunk.payload))
  }
  override suspend fun VescapeDao.update(id: Long, chunk: EncodedChunk) =
    updateTelemetryChunk(id, chunk.codecVersion, chunk.sampleCount, chunk.firstAtMs, chunk.lastAtMs, chunk.payload)
  override suspend fun VescapeDao.delete(id: Long) = deleteTelemetryChunk(id)
}

private fun TelemetrySample.toFrame(id: Long, boardId: String?): TelemetryFrameEntity {
  fun int(i: Int) = values[i]?.toInt()
  return TelemetryFrameEntity(
    id = id, capturedAtMs = capturedAtMs, elapsedRealtimeMs = elapsedRealtimeMs, boardId = boardId,
    canId = canId, flags = flags or TELEMETRY_FLAG_KEYFRAME, changedMask1 = ALL_VALUE_BITS, changedMask2 = 0,
    speedCentiKmh = int(0), batteryVoltageMv = int(1), motorCurrentMa = int(2), batteryCurrentMa = int(3),
    dutyPermille = int(4), pitchCentiDeg = int(5), rollCentiDeg = int(6), balancePitchCentiDeg = int(7),
    balanceCurrentMa = int(8), erpm = int(9), state = int(10), switchState = int(11), adc1Milli = int(12),
    adc2Milli = int(13), odometerCm = values[14], tempMosfetDeciC = int(15), tempMotorDeciC = int(16),
  )
}

private fun TelemetryFrameEntity.storedValues(): Array<Long?> = telemetryColumnValues(
  speedCentiKmh = speedCentiKmh,
  batteryVoltageMv = batteryVoltageMv,
  motorCurrentMa = motorCurrentMa,
  batteryCurrentMa = batteryCurrentMa,
  dutyPermille = dutyPermille,
  pitchCentiDeg = pitchCentiDeg,
  rollCentiDeg = rollCentiDeg,
  balancePitchCentiDeg = balancePitchCentiDeg,
  balanceCurrentMa = balanceCurrentMa,
  erpm = erpm,
  state = state,
  switchState = switchState,
  adc1Milli = adc1Milli,
  adc2Milli = adc2Milli,
  odometerCm = odometerCm,
  tempMosfetDeciC = tempMosfetDeciC,
  tempMotorDeciC = tempMotorDeciC,
)

private class StreamItem(val frame: TelemetryFrameEntity, val sample: TelemetrySample?)

private val streamOrder = compareBy<StreamItem>({ it.frame.capturedAtMs }, { it.frame.id })

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `telemetryStream`
 */
private suspend fun VescapeDao.telemetryStream(
  fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean, afterMs: Long, afterId: Long, limit: Int,
): List<StreamItem> {
  val items = getBufferFramesPage(fromMs, toMs, boardId, allBoards, afterMs, afterId, limit)
    .mapTo(ArrayList()) { StreamItem(it, null) }
  items += TelemetryChunks.page(
    this, fromMs, toMs, boardId, allBoards, afterMs, afterId, limit, onUnreadable = { _, failure -> throw failure },
  ) { id, owner, sample -> StreamItem(sample.toFrame(id, owner), sample) }
  items.sortWith(streamOrder)
  return if (items.size > limit) items.subList(0, limit) else items
}

internal suspend fun VescapeDao.readTelemetryFramesImpl(
  fromMs: Long, toMs: Long, boardId: String?, allBoards: Boolean, afterMs: Long, afterId: Long, limit: Int,
): List<TelemetryFrameEntity> = telemetryStream(fromMs, toMs, boardId, allBoards, afterMs, afterId, limit).map { it.frame }

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `telemetryAnchorMs`
 */
internal suspend fun VescapeDao.telemetryAnchorMs(beforeMs: Long, boardId: String?, allBoards: Boolean): Long? =
  listOfNotNull(latestBufferKeyframeBefore(beforeMs, boardId, allBoards), latestChunkStartBefore(beforeMs, boardId, allBoards))
    .maxOrNull()

/** @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `firstTelemetrySampleAtOrAfter` */
internal suspend fun VescapeDao.firstTelemetrySampleAtOrAfter(fromMs: Long): Long? =
  listOfNotNull(firstBufferFrameAtOrAfter(fromMs), TelemetryChunks.firstAtOrAfter(this, fromMs)).minOrNull()

/** @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `telemetrySampleExists` */
internal suspend fun VescapeDao.telemetrySampleExists(atMs: Long, boardId: String?): Boolean =
  bufferFrameExists(atMs, boardId) || TelemetryChunks.contains(this, atMs, boardId)

/**
 * @parity /modules/vescape-core/ios/telemetry/TelemetryChunkStore.swift `sealTelemetryMinute`
 */
internal suspend fun VescapeDao.sealTelemetryMinuteImpl(boardId: String?, minuteStartMs: Long): Int {
  val minuteEnd = minuteStartMs + TELEMETRY_BUCKET_SIZE_MS - 1
  val start = telemetryAnchorMs(minuteStartMs, boardId, false) ?: minuteStartMs
  val values = arrayOfNulls<Long>(TELEMETRY_CHUNK_VALUE_COLUMNS)
  val samples = mutableListOf<TelemetrySample>()
  val sealed = mutableListOf<Long>()
  for (item in telemetryStream(start, minuteEnd, boardId, false, Long.MIN_VALUE, Long.MIN_VALUE, Int.MAX_VALUE)) {
    val frame = item.frame
    val sample = item.sample ?: run {
      reconstructTelemetryValues(values, frame.flags, frame.changedMask1, frame.storedValues())
      TelemetrySample(frame.capturedAtMs, frame.elapsedRealtimeMs, frame.canId, frame.flags, values.toList())
    }
    if (item.sample != null) sample.values.forEachIndexed { i, v -> values[i] = v }
    if (frame.capturedAtMs < minuteStartMs) continue
    samples += sample
    if (item.sample == null) sealed += frame.id
  }
  if (sealed.isEmpty()) return 0
  val chunk = TelemetryChunks.verified(boardId, minuteStartMs, samples)
  TelemetryChunks.write(this, boardId?.let { resolveBoardKey(it) }, minuteStartMs, chunk)
  sealed.chunked(500).forEach { deleteFramesByIds(it) }
  return sealed.size
}
