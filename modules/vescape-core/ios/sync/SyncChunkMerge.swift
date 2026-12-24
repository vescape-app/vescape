import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncChunkMerge.kt `MAX_MERGED_CHUNK_BYTES`
let MAX_MERGED_CHUNK_BYTES = 700 * 1024

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncChunkMerge.kt `SyncPulledChunk`
struct SyncPulledChunk {
  let boardId: String
  let boardKey: Int64
  let minuteStartMs: Int64
  let codecVersion: Int64
  let sampleCount: Int64
  let firstAtMs: Int64
  let lastAtMs: Int64
  let payload: Data
  let updatedAt: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncChunkMerge.kt `SyncChunkMerge`
final class SyncChunkMerge {
  private struct LocalChunk {
    let id: Int64
    let codecVersion: Int64
    let updatedAt: Int64
    let baseUpdatedAt: Int64?
    let dirty: Bool
  }

  private struct DeletedRange {
    let allBoards: Bool
    let boardId: String?
    let range: TelemetryTimeRange
  }

  private let db: Database
  private let merges: Bool
  private let pageDeletes: [SyncPullDelete]
  private var deletedRanges: [DeletedRange]?

  init(db: Database, merges: Bool, pageDeletes: [SyncPullDelete]) {
    self.db = db
    self.merges = merges
    self.pageDeletes = pageDeletes
  }

  func writePulled(_ table: SyncTable, _ pulled: SyncPulledChunk) throws -> Bool {
    let sqlTable = table.cursorName
    if merges && table == .telemetryChunks { try sealBuffered(pulled) }
    let local = try localChunk(sqlTable, pulled)
    let dirty = merges ? local.flatMap { $0.dirty ? $0 : nil } : nil
    let clockDecides = !merges || local?.baseUpdatedAt == nil
    if dirty == nil, clockDecides, let local, pulled.updatedAt < local.updatedAt { return false }
    let deleted = merges ? try deletedIn(pulled) : []
    if dirty == nil && deleted.isEmpty { return try store(sqlTable, pulled) }
    if table == .telemetryChunks {
      return try merge(telemetryChunks, sqlTable, pulled, dirty, deleted, union: mergeTelemetrySamples)
    } else {
      return try merge(rideTrackChunks, sqlTable, pulled, dirty, deleted, union: unionRideTrackFixes)
    }
  }

  func rearmConflicted(_ delete: SyncPullDelete, startMs: Int64, endMs: Int64) throws {
    for table in SyncSchema.minuteChunkTables {
      let sql = SyncSchema.rearmConflictedChunksSql(table)
      try db.execute(sql: sql.rearm, arguments: [startMs, endMs, delete.scope ?? "", delete.boardId])
      try db.execute(sql: sql.bumpSequence)
    }
  }

  func remember(_ delete: SyncPullDelete) throws {
    try db.execute(sql: """
      INSERT INTO sync_actions (id, target, board_id, scope, start_ms, end_ms, deleted_at)
      SELECT MIN(0, COALESCE((SELECT MIN(id) FROM sync_actions), 0)) - 1, 'telemetryRange', ?, ?, ?, ?, ?
      """, arguments: [delete.boardId, delete.scope ?? "", delete.startMs, delete.endMs, delete.deletedAt])
  }

  func withTriggers<T>(_ block: () throws -> T) throws -> T {
    try SyncSchema.setPullActive(db, 0)
    let result = try block()
    try SyncSchema.setPullActive(db, 1)
    return result
  }

  func favoriteRanges() throws -> [TelemetryTimeRange] {
    try Row.fetchAll(db, sql: "SELECT start_ms, end_ms FROM favorites").map {
      expandTelemetryRangeToBuckets(TelemetryTimeRange(startMs: $0[0], endMs: $0[1]))
    }
  }

