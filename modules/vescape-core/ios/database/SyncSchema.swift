import GRDB

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `SyncSchema`
enum SyncSchema {
  static let globalSequence = "global"
  static let pullActive = "pull_active"
  static let chunkBase = "chunk_base"
  static let lastSyncedAtKey = "syncLastSyncedAtMs"

  private static let v59TriggerStampedTables = [
    "accessories",
    "accessory_brake_light",
    "accessory_capability_settings",
    "alerts",
    "board_warnings",
    "boards",
    "telemetry_chunks",
    "telemetry_minute_buckets",
    "vesc_fault_captures",
    "vesc_fault_occurrences",
  ]

  static let triggerStampedTables = (v59TriggerStampedTables + ["ride_track_chunks"]).sorted()

  static let writerStampedTables = [
    "accessory_ground_clearance",
    "app_settings",
    "board_settings",
    "favorites",
    "places",
    "tune_profiles",
  ]

  private static let v59WriterStampedTables = [
    "accessory_ground_clearance",
    "app_settings",
    "board_settings",
    "favorites",
    "privacy_zones",
    "tune_profiles",
  ]

  private static let v59MutableTables = (v59TriggerStampedTables + v59WriterStampedTables).sorted()

  static let mutableTables = (triggerStampedTables + writerStampedTables).sorted()

  static let insertOnlySeqTables = [
    "board_config_schemas",
  ]

  static let pulledFlagTables = [
    "board_config_revisions",
    "ride_track_points",
    "telemetry_markers",
    "vesc_fault_capture_samples",
  ]

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `MINUTE_CHUNK_TABLES`
  static let minuteChunkTables = ["ride_track_chunks", "telemetry_chunks"]

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `dirtyChunkSql`
  static func dirtyChunkSql(_ chunk: String) -> String {
    "\(chunk).sync_seq > 0 AND \(chunk).base_updated_at IS NOT \(chunk).updated_at"
  }

