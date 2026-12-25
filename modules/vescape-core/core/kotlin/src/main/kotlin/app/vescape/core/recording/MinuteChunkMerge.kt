package app.vescape.core.recording

/** @parity /modules/vescape-core/core/swift/recording/MinuteChunkMerge.swift `PHONE_FIX_PRECEDENCE_MS` */
const val PHONE_FIX_PRECEDENCE_MS = 5_000L

/** @parity /modules/vescape-core/core/swift/recording/MinuteChunkMerge.swift `mergeTelemetrySamples` */
fun mergeTelemetrySamples(stored: List<TelemetrySample>, incoming: List<TelemetrySample>): List<TelemetrySample> =
  mergedByTime(stored, incoming, TelemetrySample::capturedAtMs) { true }

/** @parity /modules/vescape-core/core/swift/recording/MinuteChunkMerge.swift `mergeRideTrackFixes` */
fun mergeRideTrackFixes(stored: List<RideTrackFix>, incoming: List<RideTrackFix>): List<RideTrackFix> {
  val watchFixes = incoming.toHashSet()
  val phoneAtMs = stored.filter { it !in watchFixes }.map { it.fixAtMs }.sorted()
  return mergedByTime(stored, incoming, RideTrackFix::fixAtMs) {
    !phoneAtMs.hasValueWithin(PHONE_FIX_PRECEDENCE_MS, it.fixAtMs)
  }
}

/** @parity /modules/vescape-core/core/swift/recording/MinuteChunkMerge.swift `unionRideTrackFixes` */
fun unionRideTrackFixes(stored: List<RideTrackFix>, incoming: List<RideTrackFix>): List<RideTrackFix> =
  mergedByTime(stored, incoming, RideTrackFix::fixAtMs) { true }

private fun <Sample> mergedByTime(
  stored: List<Sample>,
  incoming: List<Sample>,
  atMs: (Sample) -> Long,
  accepts: (Sample) -> Boolean,
): List<Sample> {
  val seenAtMs = stored.mapTo(HashSet(), atMs)
  val added = incoming.filter { accepts(it) && seenAtMs.add(atMs(it)) }
  return if (added.isEmpty()) stored else (stored + added).sortedBy(atMs)
}

private fun List<Long>.hasValueWithin(spanMs: Long, atMs: Long): Boolean {
  val index = binarySearch(atMs - spanMs).let { if (it < 0) -it - 1 else it }
  return index < size && this[index] <= atMs + spanMs
}
