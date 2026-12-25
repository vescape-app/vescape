import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/MinuteChunkMerge.kt `PHONE_FIX_PRECEDENCE_MS`
public let PHONE_FIX_PRECEDENCE_MS: Int64 = 5_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/MinuteChunkMerge.kt `mergeTelemetrySamples`
public func mergeTelemetrySamples(stored: [TelemetrySample], incoming: [TelemetrySample]) -> [TelemetrySample] {
  mergedByTime(stored, incoming, atMs: \.capturedAtMs) { _ in true }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/MinuteChunkMerge.kt `mergeRideTrackFixes`
public func mergeRideTrackFixes(stored: [RideTrackFix], incoming: [RideTrackFix]) -> [RideTrackFix] {
  let watchFixes = Dictionary(grouping: incoming, by: \.fixAtMs)
  let phoneAtMs = stored.filter { watchFixes[$0.fixAtMs]?.contains($0) != true }.map(\.fixAtMs).sorted()
  return mergedByTime(stored, incoming, atMs: \.fixAtMs) {
    !hasValue(phoneAtMs, within: PHONE_FIX_PRECEDENCE_MS, of: $0.fixAtMs)
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/MinuteChunkMerge.kt `unionRideTrackFixes`
public func unionRideTrackFixes(stored: [RideTrackFix], incoming: [RideTrackFix]) -> [RideTrackFix] {
  mergedByTime(stored, incoming, atMs: \.fixAtMs) { _ in true }
}

private func mergedByTime<Sample>(
  _ stored: [Sample], _ incoming: [Sample], atMs: (Sample) -> Int64, accepts: (Sample) -> Bool
) -> [Sample] {
  var seenAtMs = Set(stored.map(atMs))
  let added = incoming.filter { accepts($0) && seenAtMs.insert(atMs($0)).inserted }
  guard !added.isEmpty else { return stored }
  return (stored + added).enumerated()
    .sorted { (atMs($0.element), $0.offset) < (atMs($1.element), $1.offset) }
    .map(\.element)
}

private func hasValue(_ sorted: [Int64], within spanMs: Int64, of atMs: Int64) -> Bool {
  var low = 0
  var high = sorted.count
  while low < high {
    let middle = (low + high) / 2
    if sorted[middle] < atMs - spanMs { low = middle + 1 } else { high = middle }
  }
  return low < sorted.count && sorted[low] <= atMs + spanMs
}