  private static let nowMs = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)"
  private static let currentSeq = "(SELECT value FROM sync_sequences WHERE name = '\(globalSequence)')"
  private static let notPulling = "NOT EXISTS (SELECT 1 FROM sync_sequences WHERE name = '\(pullActive)' AND value = 1)"
  private static let uuidV4 =
    "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || " +
    "substr('89AB', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))"

  static let seedSql = "INSERT OR IGNORE INTO sync_sequences (name, value) VALUES ('\(globalSequence)', 0)"

  static let accountSwitchResetSql = [
    "DELETE FROM sync_binding",
    "DELETE FROM sync_cursors",
    "DELETE FROM sync_pull_cursors",
    "DELETE FROM sync_actions",
    "DELETE FROM app_settings WHERE key IN ('\(lastSyncedAtKey)', 'syncRidesEnabled', 'syncPlacesEnabled', 'syncRidesBannerDismissed')",
    forgetChunkBaseSql,
  ] + withoutTriggers(
    minuteChunkTables.map { "UPDATE \($0) SET base_updated_at = NULL, sync_seq = 0 WHERE base_updated_at IS NOT NULL OR sync_seq != 0" }
  ) + (mutableTables + insertOnlySeqTables).map { table in
    "INSERT OR REPLACE INTO sync_cursors (table_name, uploaded_seq) VALUES ('\(table)', COALESCE((SELECT MAX(sync_seq) FROM \(table)), 0))"
  } + (pulledFlagTables + ["diagnostic_events"]).map { table in
    "INSERT OR REPLACE INTO sync_cursors (table_name, uploaded_seq) VALUES ('\(table)', COALESCE((SELECT MAX(id) FROM \(table)), 0))"
  } + ["UPDATE ride_track_points SET pulled = 1 WHERE pulled = 0"]

  static let forgetChunkBaseSql = "DELETE FROM sync_sequences WHERE name = '\(chunkBase)'"

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `writeChunkBaseSql`
  static func writeChunkBaseSql(_ supported: Bool) -> String {
    supported ? "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('\(chunkBase)', 1)" : forgetChunkBaseSql
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `CHUNK_BASE_SUPPORTED_SQL`
  static let chunkBaseSupportedSql = "SELECT 1 FROM sync_sequences WHERE name = '\(chunkBase)' AND value = 1"

  static let forgetLastSyncedSql = "DELETE FROM app_settings WHERE key = '\(lastSyncedAtKey)'"

  private static let syncedRowTables = Set(mutableTables + insertOnlySeqTables + pulledFlagTables)

  static let restoreResetSql = [
    "DELETE FROM sync_binding",
    "DELETE FROM sync_cursors",
    "DELETE FROM sync_pull_cursors",
    "DELETE FROM sync_actions",
    forgetLastSyncedSql,
    forgetChunkBaseSql,
  ] + adoptPulledRowsSql(syncedRowTables)

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `uploadAgainSql`
  static func uploadAgainSql(tables: Set<String>, pullTiers: Set<String>) -> [String] {
    [
      "DELETE FROM sync_cursors WHERE table_name IN (\(quoted(tables)))",
      "DELETE FROM sync_pull_cursors WHERE tier IN (\(quoted(pullTiers)))",
    ] + adoptPulledRowsSql(tables)
  }

  private static func quoted(_ names: Set<String>) -> String {
    names.sorted().map { "'\($0)'" }.joined(separator: ", ")
  }

  private static func withoutTriggers(_ sql: [String]) -> [String] {
    ["INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('\(pullActive)', 1)"] + sql
      + ["INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('\(pullActive)', 0)"]
  }

  private static func adoptPulledRowsSql(_ tables: Set<String>) -> [String] {
    var sql: [String] = []
    for table in mutableTables + insertOnlySeqTables where tables.contains(table) {
      sql.append("UPDATE \(table) SET sync_seq = \(currentSeq) + rowid WHERE sync_seq = 0")
      sql.append("UPDATE sync_sequences SET value = value + COALESCE((SELECT MAX(rowid) FROM \(table)), 0) WHERE name = '\(globalSequence)'")
    }
    for table in minuteChunkTables where tables.contains(table) {
      sql.append("UPDATE \(table) SET base_updated_at = NULL WHERE base_updated_at IS NOT NULL")
    }
    for table in pulledFlagTables where tables.contains(table) {
      sql.append("UPDATE \(table) SET pulled = 0 WHERE pulled = 1")
    }
    return [seedSql] + withoutTriggers(sql)
  }

  private static func overlapsDirtyChunkSql(_ action: String) -> String {
    let overlaps = minuteChunkTables.map { table in
      "EXISTS (SELECT 1 FROM \(table) c WHERE \(dirtyChunkSql("c")) AND c.minute_start_ms > \(action).start_ms - 60000 "
        + "AND c.minute_start_ms <= MIN(\(action).end_ms, \(action).deleted_at) AND c.board_key IN "
        + "(SELECT key FROM boards WHERE \(action).scope = 'all' OR id = \(action).board_id))"
    }
    return "(\(overlaps.joined(separator: " OR ")))"
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `PRUNE_DELETED_RANGES_SQL`
  static let pruneDeletedRangesSql =
    "DELETE FROM sync_actions WHERE target = 'telemetryRange' "
      + "AND id <= COALESCE((SELECT uploaded_seq FROM sync_cursors WHERE table_name = 'sync_actions_rides'), 0) "
      + "AND NOT \(overlapsDirtyChunkSql("sync_actions"))"

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `rearmConflictedChunksSql`
  static func rearmConflictedChunksSql(_ table: String) -> (rearm: String, bumpSequence: String) {
    (
      "UPDATE \(table) SET base_updated_at = NULL, sync_seq = \(currentSeq) + rowid WHERE \(dirtyChunkSql(table)) "
        + "AND sync_seq <= COALESCE((SELECT uploaded_seq FROM sync_cursors WHERE table_name = '\(table)'), 0) "
        + "AND minute_start_ms > ? - 60000 AND minute_start_ms <= ? AND board_key IN (SELECT key FROM boards WHERE ? = 'all' OR id = ?)",
      "UPDATE sync_sequences SET value = MAX(value, COALESCE((SELECT MAX(sync_seq) FROM \(table)), 0)) WHERE name = '\(globalSequence)'"
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `V63_SQL`
  static let v63Sql: [String] = [
    "ALTER TABLE ride_track_chunks ADD COLUMN base_updated_at INTEGER",
    "ALTER TABLE telemetry_chunks ADD COLUMN base_updated_at INTEGER",
    "ALTER TABLE sync_pull_cursors ADD COLUMN has_more INTEGER NOT NULL DEFAULT 0",
  ] + withoutTriggers(
    minuteChunkTables.flatMap { table -> [String] in
      let uploaded = "sync_seq <= COALESCE((SELECT uploaded_seq FROM sync_cursors WHERE table_name = '\(table)'), 0)"
      return [
        "UPDATE \(table) SET base_updated_at = updated_at WHERE board_key IS NOT NULL AND \(uploaded) AND EXISTS (SELECT 1 FROM sync_binding)",
        "UPDATE \(table) SET sync_seq = 0 WHERE sync_seq != 0 AND \(uploaded) AND NOT EXISTS (SELECT 1 FROM sync_binding)",
      ]
    }
  )

  static let placesPresetIndexSql =
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_places_preset ON places(preset) WHERE preset IN ('home', 'work')"

  static func setPullActive(_ db: Database, _ value: Int64) throws {
    try db.execute(sql: "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES (?, ?)", arguments: [pullActive, value])
  }

  static func triggersSql(for table: String) -> [String] {
    let insertStamp = "sync_seq = \(currentSeq)" + (triggerStampedTables.contains(table) ? ", updated_at = \(nowMs)" : "")
    let updateStamp = "sync_seq = \(currentSeq)" +
      (triggerStampedTables.contains(table) ? ", updated_at = MAX(\(nowMs), OLD.updated_at + 1)" : "")
    let insertBody = "BEGIN UPDATE sync_sequences SET value = value + 1 WHERE name = '\(globalSequence)'; " +
      "UPDATE \(table) SET \(insertStamp) WHERE rowid = NEW.rowid; END"
    let updateBody = "BEGIN UPDATE sync_sequences SET value = value + 1 WHERE name = '\(globalSequence)'; " +
      "UPDATE \(table) SET \(updateStamp) WHERE rowid = NEW.rowid; END"
    return [
      "DROP TRIGGER IF EXISTS sync_seq_insert_\(table)",
      "CREATE TRIGGER sync_seq_insert_\(table) AFTER INSERT ON \(table) WHEN \(notPulling) \(insertBody)",
      "DROP TRIGGER IF EXISTS sync_seq_update_\(table)",
      "CREATE TRIGGER sync_seq_update_\(table) AFTER UPDATE ON \(table) " +
        "WHEN \(notPulling) AND (NEW.sync_seq IS OLD.sync_seq OR NEW.sync_seq < \(currentSeq)) \(updateBody)",
    ]
  }

  private static func insertOnlyTriggersSql(for tables: [String]) -> [String] {
    tables.flatMap { table -> [String] in
      let body = "BEGIN UPDATE sync_sequences SET value = value + 1 WHERE name = '\(globalSequence)'; " +
        "UPDATE \(table) SET sync_seq = \(currentSeq) WHERE rowid = NEW.rowid; END"
      return [
        "DROP TRIGGER IF EXISTS sync_seq_insert_\(table)",
        "CREATE TRIGGER sync_seq_insert_\(table) AFTER INSERT ON \(table) WHEN \(notPulling) \(body)",
      ]
    }
  }

  static let triggersSql: [String] = mutableTables.flatMap(triggersSql(for:)) + insertOnlyTriggersSql(for: insertOnlySeqTables)

  static let v59Sql: [String] = {
    var sql = [
      "CREATE TABLE IF NOT EXISTS sync_sequences (name TEXT NOT NULL PRIMARY KEY, value INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS sync_cursors (table_name TEXT NOT NULL PRIMARY KEY, uploaded_seq INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS sync_binding (id INTEGER NOT NULL PRIMARY KEY, account_id TEXT NOT NULL, server_base_url TEXT NOT NULL, bound_at INTEGER NOT NULL, replica_id TEXT NOT NULL DEFAULT '')",
      "CREATE TABLE IF NOT EXISTS sync_pull_cursors (tier TEXT NOT NULL PRIMARY KEY, after_seq INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS sync_actions (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, target TEXT NOT NULL, board_id TEXT, entity_id TEXT, scope TEXT, start_ms INTEGER, end_ms INTEGER, deleted_at INTEGER NOT NULL)",
      seedSql,
    ]
    for table in v59MutableTables {
      sql.append("ALTER TABLE \(table) ADD COLUMN sync_seq INTEGER NOT NULL DEFAULT 0")
      let stamped = v59TriggerStampedTables.contains(table)
      if stamped { sql.append("ALTER TABLE \(table) ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0") }
      sql.append("UPDATE \(table) SET sync_seq = \(currentSeq) + rowid" + (stamped ? ", updated_at = \(nowMs)" : ""))
      sql.append("UPDATE sync_sequences SET value = value + COALESCE((SELECT MAX(rowid) FROM \(table)), 0) WHERE name = '\(globalSequence)'")
    }
    for table in insertOnlySeqTables {
      sql.append("ALTER TABLE \(table) ADD COLUMN sync_seq INTEGER NOT NULL DEFAULT 0")
      sql.append("UPDATE \(table) SET sync_seq = \(currentSeq) + rowid")
      sql.append("UPDATE sync_sequences SET value = value + COALESCE((SELECT MAX(rowid) FROM \(table)), 0) WHERE name = '\(globalSequence)'")
    }
    sql.append("ALTER TABLE board_config_revisions ADD COLUMN uuid TEXT NOT NULL DEFAULT ''")
    sql.append("UPDATE board_config_revisions SET uuid = \(uuidV4)")
    sql.append("CREATE UNIQUE INDEX IF NOT EXISTS index_board_config_revisions_uuid ON board_config_revisions(uuid)")
    for table in pulledFlagTables {
      sql.append("ALTER TABLE \(table) ADD COLUMN pulled INTEGER NOT NULL DEFAULT 0")
    }
    return sql + v59MutableTables.flatMap(triggersSql(for:)) + insertOnlyTriggersSql(for: insertOnlySeqTables)
  }()
}
