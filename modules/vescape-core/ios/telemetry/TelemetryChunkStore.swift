import Foundation
import GRDB
import VescapeCore

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt

internal let TELEMETRY_VALUE_COLUMN_NAMES = [
  "speed_centi_kmh", "battery_voltage_mv", "motor_current_ma", "battery_current_ma", "duty_permille",
  "pitch_centi_deg", "roll_centi_deg", "balance_pitch_centi_deg", "balance_current_ma", "erpm", "state",
  "switch_state", "adc1_milli", "adc2_milli", "odometer_cm", "temp_mosfet_deci_c", "temp_motor_deci_c",
]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt `TelemetryChunks`
internal let telemetryChunks = MinuteChunkTable<TelemetrySample>(
  name: "telemetry_chunks", codecVersion: TelemetryChunkCodec.version, encode: TelemetryChunkCodec.encode,
  decode: TelemetryChunkCodec.decode, atMs: \.capturedAtMs
)

private func frameRow(_ sample: TelemetrySample, id: Int64, boardId: String?) -> Row {
  var columns: [String: (any DatabaseValueConvertible)?] = [
    "id": id, "captured_at_ms": sample.capturedAtMs, "elapsed_realtime_ms": sample.elapsedRealtimeMs,
    "board_id": boardId, "can_id": sample.canId.map { Int64($0) }, "flags": Int64(sample.flags) | Int64(TELEMETRY_FLAG_KEYFRAME),
    "changed_mask_1": Int64((1 << TELEMETRY_CHUNK_VALUE_COLUMNS) - 1), "changed_mask_2": Int64(0),
  ]
  for (i, name) in TELEMETRY_VALUE_COLUMN_NAMES.enumerated() { columns[name] = sample.values[i] }
  return Row(columns)
}

