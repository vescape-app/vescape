package app.vescape.core.standalone

import app.vescape.core.location.PrivacyZone
import app.vescape.core.location.isInsideAnyPrivacyZone
import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample

/** @parity /modules/vescape-core/core/swift/standalone/StandalonePrivacyFilter.swift `PRIVACY_FIX_MATCH_MS` */
const val PRIVACY_FIX_MATCH_MS = 15_000L

/** @parity /modules/vescape-core/core/swift/standalone/StandalonePrivacyFilter.swift `StandalonePrivacyFilter` */
class StandalonePrivacyFilter(fixes: List<RideTrackFix>, private val zones: List<PrivacyZone>) {
  private val hiddenAtMs: LongArray
  private val visibleAtMs: LongArray

  init {
    val (visible, hidden) = fixes.partition(::keeps)
    hiddenAtMs = hidden.sortedAtMs()
    visibleAtMs = visible.sortedAtMs()
  }

  fun keeps(fix: RideTrackFix): Boolean = !isInsideAnyPrivacyZone(fix.latitudeE7, fix.longitudeE7, zones)

  fun keeps(sample: TelemetrySample): Boolean {
    val hiddenDistanceMs = hiddenAtMs.nearestDistanceMs(sample.capturedAtMs) ?: return true
    if (hiddenDistanceMs > PRIVACY_FIX_MATCH_MS) return true
    val visibleDistanceMs = visibleAtMs.nearestDistanceMs(sample.capturedAtMs) ?: return false
    return visibleDistanceMs < hiddenDistanceMs
  }
}

private fun List<RideTrackFix>.sortedAtMs(): LongArray = LongArray(size) { this[it].fixAtMs }.apply { sort() }

private fun LongArray.nearestDistanceMs(atMs: Long): Long? {
  if (isEmpty()) return null
  val index = binarySearch(atMs)
  if (index >= 0) return 0
  val next = -index - 1
  return minOf(
    if (next < size) this[next] - atMs else Long.MAX_VALUE,
    if (next > 0) atMs - this[next - 1] else Long.MAX_VALUE,
  )
}

/** @parity /modules/vescape-core/core/swift/standalone/StandalonePrivacyFilter.swift `withoutPrivacyZones` */
fun StandaloneRideBatch.withoutPrivacyZones(zones: List<PrivacyZone>): StandaloneRideBatch {
  if (zones.isEmpty()) return this
  val telemetry = telemetryChunks.map { chunk -> chunk to decoding { TelemetryChunkCodec.decode(chunk.payload) } }
  val rideTrack = rideTrackChunks.map { chunk -> chunk to decoding { RideTrackChunkCodec.decode(chunk.payload) } }
  val filter = StandalonePrivacyFilter(rideTrack.flatMap { it.second }, zones)
  return copy(
    telemetryChunks = telemetry.mapNotNull { (chunk, samples) ->
      chunk.keeping(samples, filter::keeps, TelemetryChunkCodec::encode)
    },
    rideTrackChunks = rideTrack.mapNotNull { (chunk, fixes) ->
      chunk.keeping(fixes, filter::keeps, RideTrackChunkCodec::encode)
    },
  )
}

private fun <Sample> decoding(decode: () -> List<Sample>): List<Sample> = try {
  decode()
} catch (error: ChunkFormatException) {
  throw StandaloneWireException("Invalid chunk payload", cause = error)
}

private fun <Sample> StandaloneMinuteChunk.keeping(
  samples: List<Sample>,
  keeps: (Sample) -> Boolean,
  encode: (List<Sample>) -> ByteArray,
): StandaloneMinuteChunk? {
  val kept = samples.filter(keeps)
  return when (kept.size) {
    samples.size -> this
    0 -> null
    else -> copy(payload = encode(kept))
  }
}