  private func sealBuffered(_ pulled: SyncPulledChunk) throws {
    try withTriggers {
      do {
        try materializeTelemetry(db, TelemetryMinuteKey(boardId: pulled.boardId, minuteStartMs: pulled.minuteStartMs))
        // intentional-suppression: a minute that cannot be sealed stays buffered and must not stall the pull
      } catch is ChunkFormatError {
        // intentional-suppression: a minute that cannot be sealed stays buffered and must not stall the pull
      } catch is ChunkSealMismatch {}
    }
  }

  private func merge<Sample>(
    _ samples: MinuteChunkTable<Sample>, _ sqlTable: String, _ pulled: SyncPulledChunk, _ dirty: LocalChunk?,
    _ deleted: [TelemetryTimeRange], union: (_ stored: [Sample], _ incoming: [Sample]) -> [Sample]
  ) throws -> Bool {
    let pulledSamples = try readable(samples, pulled.codecVersion, pulled.minuteStartMs) { pulled.payload }
    let localSamples = try dirty.map { chunk in
      try readable(samples, chunk.codecVersion, pulled.minuteStartMs) {
        try Data.fetchOne(db, sql: "SELECT payload FROM \(sqlTable) WHERE id = ?", arguments: [chunk.id])
      }
    } ?? []
    guard let pulledSamples, let localSamples else { return try keepNewest(sqlTable, pulled, dirty) }

    let kept = union(pulledSamples, localSamples).filter { sample in
      !deleted.contains { $0.startMs <= samples.atMs(sample) && samples.atMs(sample) <= $0.endMs }
    }
    if kept == pulledSamples { return try store(sqlTable, pulled) }
    if kept.isEmpty { return try delete(sqlTable, pulled) }
    guard let chunk = try encoded(samples, pulled, kept) else { return false }
    _ = try store(sqlTable, pulled, updatedAt: max(pulled.updatedAt, dirty?.updatedAt ?? 0))
    try withTriggers { try samples.write(db, boardKey: pulled.boardKey, minuteStartMs: pulled.minuteStartMs, chunk) }
    return true
  }

  private func readable<Sample>(
    _ samples: MinuteChunkTable<Sample>, _ codecVersion: Int64, _ minuteStartMs: Int64, payload: () throws -> Data?
  ) throws -> [Sample]? {
    guard codecVersion == Int64(samples.codecVersion), let payload = try payload() else { return nil }
    do {
      let decoded = try samples.decode(payload)
      return decoded.allSatisfy { telemetryMinuteStart(samples.atMs($0)) == minuteStartMs } ? decoded : nil
      // intentional-suppression: an unreadable chunk keeps newest-wins
    } catch is ChunkFormatError {
      return nil
    }
  }

  private func encoded<Sample>(
    _ samples: MinuteChunkTable<Sample>, _ pulled: SyncPulledChunk, _ kept: [Sample]
  ) throws -> EncodedChunk? {
    guard kept.count <= MinuteChunkBlob.maxSamples else { return nil }
    do {
      let chunk = try samples.verified(TelemetryMinuteKey(boardId: pulled.boardId, minuteStartMs: pulled.minuteStartMs), kept)
      return chunk.payload.count <= MAX_MERGED_CHUNK_BYTES ? chunk : nil
      // intentional-suppression: a minute that cannot be merged keeps both versions where they are
    } catch is ChunkFormatError {
      return nil
      // intentional-suppression: a minute that cannot be merged keeps both versions where they are
    } catch is ChunkSealMismatch {
      return nil
    }
  }

  private func keepNewest(_ sqlTable: String, _ pulled: SyncPulledChunk, _ dirty: LocalChunk?) throws -> Bool {
    guard let dirty, pulled.updatedAt < dirty.updatedAt else { return try store(sqlTable, pulled) }
    try db.execute(sql: "UPDATE \(sqlTable) SET base_updated_at = ? WHERE id = ?", arguments: [pulled.updatedAt, dirty.id])
    try withTriggers { try db.execute(sql: "UPDATE \(sqlTable) SET payload = payload WHERE id = ?", arguments: [dirty.id]) }
    return false
  }

