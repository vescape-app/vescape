/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncSchema.kt `SyncSchema`
enum SyncSchema {
  static let globalSequence = "global"

  static let triggerStampedTables = [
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

  static let writerStampedTables = [
    "accessory_ground_clearance",
    "app_settings",
    "board_settings",
    "favorites",
    "privacy_zones",
    "tune_profiles",
  ]

  static let mutableTables = (triggerStampedTables + writerStampedTables).sorted()

  static let insertOnlySeqTables = [
    "board_config_schemas",
  ]

  private static let nowMs = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)"
  private static let currentSeq = "(SELECT value FROM sync_sequences WHERE name = '\(globalSequence)')"
  private static let uuidV4 =
    "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || " +
    "substr('89AB', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))"

  static let seedSql = "INSERT OR IGNORE INTO sync_sequences (name, value) VALUES ('\(globalSequence)', 0)"

  static let restoreResetSql = [
    "DELETE FROM sync_binding",
    "DELETE FROM sync_cursors",
    "DELETE FROM sync_actions",
  ]

  static let triggersSql: [String] = mutableTables.flatMap { table -> [String] in
    let stamp = "sync_seq = \(currentSeq)" + (triggerStampedTables.contains(table) ? ", updated_at = \(nowMs)" : "")
    let body = "BEGIN UPDATE sync_sequences SET value = value + 1 WHERE name = '\(globalSequence)'; " +
      "UPDATE \(table) SET \(stamp) WHERE rowid = NEW.rowid; END"
    return [
      "CREATE TRIGGER IF NOT EXISTS sync_seq_insert_\(table) AFTER INSERT ON \(table) \(body)",
      "CREATE TRIGGER IF NOT EXISTS sync_seq_update_\(table) AFTER UPDATE ON \(table) " +
        "WHEN NEW.sync_seq IS OLD.sync_seq OR NEW.sync_seq < \(currentSeq) \(body)",
    ]
  } + insertOnlySeqTables.map { table -> String in
    let body = "BEGIN UPDATE sync_sequences SET value = value + 1 WHERE name = '\(globalSequence)'; " +
      "UPDATE \(table) SET sync_seq = \(currentSeq) WHERE rowid = NEW.rowid; END"
    return "CREATE TRIGGER IF NOT EXISTS sync_seq_insert_\(table) AFTER INSERT ON \(table) \(body)"
  }

  static let v59Sql: [String] = {
    var sql = [
      "CREATE TABLE IF NOT EXISTS sync_sequences (name TEXT NOT NULL PRIMARY KEY, value INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS sync_cursors (table_name TEXT NOT NULL PRIMARY KEY, uploaded_seq INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS sync_binding (id INTEGER NOT NULL PRIMARY KEY, account_id TEXT NOT NULL, server_base_url TEXT NOT NULL, bound_at INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS sync_actions (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, target TEXT NOT NULL, board_id TEXT, entity_id TEXT, scope TEXT, start_ms INTEGER, end_ms INTEGER, deleted_at INTEGER NOT NULL)",
      seedSql,
    ]
    for table in mutableTables {
      sql.append("ALTER TABLE \(table) ADD COLUMN sync_seq INTEGER NOT NULL DEFAULT 0")
      let stamped = triggerStampedTables.contains(table)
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
    return sql + triggersSql
  }()
}
