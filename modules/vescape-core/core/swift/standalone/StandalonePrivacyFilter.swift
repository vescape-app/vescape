import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandalonePrivacyFilter.kt `PRIVACY_FIX_MATCH_MS`
public let PRIVACY_FIX_MATCH_MS: Int64 = 15_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandalonePrivacyFilter.kt `StandalonePrivacyFilter`
public struct StandalonePrivacyFilter {
  private let zones: [PrivacyZone]
  private let hiddenAtMs: [Int64]
  private let visibleAtMs: [Int64]

  public init(fixes: [RideTrackFix], zones: [PrivacyZone]) {
    self.zones = zones
    hiddenAtMs = fixes.filter { isHidden($0, zones) }.map(\.fixAtMs).sorted()
    visibleAtMs = fixes.filter { !isHidden($0, zones) }.map(\.fixAtMs).sorted()
  }

  public func keeps(_ fix: RideTrackFix) -> Bool { !isHidden(fix, zones) }

  public func keeps(_ sample: TelemetrySample) -> Bool {
    guard let hiddenDistanceMs = nearestDistanceMs(hiddenAtMs, to: sample.capturedAtMs), hiddenDistanceMs <= PRIVACY_FIX_MATCH_MS
    else { return true }
    guard let visibleDistanceMs = nearestDistanceMs(visibleAtMs, to: sample.capturedAtMs) else { return false }
    return visibleDistanceMs < hiddenDistanceMs
  }
}

private func isHidden(_ fix: RideTrackFix, _ zones: [PrivacyZone]) -> Bool {
  isInsideAnyPrivacyZone(latitudeE7: Int(fix.latitudeE7), longitudeE7: Int(fix.longitudeE7), zones: zones)
}

private func nearestDistanceMs(_ sortedAtMs: [Int64], to atMs: Int64) -> Int64? {
  var low = 0
  var high = sortedAtMs.count
  while low < high {
    let middle = (low + high) / 2
    if sortedAtMs[middle] < atMs { low = middle + 1 } else { high = middle }
  }
  let next = low < sortedAtMs.count ? sortedAtMs[low] - atMs : nil
  let previous = low > 0 ? atMs - sortedAtMs[low - 1] : nil
  return [next, previous].compactMap { $0 }.min()
}

extension StandaloneRideBatch {
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandalonePrivacyFilter.kt `withoutPrivacyZones`
  public func withoutPrivacyZones(_ zones: [PrivacyZone]) throws -> StandaloneRideBatch {
    if zones.isEmpty { return self }
    let telemetry = try telemetryChunks.map { chunk in (chunk, try decoding { try TelemetryChunkCodec.decode(chunk.payload) }) }
    let rideTrack = try rideTrackChunks.map { chunk in (chunk, try decoding { try RideTrackChunkCodec.decode(chunk.payload) }) }
    let filter = StandalonePrivacyFilter(fixes: rideTrack.flatMap { $0.1 }, zones: zones)
    return StandaloneRideBatch(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      batchId: batchId,
      boardId: boardId,
      controllerId: controllerId,
      clockOffsetMs: clockOffsetMs,
      telemetryChunks: try telemetry.compactMap { try $0.keeping($1, filter.keeps, TelemetryChunkCodec.encode) },
      rideTrackChunks: try rideTrack.compactMap { try $0.keeping($1, filter.keeps, RideTrackChunkCodec.encode) },
      markers: markers,
      faultOccurrences: faultOccurrences,
      faultCaptures: faultCaptures,
      boardWarnings: boardWarnings,
      lastBattery: lastBattery,
      lastOdometer: lastOdometer
    )
  }
}

private func decoding<Sample>(_ decode: () throws -> [Sample]) throws -> [Sample] {
  do {
    return try decode()
  } catch let error as ChunkFormatError {
    throw StandaloneWireError.malformed("Invalid chunk payload: \(error.description)")
  }
}

extension StandaloneMinuteChunk {
  fileprivate func keeping<Sample>(
    _ samples: [Sample], _ keeps: (Sample) -> Bool, _ encode: ([Sample]) throws -> Data
  ) throws -> StandaloneMinuteChunk? {
    let kept = samples.filter(keeps)
    if kept.count == samples.count { return self }
    if kept.isEmpty { return nil }
    return StandaloneMinuteChunk(minuteStartMs: minuteStartMs, codecVersion: codecVersion, payload: try encode(kept))
  }
}
