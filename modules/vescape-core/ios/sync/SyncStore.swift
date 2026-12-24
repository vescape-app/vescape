import Foundation
import GRDB

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncBinding`
struct SyncBinding: Equatable {
  let accountId: String
  let serverBaseUrl: String
  let boundAt: Int64
  let replicaId: String
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncPendingSummary`
struct SyncPendingSummary: Equatable {
  let pendingRows: Int
  let pendingBytes: Int64

  static let empty = SyncPendingSummary(pendingRows: 0, pendingBytes: 0)

  static func + (lhs: SyncPendingSummary, rhs: SyncPendingSummary) -> SyncPendingSummary {
    SyncPendingSummary(pendingRows: lhs.pendingRows + rhs.pendingRows, pendingBytes: lhs.pendingBytes + rhs.pendingBytes)
  }

  static func - (lhs: SyncPendingSummary, rhs: SyncPendingSummary) -> SyncPendingSummary {
    SyncPendingSummary(pendingRows: lhs.pendingRows - rhs.pendingRows, pendingBytes: lhs.pendingBytes - rhs.pendingBytes)
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncTierPending`
struct SyncTierPending: Equatable {
  let byTier: [SyncTier: SyncPendingSummary]
  let diagnosticEvents: SyncPendingSummary

  static let empty = SyncTierPending(byTier: [:], diagnosticEvents: .empty)

  func summary(_ tiers: Set<SyncTier>) -> SyncPendingSummary {
    tiers.reduce(SyncPendingSummary.empty) { total, tier in total + (byTier[tier] ?? .empty) }
  }

  func riderSummary(_ tiers: Set<SyncTier>) -> SyncPendingSummary {
    let all = summary(tiers)
    return tiers.contains(SyncTable.diagnosticEvents.tier) ? all - diagnosticEvents : all
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncBindResult`
struct SyncBindResult: Equatable {
  let binding: SyncBinding
  let resetOccurred: Bool
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncStore.kt `SyncStore`
final class SyncStore {
  private static let syncWifiOnlyKey = "syncWifiOnly"
  private static let syncRidesEnabledKey = "syncRidesEnabled"
  private static let syncPlacesEnabledKey = "syncPlacesEnabled"
  private static let syncOffKey = "syncOff"
  private static let unfinishedRidesPullSql = "SELECT 1 FROM sync_pull_cursors WHERE tier = 'rides' AND has_more = 1"
  private static let ridesActionTargetsSql = RIDES_SYNC_ACTION_TARGETS.map { "'\($0)'" }.joined(separator: ", ")
  private static let placesActionTargetsSql = PLACES_SYNC_ACTION_TARGETS.map { "'\($0)'" }.joined(separator: ", ")
  private static let localAppSettingsFilterSql =
    SyncActionLog.localOnlyAppSettingPrefixes.map { "key NOT GLOB '\($0)*'" }.joined(separator: " AND ") +
    " AND key NOT IN (\(SyncActionLog.localOnlyAppSettings.sorted().map { "'\($0)'" }.joined(separator: ", ")))"

  private let databaseProvider: () throws -> any DatabaseWriter
  private let fence: DatabaseReplacementFence
  private let tables: [SyncTable]
  private let pullApplier: SyncPullApplier

  init(
    databaseProvider: @escaping () throws -> any DatabaseWriter = { try VescapeDatabase.requirePool() },
    fence: DatabaseReplacementFence = .process,
    tables: [SyncTable] = SyncTable.allCases
  ) {
    self.databaseProvider = databaseProvider
    self.fence = fence
    self.tables = tables
    self.pullApplier = SyncPullApplier(databaseProvider: databaseProvider, fence: fence)
  }

  func fenceTicket() -> Int64 { fence.ticket() }

  func applyPull(_ page: SyncPullPage, fenceTicket: Int64, binding: SyncBinding, nowMs: Int64) throws -> SyncPullResult {
    try pullApplier.apply(page, fenceTicket: fenceTicket, binding: binding, nowMs: nowMs)
  }

  func readBinding() throws -> SyncBinding? {
    try databaseProvider().read { db in try Self.readBinding(db) }
  }

  private static func readBinding(_ db: Database) throws -> SyncBinding? {
    try Row.fetchOne(
      db,
      sql: "SELECT account_id, server_base_url, bound_at, replica_id FROM sync_binding WHERE id = 1"
    ).map { row in
      SyncBinding(accountId: row[0], serverBaseUrl: row[1], boundAt: row[2], replicaId: row[3])
    }
  }

  func bindAccount(accountId: String, serverBaseUrl: String, nowMs: Int64) throws -> SyncBindResult {
    let normalizedOrigin = serverBaseUrl.hasSuffix("/") ? String(serverBaseUrl.dropLast()) : serverBaseUrl
    return try databaseProvider().write { db in
      let existing = try Self.readBinding(db)
      if let existing, existing.accountId == accountId && existing.serverBaseUrl == normalizedOrigin {
        return SyncBindResult(binding: existing, resetOccurred: false)
      }
      let resetOccurred = existing != nil
      if let existing {
        let resetSql = existing.accountId == accountId
          ? SyncSchema.restoreResetSql
          : SyncSchema.accountSwitchResetSql
        for sql in resetSql { try db.execute(sql: sql) }
      }
      let replicaId = UUID().uuidString.lowercased()
      try db.execute(
        sql: "INSERT OR REPLACE INTO sync_binding (id, account_id, server_base_url, bound_at, replica_id) VALUES (1, ?, ?, ?, ?)",
        arguments: [accountId, normalizedOrigin, nowMs, replicaId]
      )
      return SyncBindResult(
        binding: SyncBinding(accountId: accountId, serverBaseUrl: normalizedOrigin, boundAt: nowMs, replicaId: replicaId),
        resetOccurred: resetOccurred
      )
    }
  }

  func clearBindingAndCursors() throws {
    try databaseProvider().write { db in
      for sql in SyncSchema.accountSwitchResetSql { try db.execute(sql: sql) }
    }
  }

  func readSyncWifiOnly() throws -> Bool {
    try readFlag(Self.syncWifiOnlyKey)
  }

  func writeSyncWifiOnly(_ enabled: Bool, nowMs: Int64) throws {
    try writeFlag(Self.syncWifiOnlyKey, enabled: enabled, nowMs: nowMs)
  }

  func readSyncEnabled() throws -> Bool {
    try !readFlag(Self.syncOffKey)
  }

  func writeSyncEnabled(_ enabled: Bool, nowMs: Int64) throws {
    try writeFlag(Self.syncOffKey, enabled: !enabled, nowMs: nowMs)
  }

  func readSyncRidesEnabled() throws -> Bool {
    try readFlag(Self.syncRidesEnabledKey)
  }

  func writeSyncRidesEnabled(_ enabled: Bool, nowMs: Int64) throws {
    try writeFlag(Self.syncRidesEnabledKey, enabled: enabled, nowMs: nowMs)
  }

  func readSyncPlacesEnabled() throws -> Bool {
    try readFlag(Self.syncPlacesEnabledKey)
  }

  func writeSyncPlacesEnabled(_ enabled: Bool, nowMs: Int64) throws {
    try writeFlag(Self.syncPlacesEnabledKey, enabled: enabled, nowMs: nowMs)
  }

  private func readFlag(_ key: String) throws -> Bool {
    try databaseProvider().read { db in
      guard let raw = try String.fetchOne(
        db,
        sql: "SELECT value_json FROM app_settings WHERE key = ?",
        arguments: [key]
      ) else { return false }
      return raw.trimmingCharacters(in: .whitespacesAndNewlines) == "true"
    }
  }

  private func writeFlag(_ key: String, enabled: Bool, nowMs: Int64) throws {
    try databaseProvider().write { db in try Self.putFlag(db, key, enabled: enabled, nowMs: nowMs) }
  }

  private static func putFlag(_ db: Database, _ key: String, enabled: Bool, nowMs: Int64) throws {
    try db.execute(
      sql: "INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)",
      arguments: [key, enabled ? "true" : "false", nowMs]
    )
  }

  func prepareServerCopyDelete(_ scope: SyncDeleteScope, nowMs: Int64) throws {
    let tables = SyncTable.allCases
      .filter { $0 != .deleteActions && scope.tiers.contains($0.tier) }
      .map(\.cursorName)
    let sql = SyncSchema.uploadAgainSql(tables: Set(tables), pullTiers: Set(scope.tiers.map(\.wire)))
    try databaseProvider().write { db in
      if scope.tiers.contains(.rides) { try Self.putFlag(db, Self.syncRidesEnabledKey, enabled: false, nowMs: nowMs) }
      if scope.tiers.contains(.places) { try Self.putFlag(db, Self.syncPlacesEnabledKey, enabled: false, nowMs: nowMs) }
      if scope == .all {
        try Self.putFlag(db, Self.syncOffKey, enabled: true, nowMs: nowMs)
        try db.execute(sql: SyncSchema.forgetLastSyncedSql)
      }
      for statement in sql { try db.execute(sql: statement) }
    }
  }

  func readLastSyncedAtMs() throws -> Int64? {
    try databaseProvider().read { db in
      try String.fetchOne(
        db,
        sql: "SELECT value_json FROM app_settings WHERE key = ?",
        arguments: [SyncSchema.lastSyncedAtKey]
      ).flatMap { Int64($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
    }
  }

  func writeLastSyncedAtMs(_ atMs: Int64) throws {
    try databaseProvider().write { db in
      try db.execute(
        sql: "INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)",
        arguments: [SyncSchema.lastSyncedAtKey, String(atMs), atMs]
      )
    }
  }

  func readPullCursor(_ tier: SyncTier) throws -> Int64 {
    try databaseProvider().read { db in
      guard let row = try Row.fetchOne(
        db, sql: "SELECT after_seq, readable FROM sync_pull_cursors WHERE tier = ?", arguments: [tier.wire]
      ) else { return 0 }
      let readable = Set((row["readable"] as String).components(separatedBy: ","))
      return readable.isSuperset(of: syncPullReadable(tier)) ? row["after_seq"] : 0
    }
  }

  func readCursor(_ table: SyncTable) throws -> Int64 {
    try databaseProvider().read { db in
      try readCursors(db)[table.cursorName] ?? 0
    }
  }

  func readActionCursor(_ tier: SyncTier) throws -> Int64 {
    try databaseProvider().read { db in
      try readCursors(db)[tier.actionCursorName] ?? 0
    }
  }

  func pendingByTier() throws -> SyncTierPending {
    try databaseProvider().read { db in
      let cursors = try readCursors(db)
      var byTier: [SyncTier: SyncPendingSummary] = [:]
      var diagnosticEvents = SyncPendingSummary.empty
      for table in tables {
        if table == .deleteActions {
          for tier in SyncTier.allCases {
            byTier[tier] = (byTier[tier] ?? .empty) + (try countPendingActions(db, cursors: cursors, tiers: [tier]))
          }
        } else {
          let summary = try countPending(db, table: table, cursor: cursors[table.cursorName] ?? 0)
          byTier[table.tier] = (byTier[table.tier] ?? .empty) + summary
          if table == .diagnosticEvents { diagnosticEvents = summary }
        }
      }
      return SyncTierPending(byTier: byTier, diagnosticEvents: diagnosticEvents)
    }
  }

  func pendingSummary(_ tiers: Set<SyncTier> = SyncTier.all) throws -> SyncPendingSummary {
    try pendingByTier().summary(tiers)
  }

  func pendingCount(_ tiers: Set<SyncTier> = SyncTier.all) throws -> Int {
    try pendingSummary(tiers).pendingRows
  }

  func readPending(rowCap: Int, tiers: Set<SyncTier>) throws -> SyncPendingSnapshot {
    let ticket = fence.ticket()
    var skippedAdvances: [SyncTable: Int64] = [:]
    let groups: [SyncPendingTable] = try databaseProvider().read { db in
      let cursors = try readCursors(db)
      let serverChunkBase = try Int64.fetchOne(db, sql: SyncSchema.chunkBaseSql).map { $0 == 1 }
      let sendsBase = serverChunkBase == true
      let chunksHeld = try serverChunkBase == nil || sendsBase && exists(db, Self.unfinishedRidesPullSql)
      var remaining = rowCap
      var result: [SyncPendingTable] = []
      for table in tables {
        if remaining <= 0 { break }
        if table == .deleteActions {
          let rows = try readPendingActions(db, cursors: cursors, tiers: tiers, limit: remaining)
          if !rows.isEmpty {
            result.append(SyncPendingTable(table: table, rows: rows))
            remaining -= rows.count
          }
          continue
        }
        if !tiers.contains(table.tier) || chunksHeld && SyncSchema.minuteChunkTables.contains(table.cursorName) { continue }
        let cursor = cursors[table.cursorName] ?? 0
        let rows = try readPendingRows(db, table: table, cursor: cursor, limit: remaining, sendsBase: sendsBase)
        if !rows.isEmpty {
          result.append(SyncPendingTable(table: table, rows: rows))
          remaining -= rows.count
        } else if let skipped = try maxSkippedCursor(db, table: table, cursor: cursor), skipped > cursor {
          skippedAdvances[table] = skipped
        }
      }
      return result
    }
    return SyncPendingSnapshot(fenceTicket: ticket, tiers: tiers, tables: groups, skippedAdvances: skippedAdvances)
  }

  func commitPush(fenceTicket: Int64, tiers: Set<SyncTier>, push: SyncPushCommit) throws -> Bool {
    if push.advances.isEmpty { return true }
    let committed = try fence.write(ticket: fenceTicket) { () throws -> Bool in
      try databaseProvider().write { db in
        for (table, cursor) in push.advances {
          if table != .deleteActions {
            try advanceCursor(db, cursorName: table.cursorName, cursor: cursor)
            continue
          }
          for tier in tiers {
            try advanceCursor(db, cursorName: tier.actionCursorName, cursor: cursor)
            try db.execute(
              sql: "DELETE FROM sync_actions WHERE id <= ? AND target != 'telemetryRange' AND \(actionTierFilter(tier))",
              arguments: [cursor]
            )
          }
        }
        try markSynced(db, push.syncedChunks)
        if let supported = push.chunkBase { try db.execute(sql: SyncSchema.writeChunkBaseSql(supported)) }
      }
      return true
    }
    return committed ?? false
  }

  func markChunkBaseUnsupported(fenceTicket: Int64) throws -> Bool {
    try fence.write(ticket: fenceTicket) { () throws -> Bool in
      try databaseProvider().write { try $0.execute(sql: SyncSchema.writeChunkBaseSql(false)) }
      return true
    } ?? false
  }

  private func markSynced(_ db: Database, _ chunks: [SyncUploadedChunk]) throws {
    if chunks.isEmpty { return }
    try SyncSchema.setPullActive(db, 1)
    for chunk in chunks {
      try db.execute(
        sql: "UPDATE \(chunk.key.table.cursorName) SET base_updated_at = ? WHERE id = ? AND base_updated_at IS ?",
        arguments: [chunk.updatedAt, chunk.rowId, chunk.baseUpdatedAt]
      )
    }
    try SyncSchema.setPullActive(db, 0)
  }

  private func exists(_ db: Database, _ sql: String) throws -> Bool { try Row.fetchOne(db, sql: sql) != nil }

  private func advanceCursor(_ db: Database, cursorName: String, cursor: Int64) throws {
    try db.execute(
      sql: """
        INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES (?, ?)
        ON CONFLICT(table_name) DO UPDATE SET uploaded_seq = MAX(uploaded_seq, excluded.uploaded_seq)
        """,
      arguments: [cursorName, cursor]
    )
  }

  private func readCursors(_ db: Database) throws -> [String: Int64] {
    var cursors: [String: Int64] = [:]
    let rows = try Row.fetchAll(db, sql: "SELECT table_name, uploaded_seq FROM sync_cursors")
    for row in rows {
      let name: String = row[0]
      cursors[name] = row[1]
    }
    return cursors
  }

  private func actionTierFilter(_ tier: SyncTier) -> String {
    switch tier {
    case .core: return "target NOT IN (\(Self.ridesActionTargetsSql), \(Self.placesActionTargetsSql))"
    case .rides: return "target IN (\(Self.ridesActionTargetsSql))"
    case .places: return "target IN (\(Self.placesActionTargetsSql))"
    }
  }

  private func countPendingActions(_ db: Database, cursors: [String: Int64], tiers: Set<SyncTier>) throws -> SyncPendingSummary {
    let lanes = SyncTier.allCases.filter { tiers.contains($0) }
    if lanes.isEmpty { return .empty }
    let sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(target) + COALESCE(LENGTH(board_id), 0) + COALESCE(LENGTH(entity_id), 0) + 96), 0) " +
      "FROM sync_actions WHERE (\(actionLaneSql(lanes))) AND (target != 'telemetryRange' OR start_ms <= MIN(end_ms, deleted_at))"
    let arguments = StatementArguments(lanes.map { cursors[$0.actionCursorName] ?? 0 })
    guard let row = try Row.fetchOne(db, sql: sql, arguments: arguments) else { return .empty }
    return SyncPendingSummary(pendingRows: row[0], pendingBytes: row[1])
  }

  private func readPendingActions(
    _ db: Database,
    cursors: [String: Int64],
    tiers: Set<SyncTier>,
    limit: Int
  ) throws -> [SyncPendingRow] {
    let lanes = SyncTier.allCases.filter { tiers.contains($0) }
    if lanes.isEmpty { return [] }
    let sql = "SELECT id, target, board_id, entity_id, scope, start_ms, end_ms, deleted_at " +
      "FROM sync_actions WHERE (\(actionLaneSql(lanes))) AND (target != 'telemetryRange' OR start_ms <= MIN(end_ms, deleted_at)) ORDER BY id ASC LIMIT ?"
    var values: [(any DatabaseValueConvertible)?] = lanes.map { cursors[$0.actionCursorName] ?? 0 }
    values.append(limit)
    let rows = try Row.fetchAll(db, sql: sql, arguments: StatementArguments(values))
    return try rows.map { row in
      let target: String = row[1]
      let deletedAt: Int64 = row[7]
      let rawEndMs: Int64? = row[6]
      let boundedEndMs = (target == "telemetryRange" && rawEndMs != nil) ? min(rawEndMs!, deletedAt) : rawEndMs
      let json = try SyncWire.deleteAction(.init(
        target: target,
        boardId: row[2],
        entityId: row[3],
        scope: row[4],
        startMs: row[5],
        endMs: boundedEndMs,
        deletedAt: deletedAt
      ))
      return SyncPendingRow(cursor: row[0], json: json)
    }
  }

  private func actionLaneSql(_ lanes: [SyncTier]) -> String {
    lanes.map { "(id > ? AND \(actionTierFilter($0)))" }.joined(separator: " OR ")
  }

  private func countPending(_ db: Database, table: SyncTable, cursor: Int64) throws -> SyncPendingSummary {
    let sql: String
    switch table {
    case .appSettings:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(key) + LENGTH(value_json) + 48), 0) FROM app_settings " +
        "WHERE sync_seq > ? AND \(Self.localAppSettingsFilterSql)"
    case .boards:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(name) + COALESCE(LENGTH(ble_id), 0) + 96), 0) FROM boards WHERE sync_seq > ?"
    case .boardSettings:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(key) + LENGTH(value_json) + 64), 0) FROM board_settings WHERE sync_seq > ?"
    case .boardWarnings:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(kind) + LENGTH(payload_json) + 128), 0) FROM board_warnings WHERE sync_seq > ?"
    case .alerts:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(id) + LENGTH(spec) + 192), 0) FROM alerts WHERE sync_seq > ?"
    case .tuneProfiles:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(board_id) + LENGTH(fields_json) + 160), 0) FROM tune_profiles WHERE sync_seq > ?"
    case .places:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(name) + LENGTH(icon) + 160), 0) FROM places WHERE sync_seq > ?"
    case .favorites:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + COALESCE(LENGTH(name), 0) + 256), 0) FROM favorites WHERE sync_seq > ?"
    case .boardConfigSchemas:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(schema_hash) + LENGTH(raw_xml) + 64), 0) FROM board_config_schemas WHERE sync_seq > ?"
    case .boardConfigRevisions:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(uuid) + LENGTH(changes_json) + ((LENGTH(raw_config) * 4) / 3) + 192), 0) FROM board_config_revisions WHERE id > ? AND pulled = 0"
    case .accessories:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(name) + LENGTH(capabilities_json) + 160), 0) FROM accessories WHERE sync_seq > ?"
    case .accessoryBrakeLight:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 112), 0) FROM accessory_brake_light WHERE sync_seq > ?"
    case .accessoryCapabilitySettings:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 112), 0) FROM accessory_capability_settings WHERE sync_seq > ?"
    case .accessoryGroundClearance:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 144), 0) FROM accessory_ground_clearance WHERE sync_seq > ?"
    case .telemetryChunks, .rideTrackChunks:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(b.id) + ((LENGTH(c.payload) * 4) / 3) + 192), 0) " +
        "FROM \(table.cursorName) c INNER JOIN boards b ON b.key = c.board_key WHERE c.sync_seq > ? AND \(SyncSchema.dirtyChunkSql("c"))"
    case .rideTrackPoints:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(b.id) + 160), 0) " +
        "FROM ride_track_points p INNER JOIN boards b ON b.key = p.board_key WHERE p.id > ? AND p.pulled = 0"
    case .telemetryMinuteBuckets:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + COALESCE(LENGTH(route_preview), 0) + 512), 0) " +
        "FROM telemetry_minute_buckets WHERE sync_seq > ? AND board_id != ''"
    case .telemetryMarkers:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(type) + COALESCE(LENGTH(board_id), 0) + COALESCE(LENGTH(message), 0) + 128), 0) " +
        "FROM telemetry_markers WHERE id > ? AND pulled = 0"
    case .diagnosticEvents:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(event_name) + COALESCE(LENGTH(operation), 0) + COALESCE(LENGTH(phase), 0) + " +
        "COALESCE(LENGTH(board_id), 0) + COALESCE(LENGTH(message), 0) + LENGTH(properties_json) + 160), 0) " +
        "FROM diagnostic_events WHERE id > ?"
    case .vescFaultOccurrences:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(board_id) + 160), 0) FROM vesc_fault_occurrences WHERE sync_seq > ?"
    case .vescFaultCaptures:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(occurrence_id) + LENGTH(board_id) + 144), 0) FROM vesc_fault_captures WHERE sync_seq > ?"
    case .vescFaultCaptureSamples:
      sql = "SELECT COUNT(*), COALESCE(SUM(LENGTH(occurrence_id) + 256), 0) FROM vesc_fault_capture_samples WHERE id > ? AND pulled = 0"
    case .deleteActions:
      return .empty
    }
    guard let row = try Row.fetchOne(db, sql: sql, arguments: [cursor]) else { return .empty }
    return SyncPendingSummary(pendingRows: row[0], pendingBytes: row[1])
  }

  private func readPendingRows(
    _ db: Database, table: SyncTable, cursor: Int64, limit: Int, sendsBase: Bool
  ) throws -> [SyncPendingRow] {
    switch table {
    case .appSettings:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, key, value_json, updated_at FROM app_settings " +
          "WHERE sync_seq > ? AND \(Self.localAppSettingsFilterSql) " +
          "ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let key: String = row[1]
        if SyncActionLog.isLocalOnlyAppSetting(key) { return nil }
        let json = try SyncWire.appSetting(.init(key: key, valueJson: row[2], updatedAt: row[3]))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boards:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, id, name, ble_id, created_at, updated_at, deleted_at FROM boards WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.board(.init(
          id: row[1],
          name: row[2],
          bleId: row[3],
          createdAt: row[4],
          updatedAt: row[5],
          deletedAt: row[6]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boardSettings:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, board_id, key, value_json, updated_at FROM board_settings WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.boardSetting(.init(
          boardId: row[1],
          key: row[2],
          valueJson: row[3],
          updatedAt: row[4]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boardWarnings:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, board_id, kind, severity, first_detected_at, last_detected_at, payload_json, updated_at FROM board_warnings WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.boardWarning(.init(
          boardId: row[1],
          kind: row[2],
          severity: row[3],
          firstDetectedAt: row[4],
          lastDetectedAt: row[5],
          payloadJson: row[6],
          updatedAt: row[7]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .alerts:
      return try fetchRows(
        db,
        sql: """
          SELECT sync_seq, board_id, id, control_id, threshold, threshold_max, threshold_kind, config_field_id,
            threshold_offset, threshold_max_offset, enabled, spec, repeat_every_seconds, created_at, updated_at
          FROM alerts WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let enabledInt: Int64 = row[10]
        let json = try SyncWire.alert(.init(
          boardId: row[1],
          id: row[2],
          controlId: row[3],
          threshold: row[4],
          thresholdMax: row[5],
          thresholdKind: row[6],
          configFieldId: row[7],
          thresholdOffset: row[8],
          thresholdMaxOffset: row[9],
          enabled: enabledInt != 0,
          spec: row[11],
          repeatEverySeconds: row[12],
          createdAt: row[13],
          updatedAt: row[14]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .tuneProfiles:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, id, board_id, refloat_base_version, name, icon, color, fields_json, created_at, updated_at FROM tune_profiles WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.tuneProfile(.init(
          id: row[1],
          boardId: row[2],
          refloatBaseVersion: row[3],
          name: row[4],
          icon: row[5],
          color: row[6],
          fieldsJson: row[7],
          createdAt: row[8],
          updatedAt: row[9]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .places:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at FROM places WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let enabledInt: Int64 = row[7]
        let json = try SyncWire.place(.init(
          id: row[1],
          preset: row[2],
          name: row[3],
          icon: row[4],
          centerLatitudeE7: row[5],
          centerLongitudeE7: row[6],
          privacyZoneEnabled: enabledInt != 0,
          privacyRadiusMeters: row[8],
          createdAt: row[9],
          updatedAt: row[10]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .favorites:
      return try fetchRows(
        db,
        sql: """
          SELECT sync_seq, id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count,
            distance_cm, moving_duration_ms, avg_speed_centi_kmh, max_speed_centi_kmh, battery_used_wh_milli
          FROM favorites WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.favorite(.init(
          id: row[1],
          boardId: row[2],
          name: row[3],
          startMs: row[4],
          endMs: row[5],
          createdAt: row[6],
          updatedAt: row[7],
          sampleCount: row[8],
          gpsPointCount: row[9],
          distanceCm: row[10],
          movingDurationMs: row[11],
          avgSpeedCentiKmh: row[12],
          maxSpeedCentiKmh: row[13],
          batteryUsedWhMilli: row[14]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boardConfigSchemas:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, schema_hash, raw_xml, created_at FROM board_config_schemas WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.boardConfigSchema(.init(
          schemaHash: row[1],
          rawXml: row[2],
          createdAt: row[3]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .boardConfigRevisions:
      return try fetchRows(
        db,
        sql: """
          SELECT id, uuid, board_id, refloat_version, schema_hash, package_signature, raw_config, source,
            changes_json, tune_profile_id, created_at
          FROM board_config_revisions WHERE id > ? AND pulled = 0 ORDER BY id ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.boardConfigRevision(.init(
          uuid: row[1],
          boardId: row[2],
          refloatVersion: row[3],
          schemaHash: row[4],
          packageSignature: row[5],
          rawConfig: row[6],
          source: row[7],
          changesJson: row[8],
          tuneProfileId: row[9],
          createdAt: row[10]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .accessories:
      return try fetchRows(
        db,
        sql: """
          SELECT sync_seq, accessory_id, name, firmware_version, protocol_version, device_id, capabilities_json,
            enrolled_at, last_connected_at, updated_at
          FROM accessories WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.accessory(.init(
          accessoryId: row[1],
          name: row[2],
          firmwareVersion: row[3],
          protocolVersion: row[4],
          deviceId: row[5],
          capabilitiesJson: row[6],
          enrolledAt: row[7],
          lastConnectedAt: row[8],
          updatedAt: row[9]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .accessoryBrakeLight:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, accessory_id, capability_id, sensitivity, parked, updated_at FROM accessory_brake_light WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.accessoryBrakeLight(.init(
          accessoryId: row[1],
          capabilityId: row[2],
          sensitivity: row[3],
          parked: row[4],
          updatedAt: row[5]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .accessoryCapabilitySettings:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, accessory_id, capability_id, enabled, sampling_rate_hz, updated_at FROM accessory_capability_settings WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let enabledInt: Int64 = row[3]
        let json = try SyncWire.accessoryCapabilitySettings(.init(
          accessoryId: row[1],
          capabilityId: row[2],
          enabled: enabledInt != 0,
          samplingRateHz: row[4],
          updatedAt: row[5]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .accessoryGroundClearance:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, accessory_id, capability_id, near_cm, far_cm, direction, strength_percent, updated_at FROM accessory_ground_clearance WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.accessoryGroundClearance(.init(
          accessoryId: row[1],
          capabilityId: row[2],
          nearCm: row[3],
          farCm: row[4],
          direction: row[5],
          strengthPercent: row[6],
          updatedAt: row[7]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .telemetryChunks, .rideTrackChunks:
      return try fetchRows(
        db,
        sql: """
          SELECT c.sync_seq, b.id, c.minute_start_ms, c.codec_version, c.sample_count, c.first_at_ms, c.last_at_ms,
            c.payload, c.updated_at, c.base_updated_at, c.id
          FROM \(table.cursorName) c INNER JOIN boards b ON b.key = c.board_key
          WHERE c.sync_seq > ? AND \(SyncSchema.dirtyChunkSql("c")) ORDER BY c.sync_seq ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let chunk = SyncMinuteChunk(
          boardId: row[1],
          minuteStartMs: row[2],
          codecVersion: row[3],
          sampleCount: row[4],
          firstAtMs: row[5],
          lastAtMs: row[6],
          payload: row[7],
          updatedAt: row[8],
          baseUpdatedAt: row[9]
        )
        return SyncPendingRow(
          cursor: row[0],
          json: try SyncWire.minuteChunk(table, chunk, sendsBase: sendsBase),
          chunk: !sendsBase ? nil : SyncUploadedChunk(
            key: SyncChunkKey(table: table, boardId: chunk.boardId, minuteStartMs: chunk.minuteStartMs),
            rowId: row[10], updatedAt: chunk.updatedAt, baseUpdatedAt: chunk.baseUpdatedAt
          )
        )
      }
    case .rideTrackPoints:
      return try fetchRows(
        db,
        sql: """
          SELECT p.id, b.id, p.fix_at_ms, p.latitude_e7, p.longitude_e7, p.accuracy_cm, p.gps_speed_centi_mps,
            p.bearing_centi_deg, p.altitude_cm
          FROM ride_track_points p INNER JOIN boards b ON b.key = p.board_key
          WHERE p.id > ? AND p.pulled = 0 ORDER BY p.id ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.rideTrackPoint(.init(
          boardId: row[1],
          fixAtMs: row[2],
          latitudeE7: row[3],
          longitudeE7: row[4],
          accuracyCm: row[5],
          gpsSpeedCentiMps: row[6],
          bearingCentiDeg: row[7],
          altitudeCm: row[8]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .telemetryMinuteBuckets:
      return try fetchRows(
        db,
        sql: """
          SELECT sync_seq, board_id, bucket_start_ms, updated_at, sample_count, first_sample_at_ms, last_sample_at_ms,
            sum_abs_speed_centi_kmh, moving_speed_sample_count, sum_moving_abs_speed_centi_kmh, max_abs_speed_centi_kmh,
            min_battery_voltage_mv, max_motor_current_abs_ma, max_battery_current_abs_ma, battery_used_wh_milli,
            battery_regen_wh_milli, max_duty_abs_permille, first_odometer_cm, last_odometer_cm, gps_point_count,
            precise_gps_point_count, gps_distance_cm, max_gps_speed_centi_mps, max_temp_mosfet_deci_c,
            max_temp_motor_deci_c, first_latitude_e7, first_longitude_e7, first_moving_at_ms, last_moving_at_ms,
            route_preview
          FROM telemetry_minute_buckets WHERE sync_seq > ? AND board_id != '' ORDER BY sync_seq ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.telemetryMinuteBucket(.init(
          boardId: row[1],
          bucketStartMs: row[2],
          updatedAt: row[3],
          sampleCount: row[4],
          firstSampleAtMs: row[5],
          lastSampleAtMs: row[6],
          sumAbsSpeedCentiKmh: row[7],
          movingSpeedSampleCount: row[8],
          sumMovingAbsSpeedCentiKmh: row[9],
          maxAbsSpeedCentiKmh: row[10],
          minBatteryVoltageMv: row[11],
          maxMotorCurrentAbsMa: row[12],
          maxBatteryCurrentAbsMa: row[13],
          batteryUsedWhMilli: row[14],
          batteryRegenWhMilli: row[15],
          maxDutyAbsPermille: row[16],
          firstOdometerCm: row[17],
          lastOdometerCm: row[18],
          gpsPointCount: row[19],
          preciseGpsPointCount: row[20],
          gpsDistanceCm: row[21],
          maxGpsSpeedCentiMps: row[22],
          maxTempMosfetDeciC: row[23],
          maxTempMotorDeciC: row[24],
          firstLatitudeE7: row[25],
          firstLongitudeE7: row[26],
          firstMovingAtMs: row[27],
          lastMovingAtMs: row[28],
          routePreview: row[29]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .telemetryMarkers:
      return try fetchRows(
        db,
        sql: "SELECT id, occurred_at_ms, elapsed_realtime_ms, type, board_id, message, gap_ms FROM telemetry_markers WHERE id > ? AND pulled = 0 ORDER BY id ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.telemetryMarker(.init(
          occurredAtMs: row[1],
          elapsedRealtimeMs: row[2],
          type: row[3],
          boardId: row[4],
          message: row[5],
          gapMs: row[6]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .diagnosticEvents:
      return try fetchRows(
        db,
        sql: "SELECT id, occurred_at_ms, elapsed_realtime_ms, event_name, operation, phase, board_id, message, properties_json FROM diagnostic_events WHERE id > ? ORDER BY id ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.diagnosticEvent(.init(
          occurredAtMs: row[1],
          elapsedRealtimeMs: row[2],
          eventName: row[3],
          operation: row[4],
          phase: row[5],
          boardId: row[6],
          message: row[7],
          propertiesJson: row[8]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .vescFaultOccurrences:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, id, board_id, code, occurred_at, last_observed_at, cleared_at, dismissed, updated_at FROM vesc_fault_occurrences WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let dismissedInt: Int64 = row[7]
        let json = try SyncWire.vescFaultOccurrence(.init(
          id: row[1],
          boardId: row[2],
          code: row[3],
          occurredAtMs: row[4],
          lastObservedAtMs: row[5],
          clearedAtMs: row[6],
          dismissed: dismissedInt != 0,
          updatedAt: row[8]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .vescFaultCaptures:
      return try fetchRows(
        db,
        sql: "SELECT sync_seq, occurrence_id, board_id, started_at, opened_at, sample_count, updated_at FROM vesc_fault_captures WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.vescFaultCapture(.init(
          occurrenceId: row[1],
          boardId: row[2],
          startedAtMs: row[3],
          openedAtMs: row[4],
          sampleCount: row[5],
          updatedAt: row[6]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .vescFaultCaptureSamples:
      return try fetchRows(
        db,
        sql: """
          SELECT id, occurrence_id, captured_at, speed, duty_cycle, erpm, battery_voltage, battery_current,
            motor_current, temp_mosfet, temp_motor, pitch, roll, balance_pitch, adc1, adc2, state
          FROM vesc_fault_capture_samples WHERE id > ? AND pulled = 0 ORDER BY id ASC LIMIT ?
          """,
        cursor: cursor,
        limit: limit
      ) { row in
        let json = try SyncWire.vescFaultCaptureSample(.init(
          occurrenceId: row[1],
          capturedAtMs: row[2],
          speed: row[3],
          dutyCycle: row[4],
          erpm: row[5],
          batteryVoltage: row[6],
          batteryCurrent: row[7],
          motorCurrent: row[8],
          tempMosfet: row[9],
          tempMotor: row[10],
          pitch: row[11],
          roll: row[12],
          balancePitch: row[13],
          adc1: row[14],
          adc2: row[15],
          state: row[16]
        ))
        return SyncPendingRow(cursor: row[0], json: json)
      }
    case .deleteActions:
      return []
    }
  }

  private func maxSkippedCursor(_ db: Database, table: SyncTable, cursor: Int64) throws -> Int64? {
    let sql: String
    switch table {
    case .appSettings:
      sql = "SELECT MAX(sync_seq) FROM app_settings WHERE sync_seq > ?"
    case .telemetryChunks, .rideTrackChunks:
      sql = "SELECT MAX(sync_seq) FROM \(table.cursorName) WHERE sync_seq > ?"
    case .rideTrackPoints:
      sql = "SELECT MAX(id) FROM ride_track_points WHERE id > ?"
    case .boardConfigRevisions:
      sql = "SELECT MAX(id) FROM board_config_revisions WHERE id > ?"
    case .telemetryMarkers:
      sql = "SELECT MAX(id) FROM telemetry_markers WHERE id > ?"
    case .vescFaultCaptureSamples:
      sql = "SELECT MAX(id) FROM vesc_fault_capture_samples WHERE id > ?"
    case .telemetryMinuteBuckets:
      sql = "SELECT MAX(sync_seq) FROM telemetry_minute_buckets WHERE sync_seq > ?"
    default:
      return nil
    }
    return try Int64.fetchOne(db, sql: sql, arguments: [cursor])
  }

  private func fetchRows(
    _ db: Database,
    sql: String,
    cursor: Int64,
    limit: Int,
    mapper: (Row) throws -> SyncPendingRow?
  ) throws -> [SyncPendingRow] {
    let rows = try Row.fetchAll(db, sql: sql, arguments: [cursor, limit])
    return try rows.compactMap(mapper)
  }
}
