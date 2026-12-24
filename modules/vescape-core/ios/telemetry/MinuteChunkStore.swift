import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `TelemetryMinuteKey`
internal struct TelemetryMinuteKey: Hashable {
  let boardId: String?
  let minuteStartMs: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `ChunkSealMismatch`
internal struct ChunkSealMismatch: Error, CustomStringConvertible {
  let key: TelemetryMinuteKey
  var description: String { "Chunk verification failed for \(key.boardId ?? "unowned") at \(key.minuteStartMs)" }
}

internal func telemetryMinuteStart(_ atMs: Int64) -> Int64 {
  let q = atMs / TELEMETRY_BUCKET_SIZE_MS
  return (atMs % TELEMETRY_BUCKET_SIZE_MS != 0 && atMs < 0 ? q - 1 : q) * TELEMETRY_BUCKET_SIZE_MS
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `chunkSampleOrdinal`
internal func chunkSampleOrdinal(chunkId: Int64, index: Int) -> Int64 {
  let max = Int64(MinuteChunkBlob.maxSamples)
  return -(chunkId * max + (max - 1 - Int64(index)))
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseEntities.kt `MinuteChunkHeader`
internal struct MinuteChunkHeader {
  let id: Int64, boardId: String?, minuteStartMs: Int64, sampleCount: Int, firstAtMs: Int64, lastAtMs: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `EncodedChunk`
internal struct EncodedChunk {
  let codecVersion: Int, sampleCount: Int, firstAtMs: Int64, lastAtMs: Int64, payload: Data
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `MinuteChunkTable`
internal struct MinuteChunkTable<Sample: Equatable> {
  let name: String
  let codecVersion: Int
  let encode: ([Sample]) throws -> Data
  let decode: (Data) throws -> [Sample]
  let atMs: (Sample) -> Int64

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `CHUNK_HEADER_RANGE`
  func headers(_ db: Database, fromMs: Int64, toMs: Int64, boardId: String?, allBoards: Bool) throws -> [MinuteChunkHeader] {
    try Row.fetchAll(db, sql: """
      SELECT c.id, b.id AS board_id, c.minute_start_ms, c.sample_count, c.first_at_ms, c.last_at_ms
      FROM \(name) c LEFT JOIN boards b ON b.key = c.board_key
      WHERE c.minute_start_ms > ? AND c.minute_start_ms <= ? AND c.last_at_ms >= ? AND c.first_at_ms <= ?
        AND (? OR c.board_key IS \(BOARD_KEY_OF_BOARD_ID))
      ORDER BY c.minute_start_ms, c.board_key
      """, arguments: [fromMs > Int64.min + TELEMETRY_BUCKET_SIZE_MS ? fromMs - TELEMETRY_BUCKET_SIZE_MS : Int64.min,
                       toMs, fromMs, toMs, allBoards, boardId, boardId]).map {
      MinuteChunkHeader(id: $0["id"], boardId: $0["board_id"], minuteStartMs: $0["minute_start_ms"],
                        sampleCount: $0["sample_count"], firstAtMs: $0["first_at_ms"], lastAtMs: $0["last_at_ms"])
    }
  }

  func samples(_ db: Database, id: Int64) throws -> [Sample] {
    guard let payload = try Data.fetchOne(db, sql: "SELECT payload FROM \(name) WHERE id = ?", arguments: [id]) else { return [] }
    return try decode(payload)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `stored`
  func stored(_ db: Database, boardKey: Int64?, minuteStartMs: Int64) throws -> [Sample] {
    try id(db, boardKey: boardKey, minuteStartMs: minuteStartMs).map { try samples(db, id: $0) } ?? []
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `readableSamples`
  private func readableSamples(_ db: Database, id: Int64) throws -> [Sample]? {
    do { return try samples(db, id: id) } catch is ChunkFormatError { return nil }
  }

  func id(_ db: Database, boardKey: Int64?, minuteStartMs: Int64) throws -> Int64? {
    try Int64.fetchOne(db, sql: "SELECT id FROM \(name) WHERE board_key IS ? AND minute_start_ms = ?", arguments: [boardKey, minuteStartMs])
  }

  private func encoded(_ samples: [Sample]) throws -> EncodedChunk {
    EncodedChunk(codecVersion: codecVersion, sampleCount: samples.count, firstAtMs: atMs(samples.first!),
                 lastAtMs: atMs(samples.last!), payload: try encode(samples))
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `verified`
  func verified(_ key: TelemetryMinuteKey, _ samples: [Sample]) throws -> EncodedChunk {
    let chunk = try encoded(samples)
    guard try decode(chunk.payload) == samples else { throw ChunkSealMismatch(key: key) }
    return chunk
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `write`
  func write(_ db: Database, boardKey: Int64?, minuteStartMs: Int64, _ chunk: EncodedChunk) throws {
    if let existing = try id(db, boardKey: boardKey, minuteStartMs: minuteStartMs) {
      try update(db, id: existing, chunk)
    } else {
      try db.execute(sql: """
        INSERT INTO \(name) (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """, arguments: [boardKey, minuteStartMs, chunk.codecVersion, chunk.sampleCount, chunk.firstAtMs, chunk.lastAtMs, chunk.payload])
    }
  }

  private func update(_ db: Database, id: Int64, _ chunk: EncodedChunk) throws {
    try db.execute(sql: """
      UPDATE \(name) SET codec_version = ?, sample_count = ?, first_at_ms = ?, last_at_ms = ?, payload = ? WHERE id = ?
      """, arguments: [chunk.codecVersion, chunk.sampleCount, chunk.firstAtMs, chunk.lastAtMs, chunk.payload, id])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `page`
  func page<Element>(
    _ db: Database, fromMs: Int64, toMs: Int64, boardId: String?, allBoards: Bool, afterMs: Int64, afterId: Int64,
    limit: Int, onUnreadable: (MinuteChunkHeader, ChunkFormatError) throws -> Void, row: (_ id: Int64, _ boardId: String?, _ sample: Sample) -> Element
  ) throws -> [Element] {
    var rows: [Element] = []
    var lastMinute: Int64?
    for header in try headers(db, fromMs: max(fromMs, afterMs), toMs: toMs, boardId: boardId, allBoards: allBoards) {
      if rows.count >= limit && header.minuteStartMs != lastMinute { break }
      lastMinute = header.minuteStartMs
      let chunk: [Sample]
      do {
        chunk = try samples(db, id: header.id)
      } catch let failure as ChunkFormatError {
        try onUnreadable(header, failure)
        continue
      }
      for (index, sample) in chunk.enumerated() {
        let t = atMs(sample)
        let id = chunkSampleOrdinal(chunkId: header.id, index: index)
        if t < fromMs || t > toMs || t < afterMs || (t == afterMs && id <= afterId) { continue }
        rows.append(row(id, header.boardId, sample))
      }
    }
    return rows
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `firstAtOrAfter`
  func firstAtOrAfter(_ db: Database, _ fromMs: Int64) throws -> Int64? {
    let minute = telemetryMinuteStart(fromMs)
    let straddling = try headers(db, fromMs: fromMs, toMs: minute + TELEMETRY_BUCKET_SIZE_MS - 1, boardId: nil, allBoards: true)
      .compactMap { header -> Int64? in
        if header.firstAtMs >= fromMs { return header.firstAtMs }
        guard let samples = try readableSamples(db, id: header.id) else { return header.lastAtMs }
        return samples.map(atMs).first { $0 >= fromMs }
      }
    let later = try Int64.fetchOne(db, sql: """
      SELECT MIN(first_at_ms) FROM \(name) WHERE minute_start_ms =
        (SELECT MIN(minute_start_ms) FROM \(name) WHERE minute_start_ms > ?)
      """, arguments: [minute])
    return (straddling + [later].compactMap { $0 }).min()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `contains`
  func contains(_ db: Database, atMs: Int64, boardId: String?) throws -> Bool {
    try headers(db, fromMs: atMs, toMs: atMs, boardId: boardId, allBoards: false).contains { header in
      try (readableSamples(db, id: header.id) ?? []).contains { self.atMs($0) == atMs }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `trim`
  @discardableResult
  func trim(_ db: Database, fromMs: Int64, toMs: Int64, boardId: String?, allBoards: Bool) throws -> Int {
    var removed = 0
    for header in try headers(db, fromMs: fromMs, toMs: toMs, boardId: boardId, allBoards: allBoards) {
      if header.firstAtMs >= fromMs && header.lastAtMs <= toMs {
        try db.execute(sql: "DELETE FROM \(name) WHERE id = ?", arguments: [header.id])
        removed += header.sampleCount
        continue
      }
      guard let samples = try readableSamples(db, id: header.id) else { continue }
      let kept = samples.filter { atMs($0) < fromMs || atMs($0) > toMs }
      removed += samples.count - kept.count
      if kept.isEmpty {
        try db.execute(sql: "DELETE FROM \(name) WHERE id = ?", arguments: [header.id])
      } else if kept.count != samples.count {
        try update(db, id: header.id, try encoded(kept))
      }
    }
    return removed
  }
}

internal func deleteRows(_ db: Database, from table: String, ids: [Int64]) throws {
  for start in stride(from: 0, to: ids.count, by: 500) {
    let batch = ids[start..<min(start + 500, ids.count)]
    try db.execute(sql: "DELETE FROM \(table) WHERE id IN (\(batch.map { _ in "?" }.joined(separator: ",")))",
                   arguments: StatementArguments(Array(batch)))
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `MinuteDrain`
internal struct MinuteDrain {
  let operation: String
  let hasClosed: (_ db: Database, _ beforeMs: Int64) throws -> Bool
  let closed: (_ db: Database, _ beforeMs: Int64) throws -> [TelemetryMinuteKey]
  let seal: (_ db: Database, _ key: TelemetryMinuteKey) throws -> Int
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `MINUTE_DRAINS`
internal let minuteDrains = [
  MinuteDrain(operation: "telemetry_seal", hasClosed: hasClosedTelemetryMinute, closed: closedTelemetryMinutes, seal: sealTelemetryMinute),
  MinuteDrain(operation: "ride_track_pack", hasClosed: hasClosedRideTrackMinute, closed: closedRideTrackMinutes, seal: packRideTrackMinute),
]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `ChunkSealFailure`
internal struct ChunkSealFailure {
  let operation: String
  let key: TelemetryMinuteKey
  let error: Error
}

internal struct MinuteDrainBatch {
  var sealedMinutes = 0
  var failures: [ChunkSealFailure] = []
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `drainMinutesImpl`
internal func drainMinutes(
  _ db: Database, _ drain: MinuteDrain, _ keys: [TelemetryMinuteKey], nowMs: Int64, gapMs: Int64
) throws -> MinuteDrainBatch? {
  if try activeRideStartMs(db, nowMs: nowMs, gapMs: gapMs) != nil { return nil }
  var batch = MinuteDrainBatch()
  for key in keys {
    do {
      if try drain.seal(db, key) > 0 { batch.sealedMinutes += 1 }
    } catch let failure as ChunkSealMismatch {
      batch.failures.append(ChunkSealFailure(operation: drain.operation, key: key, error: failure))
    } catch let failure as ChunkFormatError {
      batch.failures.append(ChunkSealFailure(operation: drain.operation, key: key, error: failure))
    }
  }
  return batch
}

internal let TELEMETRY_SEAL_GRACE_MS: Int64 = 10_000

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `telemetryDrainCutoffMs`
internal func telemetryDrainCutoffMs(_ nowMs: Int64) -> Int64 { telemetryMinuteStart(nowMs - TELEMETRY_SEAL_GRACE_MS) }

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `TELEMETRY_DRAIN_BATCH_MINUTES`
internal let TELEMETRY_DRAIN_BATCH_MINUTES = 30

internal struct TelemetryDrainResult: Equatable {
  let minutes: Int
  let sealedMinutes: Int
  let failures: Int
  let yielded: Bool
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MinuteChunkStore.kt `drainTelemetryBuffer`
@discardableResult
internal func drainTelemetryBuffer(
  _ scope: MaintenanceJobScope,
  gapMs: Int64,
  batch: Int = TELEMETRY_DRAIN_BATCH_MINUTES,
  onFailure: (ChunkSealFailure) -> Void
) throws -> TelemetryDrainResult {
  let beforeMs = telemetryDrainCutoffMs(scope.nowMs())
  let work = try scope.chunk { db in
    try minuteDrains.flatMap { drain in
      let keys = try drain.closed(db, beforeMs)
      return stride(from: 0, to: keys.count, by: batch).map { (drain, Array(keys[$0..<min($0 + batch, keys.count)])) }
    }
  }
  let total = work.reduce(0) { $0 + $1.1.count }
  var sealedMinutes = 0
  var failures = 0
  var done = 0
  for (drain, keys) in work {
    let result = try scope.chunk { try drainMinutes($0, drain, keys, nowMs: scope.nowMs(), gapMs: gapMs) }
    guard let result else {
      return TelemetryDrainResult(minutes: total, sealedMinutes: sealedMinutes, failures: failures, yielded: true)
    }
    sealedMinutes += result.sealedMinutes
    failures += result.failures.count
    result.failures.forEach(onFailure)
    done += keys.count
    scope.progress(done, total)
    scope.committed()
  }
  return TelemetryDrainResult(minutes: total, sealedMinutes: sealedMinutes, failures: failures, yielded: false)
}
