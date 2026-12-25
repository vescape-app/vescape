import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `ExternalChunk`
struct ExternalChunk {
  let boardId: String?
  let minuteStartMs: Int64
  let codecVersion: Int
  let payload: Data
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `ExternalMarker`
struct ExternalMarker {
  let occurredAtMs: Int64
  let elapsedRealtimeMs: Int64
  let type: String
  let boardId: String?
  let message: String?
  let gapMs: Int64?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `ExternalChunkBatch`
struct ExternalChunkBatch {
  let batchId: String
  var telemetry: [ExternalChunk] = []
  var rideTrack: [ExternalChunk] = []
  var markers: [ExternalMarker] = []
  var boardState: ExternalBoardState?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `ExternalChunkIngestResult`
enum ExternalChunkIngestResult: Equatable {
  case committed(changed: Bool)
  case deferred
  case fenced
  case rejected(reason: String)
  case blocked(reason: String)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `MAX_MARKER_MESSAGE_LENGTH`
let MAX_MARKER_MESSAGE_LENGTH = MAX_SYNC_BATCH_BYTES / 8

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `DecodedExternalBatch`
struct DecodedExternalBatch {
  fileprivate let batchId: String
  fileprivate let telemetry: [TelemetryMinuteKey: [TelemetrySample]]
  fileprivate let rideTrack: [TelemetryMinuteKey: [RideTrackFix]]
  fileprivate let markers: [ExternalMarker]
  fileprivate let boardState: ExternalBoardState?

