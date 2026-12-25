import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `RIDE_SUMMARIES_DIRTY_RANGE_KEY`
private let rideSummariesDirtyRangeId = "rideSummaries.dirtyRange"

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `RideSummariesDirtyRange`
struct RideSummariesDirtyRange: Equatable {
  let fromMs: Int64
  let toMs: Int64
  let token: String
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `RideSummariesWindow`
struct RideSummariesWindow: Equatable {
  let fromMs: Int64
  let toMs: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `pendingRideSummariesRange`
func pendingRideSummariesRange(_ db: Database) throws -> RideSummariesDirtyRange? {
  guard let parts = try storedMaintenanceFingerprint(db, id: rideSummariesDirtyRangeId)?.split(separator: "|"),
        parts.count == 3, let fromMs = Int64(parts[0]), let toMs = Int64(parts[1])
  else { return nil }
  return RideSummariesDirtyRange(fromMs: fromMs, toMs: toMs, token: String(parts[2]))
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `widenRideSummariesRange`
func widenRideSummariesRange(_ db: Database, fromMs: Int64, toMs: Int64, nowMs: Int64) throws {
  let pending = try pendingRideSummariesRange(db)
  let from = min(fromMs, pending?.fromMs ?? fromMs)
  let to = max(toMs, pending?.toMs ?? toMs)
  try publishMaintenanceFingerprint(db, id: rideSummariesDirtyRangeId, fingerprint: "\(from)|\(to)|\(UUID().uuidString)", nowMs: nowMs)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `clearAll`
func forgetRideSummariesRange(_ db: Database) throws {
  try deleteMaintenanceFingerprint(db, id: rideSummariesDirtyRangeId)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `rideSummariesRangeWindowsImpl`
func rideSummariesRangeWindows(_ db: Database, _ range: RideSummariesDirtyRange) throws -> [RideSummariesWindow] {
  var windows: [RideSummariesWindow] = []
  func cover(_ fromMs: Int64, _ toMs: Int64) throws {
    var from = fromMs
    while from < toMs {
      let next = [try firstTelemetrySampleAtOrAfter(db, from), try firstRideTrackAtOrAfter(db, from)].compactMap { $0 }.min()
      guard let next else { return }
      from = max(from, telemetryMinuteStart(next))
      if from >= toMs { return }
      let to = min(rideSummariesChunkStart(from) + RIDE_SUMMARIES_CHUNK_MS, toMs)
      windows.append(RideSummariesWindow(fromMs: from, toMs: to))
      from = to
    }
  }
  try cover(range.fromMs, range.toMs)
  let tailToMs = try freeSpinTailToMs(db, range.toMs)
  try cover(range.toMs, tailToMs)
  for minuteStartMs in try firstPreciseFixMinutes(db, fromMs: range.toMs) where minuteStartMs >= tailToMs {
    windows.append(RideSummariesWindow(fromMs: minuteStartMs, toMs: minuteStartMs + TELEMETRY_BUCKET_SIZE_MS))
  }
  return windows
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `rebuildRideSummariesRangeStepImpl`
@discardableResult
func rebuildRideSummariesRangeStep(
  _ db: Database, window: RideSummariesWindow?, finishing: RideSummariesDirtyRange?, config: MetricSanitizerConfig, nowMs: Int64
) throws -> Bool {
  if let window { try rebuildWindow(db, window, config: config) }
  guard let finishing, try pendingRideSummariesRange(db)?.token == finishing.token else { return false }
  try forgetRideSummariesRange(db)
  try rewindWeatherBackfill(db, fromMs: finishing.fromMs, nowMs: nowMs)
  return true
}

private func rebuildWindow(_ db: Database, _ window: RideSummariesWindow, config: MetricSanitizerConfig) throws {
  let trackFromMs = rideSummariesChunkStart(window.fromMs)
  let rows = try telemetryFrameRows(db, fromMs: window.fromMs, toMs: window.toMs - 1, boardId: nil, allBoards: true)
  let context = RideSummariesContext()
  context.previousTrack = try lastPreciseRideTrackFix(db, beforeMs: trackFromMs)
  let firstAtMs = Dictionary(rows.map { ($0["board_id"] as String?, $0["captured_at_ms"] as Int64) }, uniquingKeysWith: min)
  for (boardId, boardFirstAtMs) in firstAtMs {
    let history = try settledHistory(db, boardId: boardId, beforeMs: window.fromMs, firstAtMs: boardFirstAtMs)
    let carry = sanitizeTelemetrySamples(history, config: config).freeSpinCarry
    context.freeSpin.boards.merge(carry.boards) { _, settled in settled }
  }
  try rebuildRideSummariesWindow(
    db, fromMs: window.fromMs, toMs: window.toMs, trackFromMs: trackFromMs, rows: rows, context: context, config: config)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `settledHistory`
func settledHistory(_ db: Database, boardId: String?, beforeMs: Int64, firstAtMs: Int64) throws -> [BucketTelemetryPoint] {
  var pieces: [[BucketTelemetryPoint]] = []
  var following: BucketTelemetryPoint?
  var toMs = beforeMs
  while let anchorMs = try telemetryAnchorMs(db, beforeMs: toMs, boardId: boardId, allBoards: false),
        let points = try readablePoints(db, boardId: boardId, fromMs: anchorMs, toMs: toMs - 1) {
    pieces.append(points)
    if following == nil, let last = points.last, firstAtMs - last.capturedAtMs > FREE_SPIN_MAX_CARRY_GAP_MS { break }
    if settles(points + [following].compactMap { $0 }) { break }
    following = points.first ?? following
    toMs = anchorMs
  }
  return Array(pieces.reversed().joined())
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `freeSpinTailToMs`
private func freeSpinTailToMs(_ db: Database, _ toMs: Int64) throws -> Int64 {
  let rows: [Row]
  do {
    rows = try telemetryFrameRows(db, fromMs: toMs, toMs: toMs + FREE_SPIN_MAX_CARRY_GAP_MS - 1, boardId: nil, allBoards: true)
  } catch is ChunkFormatError {
    return toMs
  }
  return try Set(rows.map { $0["board_id"] as String? }).map { try freeSpinTailToMs(db, toMs, boardId: $0) }.max() ?? toMs
}

private func freeSpinTailToMs(_ db: Database, _ toMs: Int64, boardId: String?) throws -> Int64 {
  var minuteStartMs = toMs
  var previous: [BucketTelemetryPoint] = []
  while true {
    let minuteEndMs = minuteStartMs + TELEMETRY_BUCKET_SIZE_MS
    guard let points = try readablePoints(db, boardId: boardId, fromMs: minuteStartMs, toMs: minuteEndMs - 1), !points.isEmpty
    else { return minuteStartMs }
    if settles(previous + points) { return minuteEndMs }
    previous = points.suffix(1)
    minuteStartMs = minuteEndMs
  }
}

private func settles(_ points: [BucketTelemetryPoint]) -> Bool {
  zip(points, points.dropFirst()).contains { freeSpinSettles(previous: $0, point: $1) }
}

private func readablePoints(_ db: Database, boardId: String?, fromMs: Int64, toMs: Int64) throws -> [BucketTelemetryPoint]? {
  do {
    return try telemetryFrameRows(db, fromMs: fromMs, toMs: toMs, boardId: boardId, allBoards: false).compactMap(bucketPoint)
  } catch is ChunkFormatError {
    return nil
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `firstPreciseFixMinutes`
private func firstPreciseFixMinutes(_ db: Database, fromMs: Int64) throws -> [Int64] {
  guard let first = try firstPreciseRideTrackFix(db, fromMs: fromMs, toMs: Int64.max) else { return [] }
  let toMs = rideSummariesChunkStart(first.fixAtMs) + RIDE_SUMMARIES_CHUNK_MS - 1
  var boards = Set<String?>()
  var minutes: [Int64] = []
  for point in try rideTrackPage(db, fromMs: first.fixAtMs, toMs: toMs, boardId: nil, allBoards: true).map(rideTrackPoint)
  where rideTrackFixIsPrecise(point) && boards.insert(point.boardId).inserted {
    let minuteStartMs = telemetryMinuteStart(point.fixAtMs)
    if minutes.last != minuteStartMs { minutes.append(minuteStartMs) }
  }
  return minutes
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideSummariesRange.kt `lastPreciseRideTrackFix`
private func lastPreciseRideTrackFix(_ db: Database, beforeMs: Int64) throws -> RideTrackPoint? {
  var toMs = beforeMs
  while let latestAtMs = try latestRideTrackAtBefore(db, toMs) {
    let minuteStartMs = telemetryMinuteStart(latestAtMs)
    let points = try rideTrackPage(db, fromMs: minuteStartMs, toMs: toMs - 1, boardId: nil, allBoards: true).map(rideTrackPoint)
    if let fix = points.last(where: rideTrackFixIsPrecise) { return fix }
    toMs = minuteStartMs
  }
  return nil
}