  private func store(_ sqlTable: String, _ pulled: SyncPulledChunk, updatedAt: Int64? = nil) throws -> Bool {
    try db.execute(sql: """
      INSERT INTO \(sqlTable) (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload,
        updated_at, base_updated_at, sync_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(board_key, minute_start_ms) DO UPDATE SET codec_version = excluded.codec_version,
        sample_count = excluded.sample_count, first_at_ms = excluded.first_at_ms, last_at_ms = excluded.last_at_ms,
        payload = excluded.payload, updated_at = excluded.updated_at, base_updated_at = excluded.base_updated_at, sync_seq = 0
      """, arguments: [
        pulled.boardKey, pulled.minuteStartMs, pulled.codecVersion, pulled.sampleCount, pulled.firstAtMs, pulled.lastAtMs,
        pulled.payload, updatedAt ?? pulled.updatedAt, pulled.updatedAt,
      ])
    return true
  }

  private func delete(_ sqlTable: String, _ pulled: SyncPulledChunk) throws -> Bool {
    try db.execute(
      sql: "DELETE FROM \(sqlTable) WHERE board_key = ? AND minute_start_ms = ?", arguments: [pulled.boardKey, pulled.minuteStartMs])
    return true
  }

  private func localChunk(_ sqlTable: String, _ pulled: SyncPulledChunk) throws -> LocalChunk? {
    try Row.fetchOne(db, sql: """
      SELECT id, codec_version, updated_at, base_updated_at, \(SyncSchema.dirtyChunkSql(sqlTable)) FROM \(sqlTable)
      WHERE board_key = ? AND minute_start_ms = ?
      """, arguments: [pulled.boardKey, pulled.minuteStartMs]).map {
      LocalChunk(id: $0[0], codecVersion: $0[1], updatedAt: $0[2], baseUpdatedAt: $0[3], dirty: $0[4])
    }
  }

  private func deletedIn(_ pulled: SyncPulledChunk) throws -> [TelemetryTimeRange] {
    let ranges = try deletedRanges ?? loadDeletedRanges()
    deletedRanges = ranges
    return ranges.filter {
      ($0.allBoards || $0.boardId == pulled.boardId)
        && $0.range.startMs < pulled.minuteStartMs + TELEMETRY_BUCKET_SIZE_MS && $0.range.endMs >= pulled.minuteStartMs
    }.map(\.range)
  }

  private func loadDeletedRanges() throws -> [DeletedRange] {
    let stored = try Row.fetchAll(db, sql: """
      SELECT scope, board_id, start_ms, MIN(end_ms, deleted_at) FROM sync_actions
      WHERE target = 'telemetryRange' AND start_ms <= MIN(end_ms, deleted_at)
      """).map { row in
      DeletedRange(allBoards: row[0] as String? == "all", boardId: row[1], range: TelemetryTimeRange(startMs: row[2], endMs: row[3]))
    }
    let paged = pageDeletes.compactMap { delete in
      delete.boundedRange().map { DeletedRange(allBoards: delete.scope == "all", boardId: delete.boardId, range: $0) }
    }
    let known = stored + paged
    if known.isEmpty { return known }
    let favorites = try favoriteRanges()
    return known.flatMap { deleted in
      subtractProtectedTelemetryRanges(deleteRange: deleted.range, protectedRanges: favorites).map {
        DeletedRange(allBoards: deleted.allBoards, boardId: deleted.boardId, range: $0)
      }
    }
  }
}

extension SyncPullDelete {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncChunkMerge.kt `boundedRange`
  func boundedRange() -> TelemetryTimeRange? {
    guard let startMs, let endMs, startMs <= min(endMs, deletedAt) else { return nil }
    return TelemetryTimeRange(startMs: startMs, endMs: min(endMs, deletedAt))
  }
}
