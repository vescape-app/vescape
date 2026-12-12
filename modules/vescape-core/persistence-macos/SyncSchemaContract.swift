import Foundation
import GRDB

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/database/SyncSchemaHostTest.kt
func runSyncSchemaContract() throws {
  let syncState = ["sync_binding", "sync_cursors", "sync_pull_cursors", "sync_actions"]
  let directory = FileManager.default.temporaryDirectory.appendingPathComponent("sync-schema-\(UUID().uuidString)", isDirectory: true)
  try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
  defer { try? FileManager.default.removeItem(at: directory) }
  let url = directory.appendingPathComponent("vescape.sqlite")

  do {
    let pool = try DatabasePool(path: url.path)
    try VescapeDatabase.migrator.migrate(pool)
    try pool.write { db in
      func seq(_ sql: String) throws -> Int64 { try Int64.fetchOne(db, sql: sql) ?? -1 }
      try PersistedBoard(id: "board-a", name: "A", bleId: nil, createdAt: 100, deletedAt: nil).saveBoardRow(db)
      try require(try seq("SELECT sync_seq FROM boards WHERE id='board-a'") == 1, "insert allocates the first sequence")
      try require(try seq("SELECT updated_at FROM boards WHERE id='board-a'") > 0, "trigger stamps updated_at")
      try PersistedBoard(id: "board-a", name: "Renamed", bleId: nil, createdAt: 100, deletedAt: nil).saveBoardRow(db)
      try require(try seq("SELECT sync_seq FROM boards WHERE id='board-a'") == 2, "update allocates the next sequence")

      try db.execute(sql: "INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 7)")
      try db.execute(sql: "INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"imperial\"', 8)")
      try require(try seq("SELECT sync_seq FROM app_settings WHERE key='units'") == 4, "REPLACE re-inserts with a fresh sequence")
      try require(try seq("SELECT updated_at FROM app_settings WHERE key='units'") == 8, "writer-stamped updated_at is left to the writer")

      try db.execute(sql: "INSERT INTO favorites (id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count, distance_cm, moving_duration_ms, max_speed_centi_kmh, avg_speed_centi_kmh, battery_used_wh_milli) VALUES ('fav', 'board-a', 'first', 900, 1100, 105, 106, 1, 0, 200, 100, 2400, 2468, 2)")
      let stale = try seq("SELECT sync_seq FROM favorites WHERE id='fav'")
      try db.execute(sql: "UPDATE favorites SET name = 'second', sync_seq = 0 WHERE id = 'fav'")
      try db.execute(sql: "UPDATE favorites SET name = 'third', sync_seq = ? WHERE id = 'fav'", arguments: [stale])
      try require(try seq("SELECT sync_seq FROM favorites WHERE id='fav'") == 7, "a stale entity write still advances")

      let triggers = try Row.fetchAll(db, sql: "SELECT name, sql FROM sqlite_master WHERE type = 'trigger'")
      try require(!triggers.isEmpty, "sync triggers exist")
      for trigger in triggers {
        let body: String = trigger["sql"]
        try require(body.contains("name = 'pull_active' AND value = 1"), "\(trigger["name"] as String) is guarded")
      }
      try db.execute(sql: "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 1)")
      try db.execute(sql: "UPDATE boards SET name = 'Pulled', sync_seq = 0, updated_at = 5 WHERE id = 'board-a'")
      try db.execute(sql: "INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES ('pulled', '1', 6)")
      try require(try seq("SELECT sync_seq FROM boards WHERE id='board-a'") == 0, "pull writes keep the server sequence")
      try require(try seq("SELECT updated_at FROM boards WHERE id='board-a'") == 5, "pull writes keep the server updated_at")
      try require(try seq("SELECT sync_seq FROM app_settings WHERE key='pulled'") == 0, "pull inserts keep the server sequence")
      try db.execute(sql: "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 0)")
      try db.execute(sql: "UPDATE favorites SET name = 'fourth' WHERE id = 'fav'")
      try require(try seq("SELECT sync_seq FROM favorites WHERE id='fav'") == 8, "triggers resume after the pull")

      try db.execute(sql: "INSERT INTO sync_binding (id, account_id, server_base_url, bound_at) VALUES (1, 'acct', 'https://sync', 5)")
      try db.execute(sql: "INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES ('boards', 3)")
      try db.execute(sql: "INSERT INTO sync_pull_cursors (tier, after_seq) VALUES ('core', 4)")
      try db.execute(sql: "INSERT INTO sync_actions (target, scope, board_id, start_ms, end_ms, deleted_at) VALUES ('telemetryRange', 'all', 'board-a', 1, 2, 9)")
    }
    try TelemetryMaintenancePersistence(writer: pool).clear(protectedRanges: [])
    try pool.read { db in
      for table in syncState {
        try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM \(table)") == (table == "sync_actions" ? 2 : 1), "Clear History keeps \(table)")
      }
    }
    try pool.close()
  }

  let restored = try VescapeDatabase.openRestoredDatabase(at: url, schemaVersion: VESCAPE_DATABASE_VERSION)
  try restored.read { db in
    for table in syncState {
      try require(try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM \(table)") == 0, "restore empties \(table)")
    }
    try require(try Int64.fetchOne(db, sql: "SELECT value FROM sync_sequences WHERE name='global'") ?? -1 >= 8, "restore never rewinds the sequence")
  }
  try restored.close()
}
