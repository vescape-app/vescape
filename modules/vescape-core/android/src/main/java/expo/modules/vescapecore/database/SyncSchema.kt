package expo.modules.vescapecore.database

import androidx.room.RoomDatabase
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.execSQL

/**
 * @parity /modules/vescape-core/ios/database/SyncSchema.swift `SyncSchema`
 */
internal object SyncSchema {
  const val GLOBAL_SEQUENCE = "global"
  const val PULL_ACTIVE = "pull_active"
  const val LAST_SYNCED_AT_KEY = "syncLastSyncedAtMs"

  private val V59_TRIGGER_STAMPED_TABLES = listOf(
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
  )

  val TRIGGER_STAMPED_TABLES = (V59_TRIGGER_STAMPED_TABLES + "ride_track_chunks").sorted()

  val WRITER_STAMPED_TABLES = listOf(
    "accessory_ground_clearance",
    "app_settings",
    "board_settings",
    "favorites",
    "places",
    "tune_profiles",
  )

  private val V59_WRITER_STAMPED_TABLES = listOf(
    "accessory_ground_clearance",
    "app_settings",
    "board_settings",
    "favorites",
    "privacy_zones",
    "tune_profiles",
  )

  private val V59_MUTABLE_TABLES = (V59_TRIGGER_STAMPED_TABLES + V59_WRITER_STAMPED_TABLES).sorted()

  val MUTABLE_TABLES = (TRIGGER_STAMPED_TABLES + WRITER_STAMPED_TABLES).sorted()

  val INSERT_ONLY_SEQ_TABLES = listOf(
    "board_config_schemas",
  )

  val PULLED_FLAG_TABLES = listOf(
    "board_config_revisions",
    "ride_track_points",
    "telemetry_markers",
    "vesc_fault_capture_samples",
  )

