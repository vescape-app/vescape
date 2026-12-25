package expo.modules.vescapecore.telemetry

import app.vescape.core.location.PrivacyZone
import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.recording.mergeRideTrackFixes
import app.vescape.core.recording.mergeTelemetrySamples
import app.vescape.core.standalone.StandaloneMinuteChunk
import app.vescape.core.standalone.StandalonePrivacyFilter
import app.vescape.core.standalone.StandaloneRideBatch
import expo.modules.vescapecore.database.TelemetryMarkerEntity
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.sync.MAX_MERGED_CHUNK_BYTES
import expo.modules.vescapecore.sync.MAX_SYNC_BATCH_BYTES
import expo.modules.vescapecore.sync.MAX_SYNC_KEY_LENGTH
import expo.modules.vescapecore.sync.MAX_SYNC_WIRE_MS

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `ExternalChunk` */
internal class ExternalChunk(val boardId: String?, val minuteStartMs: Long, val codecVersion: Int, val payload: ByteArray)

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `ExternalMarker` */
internal data class ExternalMarker(
  val occurredAtMs: Long,
  val elapsedRealtimeMs: Long,
  val type: String,
  val boardId: String?,
  val message: String?,
  val gapMs: Long?,
)

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `ExternalChunkBatch` */
internal class ExternalChunkBatch(
  val batchId: String,
  val telemetry: List<ExternalChunk> = emptyList(),
  val rideTrack: List<ExternalChunk> = emptyList(),
  val markers: List<ExternalMarker> = emptyList(),
  val boardState: ExternalBoardState? = null,
)

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `ExternalChunkIngestResult` */
sealed class ExternalChunkIngestResult {
  data class Committed(val changed: Boolean) : ExternalChunkIngestResult()
  data object Deferred : ExternalChunkIngestResult()
  data object Fenced : ExternalChunkIngestResult()
  data class Rejected(val reason: String) : ExternalChunkIngestResult()
  data class Blocked(val reason: String) : ExternalChunkIngestResult()
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `MAX_MARKER_MESSAGE_LENGTH` */
internal const val MAX_MARKER_MESSAGE_LENGTH = MAX_SYNC_BATCH_BYTES / 8

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `DecodedExternalBatch` */
class DecodedExternalBatch internal constructor(
  internal val batchId: String,
  internal val telemetry: Map<TelemetryMinuteKey, List<TelemetrySample>>,
  internal val rideTrack: Map<TelemetryMinuteKey, List<RideTrackFix>>,
  internal val markers: List<ExternalMarker>,
  internal val boardState: ExternalBoardState?,
) {
  internal fun withoutPrivacyZones(zones: List<PrivacyZone>): DecodedExternalBatch {
    if (zones.isEmpty()) return this
    val filter = StandalonePrivacyFilter(rideTrack.values.flatten(), zones)
    return DecodedExternalBatch(batchId, telemetry.keeping(filter::keeps), rideTrack.keeping(filter::keeps), markers, boardState)
  }
}

private fun <Sample> Map<TelemetryMinuteKey, List<Sample>>.keeping(keeps: (Sample) -> Boolean): Map<TelemetryMinuteKey, List<Sample>> =
  mapValues { (_, samples) -> samples.filter(keeps) }.filterValues { it.isNotEmpty() }

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `externalChunkBatch` */
internal fun StandaloneRideBatch.toExternalChunkBatch(): ExternalChunkBatch {
  fun external(chunk: StandaloneMinuteChunk) = ExternalChunk(boardId, chunk.minuteStartMs, chunk.codecVersion, chunk.payload)
  return ExternalChunkBatch(
    batchId,
    telemetryChunks.map(::external),
    rideTrackChunks.map(::external),
    markers.map { ExternalMarker(it.occurredAtMs, it.elapsedRealtimeMs, it.type, boardId, it.message, it.gapMs) },
    ExternalBoardState(boardId, faultOccurrences, faultCaptures, boardWarnings, lastBattery, lastOdometer),
  )
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `normalizedForIngest` */
internal fun StandaloneRideBatch.normalizedForIngest(): StandaloneRideBatch {
  val wireMs = 0..MAX_SYNC_WIRE_MS
  val extraTimes = faultOccurrences.flatMap { listOfNotNull(it.occurredAtMs, it.lastObservedAtMs, it.clearedAtMs) } +
    faultCaptures.flatMap { item -> listOf(item.capture.startedAtMs, item.capture.openedAtMs) + item.samples.map { it.capturedAtMs } } +
    boardWarnings.flatMap { listOf(it.firstDetectedAtMs, it.lastDetectedAtMs) } + listOfNotNull(lastBattery?.at, lastOdometer?.at)
  if (clockOffsetMs !in -MAX_SYNC_WIRE_MS..MAX_SYNC_WIRE_MS || extraTimes.any { it !in wireMs || it + clockOffsetMs !in wireMs }) {
    throw ChunkFormatException("invalid batch time")
  }
  decodeExternalBatch(toExternalChunkBatch())
  return normalizeClockOffset()
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `ingestExternalChunks` */
internal suspend fun ingestExternalChunks(
  dao: () -> VescapeDao,
  epoch: String,
  batch: ExternalChunkBatch,
  nowMs: Long,
  isRecording: () -> Boolean,
): ExternalChunkIngestResult {
  val decoded = try {
    decodeExternalBatch(batch)
  } catch (failure: ChunkFormatException) {
    return ExternalChunkIngestResult.Rejected(failure.message ?: "unreadable chunk")
  }
  if (isRecording()) return ExternalChunkIngestResult.Deferred
  return try {
    dao().mergeExternalBatch(decoded, epoch, nowMs, isRecording)
  } catch (failure: ChunkFormatException) {
    ExternalChunkIngestResult.Blocked(failure.message ?: "unmergeable minute")
  } catch (failure: ChunkSealMismatch) {
    ExternalChunkIngestResult.Blocked(failure.message ?: "unverified chunk")
  }
}

private fun decodeExternalBatch(batch: ExternalChunkBatch): DecodedExternalBatch {
  if (!isWireKey(batch.batchId)) throw ChunkFormatException("invalid batch id")
  for (marker in batch.markers) {
    val times = listOfNotNull(marker.occurredAtMs, marker.elapsedRealtimeMs, marker.gapMs)
    if (
      times.any { it !in 0..MAX_SYNC_WIRE_MS } || !isWireKey(marker.type) || marker.boardId?.let(::isWireKey) == false ||
      marker.message.orEmpty().length > MAX_MARKER_MESSAGE_LENGTH
    ) {
      throw ChunkFormatException("invalid marker at ${marker.occurredAtMs}")
    }
  }
  batch.boardState?.requireValid()
  return DecodedExternalBatch(
    batch.batchId,
    TelemetryChunks.decodeExternal(batch.telemetry),
    RideTrackChunks.decodeExternal(batch.rideTrack),
    batch.markers.distinctBy { it.copy(elapsedRealtimeMs = 0) },
    batch.boardState,
  )
}

internal fun isWireKey(value: String) = value.isNotBlank() && value.length <= MAX_SYNC_KEY_LENGTH

private fun <Sample> MinuteChunkTable<Sample>.decodeExternal(chunks: List<ExternalChunk>): Map<TelemetryMinuteKey, List<Sample>> {
  val minutes = LinkedHashMap<TelemetryMinuteKey, List<Sample>>()
  for (chunk in chunks) {
    if (chunk.boardId?.let(::isWireKey) == false) throw ChunkFormatException("invalid board id")
    if (chunk.codecVersion != codecVersion) throw ChunkFormatException("unknown codec version ${chunk.codecVersion}")
    if (chunk.minuteStartMs !in 0..MAX_SYNC_WIRE_MS || telemetryMinuteStart(chunk.minuteStartMs) != chunk.minuteStartMs) {
      throw ChunkFormatException("invalid minute ${chunk.minuteStartMs}")
    }
    if (chunk.payload.size > MAX_MERGED_CHUNK_BYTES) throw ChunkFormatException("oversized minute ${chunk.minuteStartMs}")
    val samples = decode(chunk.payload)
    if (samples.any { telemetryMinuteStart(atMs(it)) != chunk.minuteStartMs }) {
      throw ChunkFormatException("sample outside minute ${chunk.minuteStartMs}")
    }
    if (samples.isNotEmpty()) minutes.merge(TelemetryMinuteKey(chunk.boardId, chunk.minuteStartMs), samples) { a, b -> a + b }
  }
  return minutes
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `mergeExternalBatch` */
internal suspend fun VescapeDao.mergeExternalBatchImpl(
  received: DecodedExternalBatch,
  epoch: String,
  nowMs: Long,
  isRecording: () -> Boolean,
): ExternalChunkIngestResult {
  if (isRecording()) return ExternalChunkIngestResult.Deferred
  refuseExternalBatch(received.batchId, epoch, nowMs)?.let { return it }
  recordExternalBatches(listOf(received.batchId), ExternalBatchOutcome.Committed, nowMs)
  val batch = received.withoutPrivacyZones(enabledPrivacyZones())
  for (boardId in (batch.telemetry.keys + batch.rideTrack.keys).mapNotNullTo(HashSet()) { it.boardId }) ensureBoard(boardId)
  for (key in batch.telemetry.keys) materializeTelemetry(key)
  for (key in batch.rideTrack.keys) packRideTrackMinuteImpl(key.boardId, key.minuteStartMs)
  val changedMinutes =
    batch.telemetry.filter { (key, samples) -> mergeMinute(TelemetryChunks, key, samples, ::mergeTelemetrySamples) }.keys +
      batch.rideTrack.filter { (key, fixes) -> mergeMinute(RideTrackChunks, key, fixes, ::mergeRideTrackFixes) }.keys
  if (changedMinutes.isNotEmpty()) {
    widenRideSummariesRange(
      changedMinutes.minOf { it.minuteStartMs },
      changedMinutes.maxOf { it.minuteStartMs } + TELEMETRY_BUCKET_SIZE_MS,
      nowMs,
    )
  }
  val markers = batch.markers.filter { !markerExists(it.occurredAtMs, it.type, it.boardId, it.message, it.gapMs) }
  if (markers.isNotEmpty()) {
    insertMarkers(markers.map {
      TelemetryMarkerEntity(occurredAtMs = it.occurredAtMs, elapsedRealtimeMs = it.elapsedRealtimeMs, type = it.type,
        boardId = it.boardId, message = it.message, gapMs = it.gapMs)
    })
  }
  val changedState = batch.boardState?.let { mergeBoardState(it, nowMs) } == true
  return ExternalChunkIngestResult.Committed(changedMinutes.isNotEmpty() || markers.isNotEmpty() || changedState)
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `materializeTelemetry` */
internal suspend fun VescapeDao.materializeTelemetry(key: TelemetryMinuteKey) {
  val nextMinuteMs = key.minuteStartMs + TELEMETRY_BUCKET_SIZE_MS
  val first = getBufferFramesPage(key.minuteStartMs, Long.MAX_VALUE, key.boardId, false, Long.MIN_VALUE, Long.MIN_VALUE, 1).firstOrNull()
  if (first == null || first.capturedAtMs >= nextMinuteMs && first.flags and TELEMETRY_FLAG_KEYFRAME != 0) return
  sealTelemetryMinuteImpl(key.boardId, key.minuteStartMs)
  val beforeMs = firstBufferKeyframeAtOrAfter(nextMinuteMs, key.boardId) ?: Long.MAX_VALUE
  while (true) {
    val next = getBufferFramesPage(nextMinuteMs, beforeMs - 1, key.boardId, false, Long.MIN_VALUE, Long.MIN_VALUE, 1)
      .firstOrNull() ?: return
    sealTelemetryMinuteImpl(key.boardId, telemetryMinuteStart(next.capturedAtMs))
  }
}

private suspend fun <Sample> VescapeDao.mergeMinute(
  table: MinuteChunkTable<Sample>,
  key: TelemetryMinuteKey,
  incoming: List<Sample>,
  merge: (stored: List<Sample>, incoming: List<Sample>) -> List<Sample>,
): Boolean {
  val boardKey = key.boardId?.let { resolveBoardKey(it) }
  val stored = table.stored(this, boardKey, key.minuteStartMs)
  val merged = merge(stored, incoming)
  if (merged == stored) return false
  val chunk = table.verified(key.boardId, key.minuteStartMs, merged)
  if (chunk.payload.size > MAX_MERGED_CHUNK_BYTES) throw ChunkFormatException("merged minute ${key.minuteStartMs} is too large")
  table.write(this, boardKey, key.minuteStartMs, chunk)
  return true
}

/** @parity /modules/vescape-core/ios/telemetry/ExternalChunkPersistence.swift `ensureBoard` */
internal suspend fun VescapeDao.ensureBoard(boardId: String) {
  if (getBoardKey(boardId) != null) return
  setPullActive(1)
  resolveBoardKey(boardId)
  setPullActive(0)
}
