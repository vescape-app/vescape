import Foundation
import GRDB

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullApplier.kt `SyncPullResult`
struct SyncPullResult: Equatable {
  let applied: Bool
  let appliedRows: Int
  let mutatedTables: Set<SyncTable>
  let mutatedSettingKeys: Set<String>

  static let fenced = SyncPullResult(applied: false, appliedRows: 0, mutatedTables: [], mutatedSettingKeys: [])
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullApplier.kt `SyncPullApplier`
final class SyncPullApplier {
  private static let placeholderBoardName = "VESC Board"

  private static let accessoryChildTables: [SyncTable] = [
    .accessoryGroundClearance, .accessoryBrakeLight, .accessoryCapabilitySettings,
  ]

  private static let boardChildTables: [SyncTable] = [.boardSettings, .boardWarnings, .alerts]

  private static let boardLocalTables = ["board_config_values", "board_config_change_notices"]

  private static let minuteChunkTables: Set<SyncTable> = [.telemetryChunks, .rideTrackChunks]

  private static let rideTrackTables: Set<SyncTable> = [.rideTrackChunks, .rideTrackPoints]

  private static let telemetryRangeTables: [SyncTable] = [
    .telemetryChunks, .rideTrackChunks, .rideTrackPoints, .telemetryMinuteBuckets, .telemetryMarkers,
  ]

  private struct TrackMinute: Hashable {
    let boardKey: Int64
    let minuteStartMs: Int64
  }

  private struct DeleteTarget {
    let table: SyncTable
    let boardColumn: String?
    let entityColumn: String
  }

  private static let deleteTargets: [String: DeleteTarget] = [
    "appSetting": DeleteTarget(table: .appSettings, boardColumn: nil, entityColumn: "key"),
    "boardSetting": DeleteTarget(table: .boardSettings, boardColumn: "board_id", entityColumn: "key"),
    "boardWarning": DeleteTarget(table: .boardWarnings, boardColumn: "board_id", entityColumn: "kind"),
    "alert": DeleteTarget(table: .alerts, boardColumn: "board_id", entityColumn: "id"),
    "tuneProfile": DeleteTarget(table: .tuneProfiles, boardColumn: nil, entityColumn: "id"),
    "place": DeleteTarget(table: .places, boardColumn: nil, entityColumn: "id"),
    "favorite": DeleteTarget(table: .favorites, boardColumn: nil, entityColumn: "id"),
    "accessoryGroundClearance": DeleteTarget(table: .accessoryGroundClearance, boardColumn: "accessory_id", entityColumn: "capability_id"),
  ]

  private static let uniquePlacePresets: Set<String> = ["home", "work"]
  private static let customPlacePreset = "custom"
  private static let placeColumns = SYNC_PULL_SPECS_BY_TABLE[.places]!.columns
  private static let placeIdIndex = placeColumns.firstIndex { $0.wire == "id" }!
  private static let placePresetIndex = placeColumns.firstIndex { $0.wire == "preset" }!
  private static let placeUpdatedAtIndex = placeColumns.firstIndex { $0.wire == "updatedAt" }!

  private static let pullSql: [SyncTable: String] =
    Dictionary(uniqueKeysWithValues: SYNC_PULL_SPECS.filter { !minuteChunkTables.contains($0.table) }.map { ($0.table, sql(for: $0)) })

  private let databaseProvider: () throws -> any DatabaseWriter
  private let fence: DatabaseReplacementFence

  init(
    databaseProvider: @escaping () throws -> any DatabaseWriter = { try VescapeDatabase.requirePool() },
    fence: DatabaseReplacementFence = .process
  ) {
    self.databaseProvider = databaseProvider
    self.fence = fence
  }

