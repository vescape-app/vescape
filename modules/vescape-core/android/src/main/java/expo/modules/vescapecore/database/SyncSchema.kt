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
  const val CHUNK_BASE = "chunk_base"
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

  /** @parity /modules/vescape-core/ios/database/SyncSchema.swift `minuteChunkTables` */
  val MINUTE_CHUNK_TABLES = listOf("ride_track_chunks", "telemetry_chunks")

  /** @parity /modules/vescape-core/ios/database/SyncSchema.swift `dirtyChunkSql` */
  fun dirtyChunkSql(chunk: String): String = "$chunk.sync_seq > 0 AND $chunk.base_updated_at IS NOT $chunk.updated_at"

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
    FORGET_CHUNK_BASE_SQL,
  ) + withoutTriggers(
    MINUTE_CHUNK_TABLES.map { "UPDATE $it SET base_updated_at = NULL, sync_seq = 0 WHERE base_updated_at IS NOT NULL OR sync_seq != 0" },
  ) + (MUTABLE_TABLES + INSERT_ONLY_SEQ_TABLES).map { table ->
    "INSERT OR REPLACE INTO sync_cursors (table_name, uploaded_seq) VALUES ('$table', COALESCE((SELECT MAX(sync_seq) FROM $table), 0))"
  } + (PULLED_FLAG_TABLES + "diagnostic_events").map { table ->
    "INSERT OR REPLACE INTO sync_cursors (table_name, uploaded_seq) VALUES ('$table', COALESCE((SELECT MAX(id) FROM $table), 0))"
  } + "UPDATE ride_track_points SET pulled = 1 WHERE pulled = 0"

  const val FORGET_CHUNK_BASE_SQL = "DELETE FROM sync_sequences WHERE name = '$CHUNK_BASE'"

  /** @parity /modules/vescape-core/ios/database/SyncSchema.swift `writeChunkBaseSql` */
  fun writeChunkBaseSql(supported: Boolean): String =
    if (supported) "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('$CHUNK_BASE', 1)" else FORGET_CHUNK_BASE_SQL

  /** @parity /modules/vescape-core/ios/database/SyncSchema.swift `chunkBaseSupportedSql` */
  const val CHUNK_BASE_SUPPORTED_SQL = "SELECT 1 FROM sync_sequences WHERE name = '$CHUNK_BASE' AND value = 1"

  const val FORGET_LAST_SYNCED_SQL = "DELETE FROM app_settings WHERE key = '$LAST_SYNCED_AT_KEY'"

  private val SYNCED_ROW_TABLES = (MUTABLE_TABLES + INSERT_ONLY_SEQ_TABLES + PULLED_FLAG_TABLES).toSet()

  val RESTORE_RESET_SQL = listOf(
    "DELETE FROM sync_binding",
    "DELETE FROM sync_cursors",
    "DELETE FROM sync_pull_cursors",
    "DELETE FROM sync_actions",
    FORGET_LAST_SYNCED_SQL,
    FORGET_CHUNK_BASE_SQL,
  ) + adoptPulledRowsSql(SYNCED_ROW_TABLES)

  /**
   * @parity /modules/vescape-core/ios/database/SyncSchema.swift `uploadAgainSql`
   */
  fun uploadAgainSql(tables: Set<String>, pullTiers: Set<String>): List<String> = listOf(
    "DELETE FROM sync_cursors WHERE table_name IN (${quoted(tables)})",
    "DELETE FROM sync_pull_cursors WHERE tier IN (${quoted(pullTiers)})",
  ) + adoptPulledRowsSql(tables)

  private fun quoted(names: Set<String>): String = names.sorted().joinToString(", ") { "'$it'" }

  private fun withoutTriggers(sql: List<String>): List<String> =
    listOf("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('$PULL_ACTIVE', 1)") + sql +
      "INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('$PULL_ACTIVE', 0)"

  private fun adoptPulledRowsSql(tables: Set<String>): List<String> = listOf(SEED_SQL) + withoutTriggers(
    (MUTABLE_TABLES + INSERT_ONLY_SEQ_TABLES).filter { it in tables }.flatMap { table ->
      listOf(
        "UPDATE $table SET sync_seq = $CURRENT_SEQ + rowid WHERE sync_seq = 0",
        "UPDATE sync_sequences SET value = value + COALESCE((SELECT MAX(rowid) FROM $table), 0) WHERE name = '$GLOBAL_SEQUENCE'",
      )
    } + MINUTE_CHUNK_TABLES.filter { it in tables }.map { table ->
      "UPDATE $table SET base_updated_at = NULL WHERE base_updated_at IS NOT NULL"
    } + PULLED_FLAG_TABLES.filter { it in tables }.map { table ->
      "UPDATE $table SET pulled = 0 WHERE pulled = 1"
    },
  )

  private fun overlapsDirtyChunkSql(action: String): String = MINUTE_CHUNK_TABLES.joinToString(" OR ", "(", ")") { table ->
    "EXISTS (SELECT 1 FROM $table c WHERE ${dirtyChunkSql("c")} AND c.minute_start_ms > $action.start_ms - 60000 " +
      "AND c.minute_start_ms <= MIN($action.end_ms, $action.deleted_at) AND c.board_key IN " +
      "(SELECT key FROM boards WHERE $action.scope = 'all' OR id = $action.board_id))"
  }

  /** @parity /modules/vescape-core/ios/database/SyncSchema.swift `pruneDeletedRangesSql` */
  val PRUNE_DELETED_RANGES_SQL =
    "DELETE FROM sync_actions WHERE target = 'telemetryRange' " +
      "AND id <= COALESCE((SELECT uploaded_seq FROM sync_cursors WHERE table_name = 'sync_actions_rides'), 0) " +
      "AND NOT ${overlapsDirtyChunkSql("sync_actions")}"

  /** @parity /modules/vescape-core/ios/database/SyncSchema.swift `rearmConflictedChunksSql` */
  fun rearmConflictedChunksSql(table: String): Pair<String, String> = Pair(
    "UPDATE $table SET base_updated_at = NULL, sync_seq = $CURRENT_SEQ + rowid WHERE ${dirtyChunkSql(table)} " +
      "AND sync_seq <= COALESCE((SELECT uploaded_seq FROM sync_cursors WHERE table_name = '$table'), 0) " +
      "AND minute_start_ms > ? - 60000 AND minute_start_ms <= ? AND board_key IN (SELECT key FROM boards WHERE ? = 'all' OR id = ?)",
    "UPDATE sync_sequences SET value = MAX(value, COALESCE((SELECT MAX(sync_seq) FROM $table), 0)) WHERE name = '$GLOBAL_SEQUENCE'",
  )

  /** @parity /modules/vescape-core/ios/database/SyncSchema.swift `v63Sql` */
  val V63_SQL: List<String> = listOf(
    "ALTER TABLE ride_track_chunks ADD COLUMN base_updated_at INTEGER",
    "ALTER TABLE telemetry_chunks ADD COLUMN base_updated_at INTEGER",
    "ALTER TABLE sync_pull_cursors ADD COLUMN has_more INTEGER NOT NULL DEFAULT 0",
  ) + withoutTriggers(
    MINUTE_CHUNK_TABLES.flatMap { table ->
      val uploaded = "sync_seq <= COALESCE((SELECT uploaded_seq FROM sync_cursors WHERE table_name = '$table'), 0)"
      listOf(
        "UPDATE $table SET base_updated_at = updated_at WHERE board_key IS NOT NULL AND $uploaded AND EXISTS (SELECT 1 FROM sync_binding)",
        "UPDATE $table SET sync_seq = 0 WHERE sync_seq != 0 AND $uploaded AND NOT EXISTS (SELECT 1 FROM sync_binding)",
      )
    },
  )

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
