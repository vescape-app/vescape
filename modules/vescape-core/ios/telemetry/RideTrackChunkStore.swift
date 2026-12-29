import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideTrackChunkStore.kt `RideTrackChunks`
internal let rideTrackChunks = MinuteChunkTable<RideTrackFix>(
  name: "ride_track_chunks", codecVersion: RideTrackChunkCodec.version, encode: RideTrackChunkCodec.encode,
  decode: RideTrackChunkCodec.decode, atMs: \.fixAtMs
)

private func trackRow(_ fix: RideTrackFix, id: Int64, boardId: String?) -> Row {
  let columns: [String: (any DatabaseValueConvertible)?] = [
    "id": id, "board_id": boardId, "fix_at_ms": fix.fixAtMs, "latitude_e7": fix.latitudeE7, "longitude_e7": fix.longitudeE7,
    "accuracy_cm": fix.accuracyCm, "gps_speed_centi_mps": fix.gpsSpeedCentiMps, "bearing_centi_deg": fix.bearingCentiDeg,
    "altitude_cm": fix.altitudeCm,
  ]
  return Row(columns)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideTrackChunkStore.kt `rideTrackPageImpl`
internal func rideTrackPage(
  _ db: Database, fromMs: Int64, toMs: Int64, boardId: String?, allBoards: Bool,
  afterMs: Int64 = Int64.min, afterId: Int64 = Int64.min, limit: Int = Int.max,
  onUnreadable: (MinuteChunkHeader) -> Void = { _ in }
) throws -> [Row] {
  var rows = try Row.fetchAll(db, sql: """
    SELECT t.id, b.id AS board_id, t.fix_at_ms, t.latitude_e7, t.longitude_e7, t.accuracy_cm,
      t.gps_speed_centi_mps, t.bearing_centi_deg, t.altitude_cm
    FROM ride_track_points t LEFT JOIN boards b ON b.key = t.board_key
    WHERE t.fix_at_ms >= ? AND t.fix_at_ms <= ? AND (? OR t.board_key IS \(BOARD_KEY_OF_BOARD_ID))
      AND (t.fix_at_ms > ? OR (t.fix_at_ms = ? AND t.id > ?))
    ORDER BY t.fix_at_ms, t.id LIMIT ?
    """, arguments: [fromMs, toMs, allBoards, boardId, boardId, afterMs, afterMs, afterId, Int64(clamping: limit)])
  let packed = try rideTrackChunks.page(db, fromMs: fromMs, toMs: toMs, boardId: boardId, allBoards: allBoards,
                                        afterMs: afterMs, afterId: afterId, limit: limit,
                                        onUnreadable: { header, _ in onUnreadable(header) }) { trackRow($2, id: $0, boardId: $1) }
  guard !packed.isEmpty else { return rows }
  rows += packed
  rows.sort { ($0["fix_at_ms"] as Int64, $0["id"] as Int64) < ($1["fix_at_ms"] as Int64, $1["id"] as Int64) }
  return rows.count > limit ? Array(rows.prefix(limit)) : rows
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `countRideTrackPoints`
internal func rideTrackPointCount(_ db: Database) throws -> Int {
  try Int.fetchOne(db, sql: "SELECT (SELECT COUNT(*) FROM ride_track_points) + (SELECT IFNULL(SUM(sample_count), 0) FROM ride_track_chunks)") ?? 0
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `firstRideTrackAt`
internal func firstRideTrackAt(_ db: Database) throws -> Int64? {
  try Int64.fetchOne(db, sql: "SELECT MIN(at) FROM (SELECT MIN(fix_at_ms) AS at FROM ride_track_points UNION ALL SELECT MIN(first_at_ms) FROM ride_track_chunks)")
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `lastRideTrackAt`
internal func lastRideTrackAt(_ db: Database) throws -> Int64? {
  try Int64.fetchOne(db, sql: "SELECT MAX(at) FROM (SELECT MAX(fix_at_ms) AS at FROM ride_track_points UNION ALL SELECT MAX(last_at_ms) FROM ride_track_chunks)")
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `firstRideTrackAtOrAfter`
internal func firstRideTrackAtOrAfter(_ db: Database, _ fromMs: Int64) throws -> Int64? {
  let buffer = try Int64.fetchOne(db, sql: "SELECT MIN(fix_at_ms) FROM ride_track_points WHERE fix_at_ms >= ?", arguments: [fromMs])
  return [buffer, try rideTrackChunks.firstAtOrAfter(db, fromMs)].compactMap { $0 }.min()
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `latestRideTrackAtBefore`
internal func latestRideTrackAtBefore(_ db: Database, _ beforeMs: Int64) throws -> Int64? {
  try Int64.fetchOne(db, sql: """
    SELECT MAX(at) FROM (
      SELECT MAX(fix_at_ms) AS at FROM ride_track_points WHERE fix_at_ms < ?
      UNION ALL SELECT MAX(minute_start_ms) FROM ride_track_chunks WHERE minute_start_ms < ?
    )
    """, arguments: [beforeMs, beforeMs])
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `rideTrackPointExists`
internal func rideTrackPointExists(_ db: Database, fixAtMs: Int64, boardId: String?) throws -> Bool {
  if try Bool.fetchOne(
    db, sql: "SELECT EXISTS(SELECT 1 FROM ride_track_points WHERE fix_at_ms = ? AND board_key IS \(BOARD_KEY_OF_BOARD_ID))",
    arguments: [fixAtMs, boardId, boardId]
  ) == true { return true }
  return try rideTrackChunks.contains(db, atMs: fixAtMs, boardId: boardId)
}

private struct BufferedFix {
  let id: Int64
  let pulled: Bool
  let fix: RideTrackFix
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `getBufferedRideTrackMinute`
private func bufferedRideTrackMinute(_ db: Database, boardKey: Int64?, minuteStartMs: Int64) throws -> [BufferedFix] {
  try Row.fetchAll(db, sql: """
    SELECT * FROM ride_track_points
    WHERE board_key IS ? AND fix_at_ms >= ? AND fix_at_ms < ? ORDER BY fix_at_ms, id
    """, arguments: [boardKey, minuteStartMs, minuteStartMs + TELEMETRY_BUCKET_SIZE_MS]).map {
    BufferedFix(id: $0["id"], pulled: $0["pulled"], fix: RideTrackFix(
      fixAtMs: $0["fix_at_ms"], latitudeE7: $0["latitude_e7"], longitudeE7: $0["longitude_e7"], accuracyCm: $0["accuracy_cm"],
      gpsSpeedCentiMps: $0["gps_speed_centi_mps"], bearingCentiDeg: $0["bearing_centi_deg"], altitudeCm: $0["altitude_cm"]
    ))
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideTrackChunkStore.kt `packRideTrackMinuteImpl`
@discardableResult
internal func packRideTrackMinute(_ db: Database, _ key: TelemetryMinuteKey) throws -> Int {
  let boardKey = try key.boardId.map { try resolveBoardKey(db, $0) }
  let rows = try bufferedRideTrackMinute(db, boardKey: boardKey, minuteStartMs: key.minuteStartMs)
  guard !rows.isEmpty else { return 0 }
  let packed = try rideTrackChunks.stored(db, boardKey: boardKey, minuteStartMs: key.minuteStartMs)
  let packedAtMs = Set(packed.map(\.fixAtMs))
  let added = rows.filter { !packedAtMs.contains($0.fix.fixAtMs) }
  if !added.isEmpty {
    let fixes = (packed + added.map(\.fix)).enumerated()
      .sorted { ($0.element.fixAtMs, $0.offset) < ($1.element.fixAtMs, $1.offset) }.map(\.element)
    let chunk = try rideTrackChunks.verified(key, fixes)
    let onlyPulled = added.allSatisfy(\.pulled)
    if onlyPulled { try SyncSchema.setPullActive(db, 1) }
    try rideTrackChunks.write(db, boardKey: boardKey, minuteStartMs: key.minuteStartMs, chunk)
    if onlyPulled { try SyncSchema.setPullActive(db, 0) }
  }
  try deleteRows(db, from: "ride_track_points", ids: rows.map(\.id))
  return rows.count
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideTrackChunkStore.kt `dropPackedRideTrackPointsImpl`
internal func dropPackedRideTrackPoints(_ db: Database, boardKey: Int64, minuteStartMs: Int64) throws {
  let rows = try bufferedRideTrackMinute(db, boardKey: boardKey, minuteStartMs: minuteStartMs)
  guard !rows.isEmpty, let chunkId = try rideTrackChunks.id(db, boardKey: boardKey, minuteStartMs: minuteStartMs) else { return }
  let packedAtMs: Set<Int64>
  do {
    packedAtMs = Set(try rideTrackChunks.samples(db, id: chunkId).map(\.fixAtMs))
  } catch is ChunkFormatError {
    return
  }
  try deleteRows(db, from: "ride_track_points", ids: rows.filter { packedAtMs.contains($0.fix.fixAtMs) }.map(\.id))
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `closedRideTrackMinutes`
internal func closedRideTrackMinutes(_ db: Database, beforeMs: Int64) throws -> [TelemetryMinuteKey] {
  try Row.fetchAll(db, sql: """
    SELECT DISTINCT b.id AS board_id, (t.fix_at_ms / 60000) * 60000 AS minute_start_ms
    FROM ride_track_points t LEFT JOIN boards b ON b.key = t.board_key
    WHERE t.fix_at_ms < ? ORDER BY minute_start_ms
    """, arguments: [beforeMs]).map { TelemetryMinuteKey(boardId: $0["board_id"], minuteStartMs: $0["minute_start_ms"]) }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `hasClosedRideTrackMinute`
internal func hasClosedRideTrackMinute(_ db: Database, beforeMs: Int64) throws -> Bool {
  try Bool.fetchOne(db, sql: "SELECT EXISTS(SELECT 1 FROM ride_track_points WHERE fix_at_ms < ? LIMIT 1)", arguments: [beforeMs]) == true
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/RideTrackChunkStore.kt `firstPreciseRideTrackFix`
internal func firstPreciseRideTrackFix(_ db: Database, fromMs: Int64, toMs: Int64) throws -> RideTrackPoint? {
  var afterMs = Int64.min
  var afterId = Int64.min
  while true {
    let page = try rideTrackPage(db, fromMs: fromMs, toMs: toMs, boardId: nil, allBoards: true,
                                 afterMs: afterMs, afterId: afterId, limit: preciseFixPage)
    if let fix = page.lazy.map(rideTrackPoint).first(where: rideTrackFixIsPrecise) { return fix }
    guard let last = page.last else { return nil }
    afterMs = last["fix_at_ms"]
    afterId = last["id"]
  }
}

private let preciseFixPage = 500