  func apply(_ page: SyncPullPage, fenceTicket: Int64, binding: SyncBinding, nowMs: Int64) throws -> SyncPullResult {
    let result = try fence.write(ticket: fenceTicket) { () throws -> SyncPullResult in
      try databaseProvider().write { db in
        guard try Self.bindingMatches(db, binding) else { return .fenced }
        try SyncSchema.setPullActive(db, 1)
        let run = PullRun(db: db, nowMs: nowMs, page: page)
        for spec in SYNC_PULL_SPECS {
          for row in page.rows[spec.table] ?? [] {
            try run.writeRow(spec, row)
          }
        }
        try run.dropPackedTrackPoints()
        for delete in page.deletes {
          try run.applyDelete(delete)
        }
        try db.execute(
          sql: """
            INSERT INTO sync_pull_cursors (tier, after_seq, readable, has_more) VALUES (?, ?, ?, ?)
            ON CONFLICT(tier) DO UPDATE SET after_seq = excluded.after_seq, readable = excluded.readable, has_more = excluded.has_more
            """,
          arguments: [page.tier.wire, page.nextSeq, syncPullReadable(page.tier).joined(separator: ","), page.hasMore]
        )
        if page.tier == .rides && !page.hasMore { try db.execute(sql: SyncSchema.pruneDeletedRangesSql) }
        try db.execute(sql: SyncSchema.writeChunkBaseSql(page.chunkBase))
        try SyncSchema.setPullActive(db, 0)
        return SyncPullResult(
          applied: true,
          appliedRows: run.appliedRows,
          mutatedTables: run.mutatedTables,
          mutatedSettingKeys: run.mutatedSettingKeys
        )
      }
    }
    return result ?? .fenced
  }

  private static func bindingMatches(_ db: Database, _ binding: SyncBinding) throws -> Bool {
    guard let row = try Row.fetchOne(db, sql: "SELECT account_id, server_base_url FROM sync_binding WHERE id = 1") else {
      return false
    }
    return row[0] as String == binding.accountId && row[1] as String == binding.serverBaseUrl
  }

  private final class PullRun {
    private let db: Database
    private let nowMs: Int64
    private let merges: Bool
    private let chunks: SyncChunkMerge
    private var boardKeys: [String: Int64] = [:]
    private var trackMinutes: Set<TrackMinute> = []
    private(set) var appliedRows = 0
    private(set) var mutatedTables: Set<SyncTable> = []
    private(set) var mutatedSettingKeys: Set<String> = []

    init(db: Database, nowMs: Int64, page: SyncPullPage) {
      self.db = db
      self.nowMs = nowMs
      merges = page.chunkBase
      chunks = SyncChunkMerge(db: db, merges: page.chunkBase, pageDeletes: page.deletes.filter { $0.target == "telemetryRange" })
    }

    func writeRow(_ spec: SyncPullTableSpec, _ pulledRow: [DatabaseValue]) throws {
      let row = spec.table == .places ? try resolvePlacePreset(pulledRow) : pulledRow
      if spec.table == .appSettings, let key = String.fromDatabaseValue(row[0]), SyncActionLog.isLocalOnlyAppSetting(key) {
        return
      }
      var values: [DatabaseValue] = []
      for (index, column) in spec.columns.enumerated() {
        if column.kind == .boardKey, let boardId = String.fromDatabaseValue(row[index]) {
          values.append(try boardKey(boardId).databaseValue)
        } else {
          values.append(row[index])
        }
      }
      var arguments = spec.columns.indices.filter { spec.columns[$0].pulled }.map { values[$0] }
      if spec.write == .dedupe {
        arguments += spec.keys.compactMap { key in spec.columns.firstIndex { $0.column == key }.map { values[$0] } }
      }
      let changed = SyncPullApplier.minuteChunkTables.contains(spec.table)
        ? try chunks.writePulled(spec.table, pulledChunk(row, values)) ? record([spec.table], 1) : 0
        : try execute([spec.table], SyncPullApplier.pullSql[spec.table]!, arguments)
      if spec.table == .appSettings, changed > 0, let key = String.fromDatabaseValue(row[0]) {
        mutatedSettingKeys.insert(key)
      }
      if SyncPullApplier.rideTrackTables.contains(spec.table), changed > 0,
         let boardKey = Int64.fromDatabaseValue(values[0]), let atMs = Int64.fromDatabaseValue(values[1]) {
        trackMinutes.insert(TrackMinute(boardKey: boardKey, minuteStartMs: telemetryMinuteStart(atMs)))
      }
      if spec.table == .boards, changed > 0, !row[5].isNull, let boardId = String.fromDatabaseValue(row[0]) {
        for table in SyncPullApplier.boardLocalTables {
          try execute([], "DELETE FROM \(table) WHERE board_id = ?", [boardId.databaseValue])
        }
      }
    }