private struct StreamItem {
  let row: Row
  let capturedAtMs: Int64
  let ordinal: Int64
  let sample: TelemetrySample?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt `telemetryStream`
private func telemetryStream(
  _ db: Database, fromMs: Int64, toMs: Int64, boardId: String?, allBoards: Bool,
  afterMs: Int64 = Int64.min, afterId: Int64 = Int64.min, limit: Int = Int.max
) throws -> [StreamItem] {
  var items = try Row.fetchAll(db, sql: """
    SELECT * FROM telemetry_frames WHERE captured_at_ms >= ? AND captured_at_ms <= ?
      AND (? OR board_id IS ?)
      AND (captured_at_ms > ? OR (captured_at_ms = ? AND id > ?))
    ORDER BY captured_at_ms, id LIMIT ?
    """, arguments: [fromMs, toMs, allBoards, boardId, afterMs, afterMs, afterId, Int64(clamping: limit)]).map {
    StreamItem(row: $0, capturedAtMs: $0["captured_at_ms"], ordinal: $0["id"], sample: nil)
  }
  items += try telemetryChunks.page(db, fromMs: fromMs, toMs: toMs, boardId: boardId, allBoards: allBoards,
                                    afterMs: afterMs, afterId: afterId, limit: limit,
                                    onUnreadable: { _, failure in throw failure }) { id, owner, sample in
    StreamItem(row: frameRow(sample, id: id, boardId: owner), capturedAtMs: sample.capturedAtMs, ordinal: id, sample: sample)
  }
  items.sort { ($0.capturedAtMs, $0.ordinal) < ($1.capturedAtMs, $1.ordinal) }
  return items.count > limit ? Array(items.prefix(limit)) : items
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt `readTelemetryFramesImpl`
internal func telemetryFrameRows(
  _ db: Database, fromMs: Int64, toMs: Int64, boardId: String?, allBoards: Bool,
  afterMs: Int64 = Int64.min, afterId: Int64 = Int64.min, limit: Int = Int.max
) throws -> [Row] {
  try telemetryStream(db, fromMs: fromMs, toMs: toMs, boardId: boardId, allBoards: allBoards,
                      afterMs: afterMs, afterId: afterId, limit: limit).map(\.row)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt `telemetryAnchorMs`
internal func telemetryAnchorMs(_ db: Database, beforeMs: Int64, boardId: String?, allBoards: Bool) throws -> Int64? {
  let buffer = try Int64.fetchOne(db, sql: """
    SELECT MAX(captured_at_ms) FROM telemetry_frames WHERE captured_at_ms < ?
      AND (? OR board_id IS ?) AND (flags & 1) != 0
    """, arguments: [beforeMs, allBoards, boardId])
  let chunk = try Int64.fetchOne(db, sql: """
    SELECT first_at_ms FROM telemetry_chunks WHERE minute_start_ms < ? AND first_at_ms < ? AND (? OR board_key IS \(BOARD_KEY_OF_BOARD_ID))
    ORDER BY minute_start_ms DESC LIMIT 1
    """, arguments: [beforeMs, beforeMs, allBoards, boardId, boardId])
  return [buffer, chunk].compactMap { $0 }.max()
}

internal func telemetrySampleCount(_ db: Database) throws -> Int {
  try Int.fetchOne(db, sql: "SELECT (SELECT COUNT(*) FROM telemetry_frames) + (SELECT IFNULL(SUM(sample_count), 0) FROM telemetry_chunks)") ?? 0
}

internal func firstTelemetrySampleAt(_ db: Database) throws -> Int64? {
  try Int64.fetchOne(db, sql: "SELECT MIN(at) FROM (SELECT MIN(captured_at_ms) AS at FROM telemetry_frames UNION ALL SELECT MIN(first_at_ms) FROM telemetry_chunks)")
}

internal func lastTelemetrySampleAt(_ db: Database) throws -> Int64? {
  try Int64.fetchOne(db, sql: "SELECT MAX(at) FROM (SELECT MAX(captured_at_ms) AS at FROM telemetry_frames UNION ALL SELECT MAX(last_at_ms) FROM telemetry_chunks)")
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt `firstTelemetrySampleAtOrAfter`
internal func firstTelemetrySampleAtOrAfter(_ db: Database, _ fromMs: Int64) throws -> Int64? {
  let buffer = try Int64.fetchOne(db, sql: "SELECT MIN(captured_at_ms) FROM telemetry_frames WHERE captured_at_ms >= ?", arguments: [fromMs])
  return [buffer, try telemetryChunks.firstAtOrAfter(db, fromMs)].compactMap { $0 }.min()
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt `telemetrySampleExists`
internal func telemetrySampleExists(_ db: Database, atMs: Int64, boardId: String?) throws -> Bool {
  if try Bool.fetchOne(db, sql: "SELECT EXISTS(SELECT 1 FROM telemetry_frames WHERE captured_at_ms = ? AND board_id IS ?)", arguments: [atMs, boardId]) == true {
    return true
  }
  return try telemetryChunks.contains(db, atMs: atMs, boardId: boardId)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryChunkStore.kt `sealTelemetryMinuteImpl`
@discardableResult
internal func sealTelemetryMinute(_ db: Database, _ key: TelemetryMinuteKey) throws -> Int {
  let minuteEnd = key.minuteStartMs + TELEMETRY_BUCKET_SIZE_MS - 1
  let start = try telemetryAnchorMs(db, beforeMs: key.minuteStartMs, boardId: key.boardId, allBoards: false) ?? key.minuteStartMs
  var values = [Int64?](repeating: nil, count: TELEMETRY_CHUNK_VALUE_COLUMNS)
  var samples: [TelemetrySample] = []
  var sealed: [Int64] = []
  for item in try telemetryStream(db, fromMs: start, toMs: minuteEnd, boardId: key.boardId, allBoards: false) {
    let sample: TelemetrySample
    if let decoded = item.sample {
      sample = decoded
      values = decoded.values
    } else {
      let row = item.row
      let flags: Int = row["flags"]
      reconstructTelemetryValues(&values, flags: flags, changedMask1: row["changed_mask_1"],
                                 row: TELEMETRY_VALUE_COLUMN_NAMES.map { row[$0] as Int64? })
      sample = TelemetrySample(capturedAtMs: item.capturedAtMs, elapsedRealtimeMs: row["elapsed_realtime_ms"],
                               canId: row["can_id"], flags: Int32(flags), values: values)
    }
    guard item.capturedAtMs >= key.minuteStartMs else { continue }
    samples.append(sample)
    if item.sample == nil { sealed.append(item.ordinal) }
  }
  guard !sealed.isEmpty else { return 0 }
  let chunk = try telemetryChunks.verified(key, samples)
  try telemetryChunks.write(db, boardKey: try key.boardId.map { try resolveBoardKey(db, $0) }, minuteStartMs: key.minuteStartMs, chunk)
  try deleteRows(db, from: "telemetry_frames", ids: sealed)
  return sealed.count
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `closedTelemetryMinutes`
internal func closedTelemetryMinutes(_ db: Database, beforeMs: Int64) throws -> [TelemetryMinuteKey] {
  try Row.fetchAll(db, sql: """
    SELECT DISTINCT board_id, (captured_at_ms / 60000) * 60000 AS minute_start_ms FROM telemetry_frames
    WHERE captured_at_ms < ? ORDER BY minute_start_ms
    """, arguments: [beforeMs]).map { TelemetryMinuteKey(boardId: $0["board_id"], minuteStartMs: $0["minute_start_ms"]) }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `hasClosedTelemetryMinute`
internal func hasClosedTelemetryMinute(_ db: Database, beforeMs: Int64) throws -> Bool {
  try Bool.fetchOne(db, sql: "SELECT EXISTS(SELECT 1 FROM telemetry_frames WHERE captured_at_ms < ? LIMIT 1)", arguments: [beforeMs]) == true
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `forgetTelemetryStorage`
internal func forgetTelemetryStorage(_ db: Database) throws {
  try db.execute(sql: "DELETE FROM app_settings WHERE key IN ('maintenanceJob.telemetryStorage', 'maintenanceJob.telemetryBacklogDrain')")
}