  private const val NOW_MS = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)"
  private const val CURRENT_SEQ = "(SELECT value FROM sync_sequences WHERE name = '$GLOBAL_SEQUENCE')"
  private const val NOT_PULLING = "NOT EXISTS (SELECT 1 FROM sync_sequences WHERE name = '$PULL_ACTIVE' AND value = 1)"
  private const val UUID_V4 =
    "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || " +
      "substr('89AB', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))"

  val SEED_SQL = "INSERT OR IGNORE INTO sync_sequences (name, value) VALUES ('$GLOBAL_SEQUENCE', 0)"

  val ACCOUNT_SWITCH_RESET_SQL = listOf(
    "DELETE FROM sync_binding",
    "DELETE FROM sync_cursors",
    "DELETE FROM sync_pull_cursors",
    "DELETE FROM sync_actions",
    "DELETE FROM app_settings WHERE key IN ('$LAST_SYNCED_AT_KEY', 'syncRidesEnabled', 'syncPlacesEnabled', 'syncRidesBannerDismissed')",
  ) + (MUTABLE_TABLES + INSERT_ONLY_SEQ_TABLES).map { table ->
    "INSERT OR REPLACE INTO sync_cursors (table_name, uploaded_seq) VALUES ('$table', COALESCE((SELECT MAX(sync_seq) FROM $table), 0))"
  } + (PULLED_FLAG_TABLES + "diagnostic_events").map { table ->
    "INSERT OR REPLACE INTO sync_cursors (table_name, uploaded_seq) VALUES ('$table', COALESCE((SELECT MAX(id) FROM $table), 0))"
  } + "UPDATE ride_track_points SET pulled = 1 WHERE pulled = 0"

  const val FORGET_LAST_SYNCED_SQL = "DELETE FROM app_settings WHERE key = '$LAST_SYNCED_AT_KEY'"

  private val SYNCED_ROW_TABLES = (MUTABLE_TABLES + INSERT_ONLY_SEQ_TABLES + PULLED_FLAG_TABLES).toSet()

  val RESTORE_RESET_SQL = listOf(
    "DELETE FROM sync_binding",
    "DELETE FROM sync_cursors",
    "DELETE FROM sync_pull_cursors",
    "DELETE FROM sync_actions",
    FORGET_LAST_SYNCED_SQL,
  ) + adoptPulledRowsSql(SYNCED_ROW_TABLES)

  /**
   * @parity /modules/vescape-core/ios/database/SyncSchema.swift `uploadAgainSql`
   */
  fun uploadAgainSql(tables: Set<String>, pullTiers: Set<String>): List<String> = listOf(
    "DELETE FROM sync_cursors WHERE table_name IN (${quoted(tables)})",
    "DELETE FROM sync_pull_cursors WHERE tier IN (${quoted(pullTiers)})",
  ) + adoptPulledRowsSql(tables)

  private fun quoted(names: Set<String>): String = names.sorted().joinToString(", ") { "'$it'" }

  private fun adoptPulledRowsSql(tables: Set<String>): List<String> = listOf(
    SEED_SQL,
    "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('$PULL_ACTIVE', 1)",
  ) + (MUTABLE_TABLES + INSERT_ONLY_SEQ_TABLES).filter { it in tables }.flatMap { table ->
    listOf(
      "UPDATE $table SET sync_seq = $CURRENT_SEQ + rowid WHERE sync_seq = 0",
      "UPDATE sync_sequences SET value = value + COALESCE((SELECT MAX(rowid) FROM $table), 0) WHERE name = '$GLOBAL_SEQUENCE'",
    )
  } + PULLED_FLAG_TABLES.filter { it in tables }.map { table ->
    "UPDATE $table SET pulled = 0 WHERE pulled = 1"
  } + "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('$PULL_ACTIVE', 0)"

  const val PLACES_PRESET_INDEX_SQL =
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_places_preset ON places(preset) WHERE preset IN ('home', 'work')"

  fun triggersSqlFor(table: String): List<String> {
    val insertStamp = "sync_seq = $CURRENT_SEQ" + if (table in TRIGGER_STAMPED_TABLES) ", updated_at = $NOW_MS" else ""
    val updateStamp = "sync_seq = $CURRENT_SEQ" +
      if (table in TRIGGER_STAMPED_TABLES) ", updated_at = MAX($NOW_MS, OLD.updated_at + 1)" else ""
    val insertBody = "BEGIN UPDATE sync_sequences SET value = value + 1 WHERE name = '$GLOBAL_SEQUENCE'; " +
      "UPDATE $table SET $insertStamp WHERE rowid = NEW.rowid; END"
    val updateBody = "BEGIN UPDATE sync_sequences SET value = value + 1 WHERE name = '$GLOBAL_SEQUENCE'; " +
      "UPDATE $table SET $updateStamp WHERE rowid = NEW.rowid; END"
    return listOf(
      "DROP TRIGGER IF EXISTS sync_seq_insert_$table",
      "CREATE TRIGGER sync_seq_insert_$table AFTER INSERT ON $table WHEN $NOT_PULLING $insertBody",
      "DROP TRIGGER IF EXISTS sync_seq_update_$table",
      "CREATE TRIGGER sync_seq_update_$table AFTER UPDATE ON $table " +
        "WHEN $NOT_PULLING AND (NEW.sync_seq IS OLD.sync_seq OR NEW.sync_seq < $CURRENT_SEQ) $updateBody",
    )
  }

  private fun insertOnlyTriggersSql(tables: List<String>): List<String> = tables.flatMap { table ->
    val body = "BEGIN UPDATE sync_sequences SET value = value + 1 WHERE name = '$GLOBAL_SEQUENCE'; " +
      "UPDATE $table SET sync_seq = $CURRENT_SEQ WHERE rowid = NEW.rowid; END"
    listOf(
      "DROP TRIGGER IF EXISTS sync_seq_insert_$table",
      "CREATE TRIGGER sync_seq_insert_$table AFTER INSERT ON $table WHEN $NOT_PULLING $body",
    )
  }

  val TRIGGERS_SQL: List<String> = MUTABLE_TABLES.flatMap(::triggersSqlFor) + insertOnlyTriggersSql(INSERT_ONLY_SEQ_TABLES)

  val V59_TRIGGERS_SQL: List<String> = V59_MUTABLE_TABLES.flatMap(::triggersSqlFor) + insertOnlyTriggersSql(INSERT_ONLY_SEQ_TABLES)

  val V59_SQL: List<String> = buildList {
    add("CREATE TABLE IF NOT EXISTS sync_sequences (name TEXT NOT NULL PRIMARY KEY, value INTEGER NOT NULL)")
    add("CREATE TABLE IF NOT EXISTS sync_cursors (table_name TEXT NOT NULL PRIMARY KEY, uploaded_seq INTEGER NOT NULL)")
    add("CREATE TABLE IF NOT EXISTS sync_binding (id INTEGER NOT NULL PRIMARY KEY, account_id TEXT NOT NULL, server_base_url TEXT NOT NULL, bound_at INTEGER NOT NULL, replica_id TEXT NOT NULL DEFAULT '')")
    add("CREATE TABLE IF NOT EXISTS sync_pull_cursors (tier TEXT NOT NULL PRIMARY KEY, after_seq INTEGER NOT NULL)")
    add("CREATE TABLE IF NOT EXISTS sync_actions (id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, target TEXT NOT NULL, board_id TEXT, entity_id TEXT, scope TEXT, start_ms INTEGER, end_ms INTEGER, deleted_at INTEGER NOT NULL)")
    add(SEED_SQL)
    for (table in V59_MUTABLE_TABLES) {
      add("ALTER TABLE $table ADD COLUMN sync_seq INTEGER NOT NULL DEFAULT 0")
      val stamped = table in V59_TRIGGER_STAMPED_TABLES
      if (stamped) add("ALTER TABLE $table ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0")
      add("UPDATE $table SET sync_seq = $CURRENT_SEQ + rowid" + if (stamped) ", updated_at = $NOW_MS" else "")
      add("UPDATE sync_sequences SET value = value + COALESCE((SELECT MAX(rowid) FROM $table), 0) WHERE name = '$GLOBAL_SEQUENCE'")
    }
    for (table in INSERT_ONLY_SEQ_TABLES) {
      add("ALTER TABLE $table ADD COLUMN sync_seq INTEGER NOT NULL DEFAULT 0")
      add("UPDATE $table SET sync_seq = $CURRENT_SEQ + rowid")
      add("UPDATE sync_sequences SET value = value + COALESCE((SELECT MAX(rowid) FROM $table), 0) WHERE name = '$GLOBAL_SEQUENCE'")
    }
    add("ALTER TABLE board_config_revisions ADD COLUMN uuid TEXT NOT NULL DEFAULT ''")
    add("UPDATE board_config_revisions SET uuid = $UUID_V4")
    add("CREATE UNIQUE INDEX IF NOT EXISTS index_board_config_revisions_uuid ON board_config_revisions(uuid)")
    for (table in PULLED_FLAG_TABLES) {
      add("ALTER TABLE $table ADD COLUMN pulled INTEGER NOT NULL DEFAULT 0")
    }
    addAll(V59_TRIGGERS_SQL)
  }

  val onCreate = object : RoomDatabase.Callback() {
    override fun onCreate(connection: SQLiteConnection) {
      connection.execSQL("DROP INDEX IF EXISTS idx_places_preset")
      connection.execSQL(PLACES_PRESET_INDEX_SQL)
      connection.execSQL(SEED_SQL)
      TRIGGERS_SQL.forEach(connection::execSQL)
    }
  }
}