  fileprivate func withoutPrivacyZones(_ zones: [PrivacyZone]) -> DecodedExternalBatch {
    if zones.isEmpty { return self }
    let filter = StandalonePrivacyFilter(fixes: rideTrack.values.flatMap { $0 }, zones: zones)
    return DecodedExternalBatch(
      batchId: batchId,
      telemetry: telemetry.mapValues { $0.filter(filter.keeps) }.filter { !$0.value.isEmpty },
      rideTrack: rideTrack.mapValues { $0.filter(filter.keeps) }.filter { !$0.value.isEmpty },
      markers: markers,
      boardState: boardState)
  }
}

extension StandaloneRideBatch {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `toExternalChunkBatch`
  var externalChunkBatch: ExternalChunkBatch {
    func external(_ chunk: StandaloneMinuteChunk) -> ExternalChunk {
      ExternalChunk(boardId: boardId, minuteStartMs: chunk.minuteStartMs, codecVersion: chunk.codecVersion, payload: chunk.payload)
    }
    return ExternalChunkBatch(
      batchId: batchId,
      telemetry: telemetryChunks.map(external),
      rideTrack: rideTrackChunks.map(external),
      markers: markers.map {
        ExternalMarker(
          occurredAtMs: $0.occurredAtMs, elapsedRealtimeMs: $0.elapsedRealtimeMs, type: $0.type, boardId: boardId, message: $0.message,
          gapMs: $0.gapMs)
      },
      boardState: ExternalBoardState(
        boardId: boardId, faults: faultOccurrences, captures: faultCaptures, warnings: boardWarnings, lastBattery: lastBattery,
        lastOdometer: lastOdometer))
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `normalizedForIngest`
  func normalizedForIngest() throws -> StandaloneRideBatch {
    var extraTimes: [Int64?] = [lastBattery?.at, lastOdometer?.at]
    for occurrence in faultOccurrences { extraTimes += [occurrence.occurredAtMs, occurrence.lastObservedAtMs, occurrence.clearedAtMs] }
    for item in faultCaptures {
      extraTimes += [item.capture.startedAtMs, item.capture.openedAtMs]
      extraTimes += item.samples.map { $0.capturedAtMs }
    }
    for warning in boardWarnings { extraTimes += [warning.firstDetectedAtMs, warning.lastDetectedAtMs] }
    let wireMs: ClosedRange<Int64> = 0...MAX_SYNC_WIRE_MS
    guard (-MAX_SYNC_WIRE_MS...MAX_SYNC_WIRE_MS).contains(clockOffsetMs),
      extraTimes.compactMap({ $0 }).allSatisfy({ wireMs.contains($0) && wireMs.contains($0 + clockOffsetMs) })
    else {
      throw ChunkFormatError(description: "invalid batch time")
    }
    _ = try decodeExternalBatch(externalChunkBatch)
    return try normalizeClockOffset()
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `ingestExternalChunks`
func ingestExternalChunks(
  writer: () throws -> any DatabaseWriter,
  epoch: String,
  batch: ExternalChunkBatch,
  nowMs: Int64,
  isRecording: () -> Bool
) throws -> ExternalChunkIngestResult {
  let decoded: DecodedExternalBatch
  do {
    decoded = try decodeExternalBatch(batch)
  } catch let failure as ChunkFormatError {
    return .rejected(reason: failure.description)
  }
  if isRecording() { return .deferred }
  do {
    return try writer().write { try mergeExternalBatch($0, decoded, epoch: epoch, nowMs: nowMs, isRecording: isRecording) }
  } catch let failure as ChunkFormatError {
    return .blocked(reason: failure.description)
  } catch let failure as ChunkSealMismatch {
    return .blocked(reason: failure.description)
  }
}

private func decodeExternalBatch(_ batch: ExternalChunkBatch) throws -> DecodedExternalBatch {
  guard isWireKey(batch.batchId) else { throw ChunkFormatError(description: "invalid batch id") }
  for marker in batch.markers
  where [marker.occurredAtMs, marker.elapsedRealtimeMs, marker.gapMs ?? 0].contains(where: { !(0...MAX_SYNC_WIRE_MS).contains($0) })
    || !isWireKey(marker.type) || marker.boardId.map(isWireKey) == false
    || (marker.message ?? "").utf16.count > MAX_MARKER_MESSAGE_LENGTH {
    throw ChunkFormatError(description: "invalid marker at \(marker.occurredAtMs)")
  }
  try batch.boardState?.requireValid()
  return DecodedExternalBatch(
    batchId: batch.batchId,
    telemetry: try decodeExternal(telemetryChunks, batch.telemetry),
    rideTrack: try decodeExternal(rideTrackChunks, batch.rideTrack),
    markers: batch.markers,
    boardState: batch.boardState
  )
}

func isWireKey(_ value: String) -> Bool { !value.allSatisfy(\.isWhitespace) && value.utf16.count <= MAX_SYNC_KEY_LENGTH }

private func decodeExternal<Sample>(
  _ table: MinuteChunkTable<Sample>, _ chunks: [ExternalChunk]
) throws -> [TelemetryMinuteKey: [Sample]] {
  var minutes: [TelemetryMinuteKey: [Sample]] = [:]
  for chunk in chunks {
    if chunk.boardId.map(isWireKey) == false { throw ChunkFormatError(description: "invalid board id") }
    guard chunk.codecVersion == table.codecVersion else {
      throw ChunkFormatError(description: "unknown codec version \(chunk.codecVersion)")
    }
    guard (0...MAX_SYNC_WIRE_MS).contains(chunk.minuteStartMs), telemetryMinuteStart(chunk.minuteStartMs) == chunk.minuteStartMs else {
      throw ChunkFormatError(description: "invalid minute \(chunk.minuteStartMs)")
    }
    guard chunk.payload.count <= MAX_MERGED_CHUNK_BYTES else {
      throw ChunkFormatError(description: "oversized minute \(chunk.minuteStartMs)")
    }
    let samples = try table.decode(chunk.payload)
    guard samples.allSatisfy({ telemetryMinuteStart(table.atMs($0)) == chunk.minuteStartMs }) else {
      throw ChunkFormatError(description: "sample outside minute \(chunk.minuteStartMs)")
    }
    if !samples.isEmpty {
      minutes[TelemetryMinuteKey(boardId: chunk.boardId, minuteStartMs: chunk.minuteStartMs), default: []] += samples
    }
  }
  return minutes
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `mergeExternalBatchImpl`
private func mergeExternalBatch(
  _ db: Database, _ received: DecodedExternalBatch, epoch: String, nowMs: Int64, isRecording: () -> Bool
) throws -> ExternalChunkIngestResult {
  if isRecording() { return .deferred }
  if let refused = try refuseExternalBatch(db, batchId: received.batchId, epoch: epoch, nowMs: nowMs) { return refused }
  try recordExternalBatches(db, [received.batchId], .committed, nowMs: nowMs)
  let batch = received.withoutPrivacyZones(try enabledPrivacyZones(db))
  for boardId in Set((Array(batch.telemetry.keys) + batch.rideTrack.keys).compactMap(\.boardId)) { try ensureBoard(db, boardId) }
  for key in batch.telemetry.keys { try materializeTelemetry(db, key) }
  for key in batch.rideTrack.keys { try packRideTrackMinute(db, key) }
  let changedMinutes =
    try batch.telemetry.filter { try mergeMinute(db, telemetryChunks, $0, $1, merge: mergeTelemetrySamples) }.map(\.key.minuteStartMs)
    + batch.rideTrack.filter { try mergeMinute(db, rideTrackChunks, $0, $1, merge: mergeRideTrackFixes) }.map(\.key.minuteStartMs)
  if let fromMs = changedMinutes.min(), let lastMinuteMs = changedMinutes.max() {
    try widenRideSummariesRange(db, fromMs: fromMs, toMs: lastMinuteMs + TELEMETRY_BUCKET_SIZE_MS, nowMs: nowMs)
  }
  var changed = !changedMinutes.isEmpty
  for marker in batch.markers {
    try db.execute(sql: """
      INSERT INTO telemetry_markers (occurred_at_ms, elapsed_realtime_ms, type, board_id, message, gap_ms)
      SELECT :occurredAtMs, :elapsedRealtimeMs, :type, :boardId, :message, :gapMs
      WHERE NOT EXISTS (SELECT 1 FROM telemetry_markers WHERE occurred_at_ms = :occurredAtMs AND type = :type
        AND board_id IS :boardId AND message IS :message AND gap_ms IS :gapMs)
      """, arguments: [
        "occurredAtMs": marker.occurredAtMs, "elapsedRealtimeMs": marker.elapsedRealtimeMs, "type": marker.type,
        "boardId": marker.boardId, "message": marker.message, "gapMs": marker.gapMs,
      ])
    if db.changesCount > 0 { changed = true }
  }
  if let boardState = batch.boardState, try mergeBoardState(db, boardState, nowMs: nowMs) { changed = true }
  return .committed(changed: changed)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `materializeTelemetry`
func materializeTelemetry(_ db: Database, _ key: TelemetryMinuteKey) throws {
  let nextMinuteMs = key.minuteStartMs + TELEMETRY_BUCKET_SIZE_MS
  guard let first = try Row.fetchOne(
    db, sql: "SELECT captured_at_ms, flags FROM telemetry_frames WHERE captured_at_ms >= ? AND board_id IS ? ORDER BY captured_at_ms, id LIMIT 1",
    arguments: [key.minuteStartMs, key.boardId]) else { return }
  let firstAtMs: Int64 = first[0], firstFlags: Int = first[1]
  if firstAtMs >= nextMinuteMs && firstFlags & TELEMETRY_FLAG_KEYFRAME != 0 { return }
  try sealTelemetryMinute(db, key)
  let beforeMs = try Int64.fetchOne(
    db, sql: "SELECT MIN(captured_at_ms) FROM telemetry_frames WHERE captured_at_ms >= ? AND board_id IS ? AND (flags & 1) != 0",
    arguments: [nextMinuteMs, key.boardId]) ?? Int64.max
  while let nextAtMs = try Int64.fetchOne(
    db, sql: "SELECT MIN(captured_at_ms) FROM telemetry_frames WHERE captured_at_ms >= ? AND captured_at_ms < ? AND board_id IS ?",
    arguments: [nextMinuteMs, beforeMs, key.boardId]) {
    try sealTelemetryMinute(db, TelemetryMinuteKey(boardId: key.boardId, minuteStartMs: telemetryMinuteStart(nextAtMs)))
  }
}

private func mergeMinute<Sample>(
  _ db: Database, _ table: MinuteChunkTable<Sample>, _ key: TelemetryMinuteKey, _ incoming: [Sample],
  merge: (_ stored: [Sample], _ incoming: [Sample]) -> [Sample]
) throws -> Bool {
  let boardKey = try key.boardId.map { try resolveBoardKey(db, $0) }
  let stored = try table.stored(db, boardKey: boardKey, minuteStartMs: key.minuteStartMs)
  let merged = merge(stored, incoming)
  if merged == stored { return false }
  let chunk = try table.verified(key, merged)
  guard chunk.payload.count <= MAX_MERGED_CHUNK_BYTES else {
    throw ChunkFormatError(description: "merged minute \(key.minuteStartMs) is too large")
  }
  try table.write(db, boardKey: boardKey, minuteStartMs: key.minuteStartMs, chunk)
  return true
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/ExternalChunkPersistence.kt `ensureBoard`
func ensureBoard(_ db: Database, _ boardId: String) throws {
  if try Bool.fetchOne(db, sql: "SELECT EXISTS(SELECT 1 FROM boards WHERE id = ?)", arguments: [boardId]) == true { return }
  try SyncSchema.setPullActive(db, 1)
  _ = try resolveBoardKey(db, boardId)
  try SyncSchema.setPullActive(db, 0)
}