    private func pulledChunk(_ row: [DatabaseValue], _ values: [DatabaseValue]) -> SyncPulledChunk {
      SyncPulledChunk(
        boardId: String.fromDatabaseValue(row[0])!,
        boardKey: Int64.fromDatabaseValue(values[0])!,
        minuteStartMs: Int64.fromDatabaseValue(values[1])!,
        codecVersion: Int64.fromDatabaseValue(values[2])!,
        sampleCount: Int64.fromDatabaseValue(values[3])!,
        firstAtMs: Int64.fromDatabaseValue(values[4])!,
        lastAtMs: Int64.fromDatabaseValue(values[5])!,
        payload: Data.fromDatabaseValue(values[6])!,
        updatedAt: Int64.fromDatabaseValue(values[7])!
      )
    }

    func dropPackedTrackPoints() throws {
      for minute in trackMinutes {
        try counted([.rideTrackPoints]) {
          try dropPackedRideTrackPoints(db, boardKey: minute.boardKey, minuteStartMs: minute.minuteStartMs)
        }
      }
    }

    private func resolvePlacePreset(_ row: [DatabaseValue]) throws -> [DatabaseValue] {
      guard let id = String.fromDatabaseValue(row[SyncPullApplier.placeIdIndex]),
            let preset = String.fromDatabaseValue(row[SyncPullApplier.placePresetIndex]),
            let updatedAt = Int64.fromDatabaseValue(row[SyncPullApplier.placeUpdatedAtIndex]),
            SyncPullApplier.uniquePlacePresets.contains(preset)
      else { return row }
      let localIsNewer = try Bool.fetchOne(
        db,
        sql: "SELECT 1 FROM places WHERE id = ? AND updated_at > ?",
        arguments: [id, updatedAt]
      ) ?? false
      if localIsNewer { return row }
      let newerHolder = try Bool.fetchOne(
        db,
        sql: "SELECT 1 FROM places WHERE preset = ? AND id != ? AND (updated_at > ? OR (updated_at = ? AND id > ?))",
        arguments: [preset, id, updatedAt, updatedAt, id]
      ) ?? false
      if newerHolder {
        var demoted = row
        demoted[SyncPullApplier.placePresetIndex] = SyncPullApplier.customPlacePreset.databaseValue
        return demoted
      }
      try execute(
        [.places],
        "UPDATE places SET preset = ? WHERE preset = ? AND id != ?",
        [SyncPullApplier.customPlacePreset.databaseValue, preset.databaseValue, id.databaseValue]
      )
      return row
    }

    func applyDelete(_ delete: SyncPullDelete) throws {
      switch delete.target {
      case "telemetryRange":
        try deleteTelemetryRange(delete)
      case "board":
        try BoardWarningStore.stampClearances(db, boardId: delete.boardId!, clearedAtMs: min(delete.deletedAt, nowMs))
        for table in SyncPullApplier.boardChildTables {
          try execute(
            [table],
            "DELETE FROM \(table.cursorName) WHERE board_id = ? AND updated_at <= ?",
            [delete.boardId.databaseValue, delete.deletedAt.databaseValue]
          )
        }
        try execute(
          [.boards],
          "UPDATE boards SET deleted_at = CASE WHEN updated_at = 0 THEN ? ELSE COALESCE(deleted_at, ?) END, "
            + "updated_at = MAX(updated_at, ?), sync_seq = 0 WHERE id = ? AND (deleted_at IS NULL OR updated_at = 0)",
          [
            delete.deletedAt.databaseValue, delete.deletedAt.databaseValue, delete.deletedAt.databaseValue,
            delete.boardId.databaseValue,
          ]
        )
        let isTombstoned = try Int.fetchOne(
          db,
          sql: "SELECT 1 FROM boards WHERE id = ? AND deleted_at IS NOT NULL",
          arguments: [delete.boardId]
        ) != nil
        guard isTombstoned else { return }
        for table in SyncPullApplier.boardLocalTables {
          try execute([], "DELETE FROM \(table) WHERE board_id = ?", [delete.boardId.databaseValue])
        }
      case "accessory":
        let removed = try execute(
          [.accessories],
          "DELETE FROM accessories WHERE accessory_id = ? AND updated_at <= ?",
          [delete.entityId.databaseValue, delete.deletedAt.databaseValue]
        )
        guard removed > 0 else { return }
        for table in SyncPullApplier.accessoryChildTables {
          try execute([table], "DELETE FROM \(table.cursorName) WHERE accessory_id = ?", [delete.entityId.databaseValue])
        }
      default:
        if delete.target == "appSetting", let key = delete.entityId, SyncActionLog.isLocalOnlyAppSetting(key) { return }
        guard let target = SyncPullApplier.deleteTargets[delete.target] else { return }
        if target.table == .boardWarnings {
          try BoardWarningStore.stampClearance(
            db, boardId: delete.boardId!, kind: delete.entityId!, clearedAtMs: min(delete.deletedAt, nowMs))
        }
        let boardClause = target.boardColumn.map { "\($0) = ? AND " } ?? ""
        let boardArguments = target.boardColumn == nil ? [] : [delete.boardId.databaseValue]
        let changed = try execute(
          [target.table],
          "DELETE FROM \(target.table.cursorName) WHERE \(boardClause)\(target.entityColumn) = ? AND updated_at <= ?",
          boardArguments + [delete.entityId.databaseValue, delete.deletedAt.databaseValue]
        )
        if target.table == .appSettings, changed > 0, let key = delete.entityId {
          mutatedSettingKeys.insert(key)
        }
      }
    }

    private func deleteTelemetryRange(_ delete: SyncPullDelete) throws {
      guard let deleted = delete.boundedRange() else { return }
      if merges {
        try chunks.rearmConflicted(delete, startMs: deleted.startMs, endMs: deleted.endMs)
        try chunks.remember(delete)
      }
      let ranges = subtractProtectedTelemetryRanges(deleteRange: deleted, protectedRanges: try chunks.favoriteRanges())
      guard !ranges.isEmpty else { return }
      let deleteRanges = { [self] in
        try counted(SyncPullApplier.telemetryRangeTables) {
          _ = try TelemetryMaintenancePersistence.deleteRangesUnlogged(
            db, ranges, boardId: delete.boardId, allBoards: delete.scope == "all"
          )
        }
      }
      _ = try merges ? chunks.withTriggers(deleteRanges) : deleteRanges()
    }

    private func boardKey(_ boardId: String) throws -> Int64 {
      if let key = boardKeys[boardId] { return key }
      try execute(
        [.boards],
        """
        INSERT OR IGNORE INTO boards (id, name, ble_id, created_at, updated_at, deleted_at, sync_seq)
        VALUES (?, '\(SyncPullApplier.placeholderBoardName)', NULL, ?, 0, ?, 0)
        """,
        [boardId.databaseValue, nowMs.databaseValue, nowMs.databaseValue]
      )
      let key = try Int64.fetchOne(db, sql: "SELECT key FROM boards WHERE id = ?", arguments: [boardId]) ?? 0
      boardKeys[boardId] = key
      return key
    }

    @discardableResult
    private func execute(_ tables: [SyncTable], _ sql: String, _ arguments: [DatabaseValue]) throws -> Int {
      try counted(tables) {
        try db.execute(sql: sql, arguments: StatementArguments(arguments))
      }
    }

    @discardableResult
    private func counted(_ tables: [SyncTable], _ block: () throws -> Void) throws -> Int {
      let before = db.totalChangesCount
      try block()
      return record(tables, db.totalChangesCount - before)
    }

    private func record(_ tables: [SyncTable], _ changed: Int) -> Int {
      if changed > 0 {
        appliedRows += changed
        mutatedTables.formUnion(tables)
      }
      return changed
    }
  }

  private static func sql(for spec: SyncPullTableSpec) -> String {
    let table = spec.sqlTable
    let stamp = SyncSchema.pulledFlagTables.contains(table) ? ("pulled", "1") : ("sync_seq", "0")
    let columns = spec.columns.map(\.column).joined(separator: ", ") + ", \(stamp.0)"
    let values = spec.columns.map { $0.pulled ? "?" : "NULL" }.joined(separator: ", ") + ", \(stamp.1)"
    switch spec.write {
    case .upsert:
      let updates = spec.columns.filter { $0.pulled && !spec.keys.contains($0.column) }
        .map { "\($0.column) = \($0.update ?? "excluded.\($0.column)")" }
        .joined(separator: ", ")
      return "INSERT INTO \(table) (\(columns)) VALUES (\(values)) ON CONFLICT(\(spec.keys.joined(separator: ", "))) "
        + "DO UPDATE SET \(updates), sync_seq = 0 WHERE excluded.updated_at >= \(table).updated_at"
    case .ignore:
      return "INSERT OR IGNORE INTO \(table) (\(columns)) VALUES (\(values))"
    case .dedupe:
      return "INSERT INTO \(table) (\(columns)) SELECT \(values) WHERE NOT EXISTS "
        + "(SELECT 1 FROM \(table) WHERE \(spec.keys.map { "\($0) IS ?" }.joined(separator: " AND ")))"
    }
  }
}
