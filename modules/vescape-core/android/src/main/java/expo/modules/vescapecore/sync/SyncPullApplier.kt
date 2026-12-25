package expo.modules.vescapecore.sync

import androidx.annotation.WorkerThread
import androidx.room.PooledConnection
import androidx.room.immediateTransaction
import androidx.room.useWriterConnection
import androidx.sqlite.SQLiteStatement
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.SyncActionLog
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescapeRoomDatabase
import expo.modules.vescapecore.telemetry.subtractProtectedTelemetryRanges
import expo.modules.vescapecore.telemetry.telemetryMinuteStart

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullApplier.swift `SyncPullResult`
 */
internal data class SyncPullResult(
  val applied: Boolean,
  val appliedRows: Int,
  val mutatedTables: Set<SyncTable>,
  val mutatedSettingKeys: Set<String>,
) {
  companion object {
    val FENCED = SyncPullResult(applied = false, appliedRows = 0, mutatedTables = emptySet(), mutatedSettingKeys = emptySet())
  }
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullApplier.swift `SyncPullApplier`
 */
internal class SyncPullApplier(
  private val databaseProvider: () -> VescapeRoomDatabase,
  private val fence: DatabaseReplacementFence = DatabaseReplacementFence.process,
) {
  @WorkerThread
  suspend fun apply(page: SyncPullPage, fenceTicket: Long, binding: SyncBinding, nowMs: Long): SyncPullResult =
    fence.write(fenceTicket) {
      val db = databaseProvider()
      db.useWriterConnection { writer ->
        writer.immediateTransaction {
          if (!bindingMatches(this, binding)) return@immediateTransaction SyncPullResult.FENCED
          setPullActive(this, 1L)
          val run = PullRun(this, db, nowMs, page)
          for (spec in SYNC_PULL_SPECS) {
            page.rows[spec.table]?.forEach { run.writeRow(spec, it) }
          }
          run.dropPackedTrackPoints()
          page.deletes.forEach { run.applyDelete(it) }
          usePrepared(
            "INSERT INTO sync_pull_cursors (tier, after_seq, readable, has_more) VALUES (?, ?, ?, ?) " +
              "ON CONFLICT(tier) DO UPDATE SET after_seq = excluded.after_seq, readable = excluded.readable, has_more = excluded.has_more",
          ) { stmt ->
            stmt.bindText(1, page.tier.wire)
            stmt.bindLong(2, page.nextSeq)
            stmt.bindText(3, syncPullReadable(page.tier).joinToString(","))
            stmt.bindLong(4, if (page.hasMore) 1L else 0L)
            stmt.step()
          }
          if (page.tier == SyncTier.RIDES && !page.hasMore) usePrepared(SyncSchema.PRUNE_DELETED_RANGES_SQL) { it.step() }
          writeChunkBase(this, page.chunkBase)
          setPullActive(this, 0L)
          SyncPullResult(
            applied = true,
            appliedRows = run.appliedRows,
            mutatedTables = run.mutatedTables.toSet(),
            mutatedSettingKeys = run.mutatedSettingKeys.toSet(),
          )
        }
      }
    } ?: SyncPullResult.FENCED

  private suspend fun bindingMatches(conn: PooledConnection, binding: SyncBinding): Boolean =
    conn.usePrepared("SELECT account_id, server_base_url FROM sync_binding WHERE id = 1") { stmt ->
      stmt.step() && stmt.getText(0) == binding.accountId && stmt.getText(1) == binding.serverBaseUrl
    }

  private suspend fun writeChunkBase(conn: PooledConnection, supported: Boolean) {
    conn.usePrepared(SyncSchema.writeChunkBaseSql(supported)) { it.step() }
  }

  private suspend fun setPullActive(conn: PooledConnection, value: Long) {
    conn.usePrepared("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES (?, ?)") { stmt ->
      stmt.bindText(1, SyncSchema.PULL_ACTIVE)
      stmt.bindLong(2, value)
      stmt.step()
    }
  }

  private class PullRun(
    private val conn: PooledConnection,
    private val db: VescapeRoomDatabase,
    private val nowMs: Long,
    private val page: SyncPullPage,
  ) {
    var appliedRows = 0
    val mutatedTables = LinkedHashSet<SyncTable>()
    val mutatedSettingKeys = LinkedHashSet<String>()
    private val boardKeys = HashMap<String, Long>()
    private val trackMinutes = LinkedHashSet<Pair<Long, Long>>()
    private val chunks = SyncChunkMerge(conn, db.vescapeDao(), page.chunkBase, page.deletes.filter { it.target == "telemetryRange" })

    suspend fun writeRow(spec: SyncPullTableSpec, pulledRow: List<Any?>) {
      if (spec.table == SyncTable.APP_SETTINGS && SyncActionLog.isLocalOnlyAppSetting(pulledRow[0] as String)) return
      val row = if (spec.table == SyncTable.PLACES) resolvePlacePreset(pulledRow) else pulledRow
      val values = spec.columns.mapIndexed { index, column ->
        if (column.kind == SyncPullKind.BOARD_KEY) boardKey(row[index] as String) else row[index]
      }
      val bound = spec.columns.indices.filter { spec.columns[it].pulled }.map { values[it] }
      val keyValues = spec.keys.map { key -> values[spec.columns.indexOfFirst { it.column == key }] }
      val changed = if (spec.table in MINUTE_CHUNK_TABLES) {
        if (chunks.writePulled(spec.table, pulledChunk(row[0] as String, values))) record(listOf(spec.table), 1) else 0
      } else execute(listOf(spec.table), SYNC_PULL_SQL.getValue(spec.table), bound + keyValues.takeIf { spec.write == SyncPullWrite.DEDUPE }.orEmpty())
      if (spec.table == SyncTable.APP_SETTINGS && changed > 0) mutatedSettingKeys += row[0] as String
      if (spec.table in RIDE_TRACK_TABLES && changed > 0) {
        trackMinutes += values[0] as Long to telemetryMinuteStart(values[1] as Long)
      }
      if (spec.table == SyncTable.BOARDS && changed > 0 && row[5] != null) {
        val boardId = row[0] as String
        for (table in BOARD_LOCAL_TABLES) {
          execute(emptyList(), "DELETE FROM $table WHERE board_id = ?", listOf(boardId))
        }
      }
    }

    private fun pulledChunk(boardId: String, values: List<Any?>) = SyncPulledChunk(
      boardId = boardId,
      boardKey = values[0] as Long,
      minuteStartMs = values[1] as Long,
      codecVersion = values[2] as Long,
      sampleCount = values[3] as Long,
      firstAtMs = values[4] as Long,
      lastAtMs = values[5] as Long,
      payload = values[6] as ByteArray,
      updatedAt = values[7] as Long,
    )

    suspend fun dropPackedTrackPoints() {
      for ((boardKey, minuteStartMs) in trackMinutes) {
        counted(listOf(SyncTable.RIDE_TRACK_POINTS)) { db.vescapeDao().dropPackedRideTrackPoints(boardKey, minuteStartMs) }
      }
    }

    private suspend fun resolvePlacePreset(row: List<Any?>): List<Any?> {
      val id = row[PLACE_ID_INDEX] as String
      val preset = row[PLACE_PRESET_INDEX] as String
      val updatedAt = row[PLACE_UPDATED_AT_INDEX] as Long
      if (preset !in UNIQUE_PLACE_PRESETS) return row
      val localIsNewer = conn.usePrepared("SELECT 1 FROM places WHERE id = ? AND updated_at > ?") { stmt ->
        stmt.bindText(1, id)
        stmt.bindLong(2, updatedAt)
        stmt.step()
      }
      if (localIsNewer) return row
      val newerHolder = conn.usePrepared(
        "SELECT 1 FROM places WHERE preset = ? AND id != ? AND (updated_at > ? OR (updated_at = ? AND id > ?))",
      ) { stmt ->
        stmt.bindText(1, preset)
        stmt.bindText(2, id)
        stmt.bindLong(3, updatedAt)
        stmt.bindLong(4, updatedAt)
        stmt.bindText(5, id)
        stmt.step()
      }
      if (newerHolder) return row.toMutableList().apply { this[PLACE_PRESET_INDEX] = CUSTOM_PLACE_PRESET }
      execute(
        listOf(SyncTable.PLACES),
        "UPDATE places SET preset = ? WHERE preset = ? AND id != ?",
        listOf(CUSTOM_PLACE_PRESET, preset, id),
      )
      return row
    }

    suspend fun applyDelete(delete: SyncPullDelete) {
      when (delete.target) {
        "telemetryRange" -> deleteTelemetryRange(delete)
        "board" -> {
          db.vescapeDao().stampBoardWarningClearances(delete.boardId!!, minOf(delete.deletedAt, nowMs))
          for (table in BOARD_CHILD_TABLES) {
            execute(listOf(table), "DELETE FROM ${table.cursorName} WHERE board_id = ? AND updated_at <= ?", listOf(delete.boardId, delete.deletedAt))
          }
          execute(
            listOf(SyncTable.BOARDS),
            "UPDATE boards SET deleted_at = CASE WHEN updated_at = 0 THEN ? ELSE COALESCE(deleted_at, ?) END, " +
              "updated_at = MAX(updated_at, ?), sync_seq = 0 WHERE id = ? AND (deleted_at IS NULL OR updated_at = 0)",
            listOf(delete.deletedAt, delete.deletedAt, delete.deletedAt, delete.boardId),
          )
          val isTombstoned = conn.usePrepared("SELECT 1 FROM boards WHERE id = ? AND deleted_at IS NOT NULL") { stmt ->
            stmt.bindText(1, delete.boardId!!)
            stmt.step()
          }
          if (!isTombstoned) return
          for (table in BOARD_LOCAL_TABLES) {
            execute(emptyList(), "DELETE FROM $table WHERE board_id = ?", listOf(delete.boardId))
          }
        }
        "accessory" -> {
          val removed = execute(
            listOf(SyncTable.ACCESSORIES),
            "DELETE FROM accessories WHERE accessory_id = ? AND updated_at <= ?",
            listOf(delete.entityId, delete.deletedAt),
          )
          if (removed == 0) return
          for (table in ACCESSORY_CHILD_TABLES) {
            execute(listOf(table), "DELETE FROM ${table.cursorName} WHERE accessory_id = ?", listOf(delete.entityId))
          }
        }
        else -> {
          if (delete.target == "appSetting" && SyncActionLog.isLocalOnlyAppSetting(delete.entityId!!)) return
          val target = SYNC_PULL_DELETE_TARGETS[delete.target] ?: return
          if (target.table == SyncTable.BOARD_WARNINGS) {
            db.vescapeDao().stampBoardWarningClearance(delete.boardId!!, delete.entityId!!, minOf(delete.deletedAt, nowMs))
          }
          val boardClause = target.boardColumn?.let { "$it = ? AND " }.orEmpty()
          val changed = execute(
            listOf(target.table),
            "DELETE FROM ${target.table.cursorName} WHERE $boardClause${target.entityColumn} = ? AND updated_at <= ?",
            listOfNotNull(delete.boardId.takeIf { target.boardColumn != null }) + listOf(delete.entityId, delete.deletedAt),
          )
          if (target.table == SyncTable.APP_SETTINGS && changed > 0) mutatedSettingKeys += delete.entityId!!
        }
      }
    }

    private suspend fun deleteTelemetryRange(delete: SyncPullDelete) {
      val deleted = delete.boundedRange() ?: return
      if (page.chunkBase) {
        chunks.rearmConflicted(delete, deleted.startMs, deleted.endMs)
        chunks.remember(delete)
      }
      val ranges = subtractProtectedTelemetryRanges(deleted, chunks.favoriteRanges())
      if (ranges.isEmpty()) return
      suspend fun deleteRanges() = counted(TELEMETRY_RANGE_TABLES) {
        db.vescapeDao().deleteRangesUnlogged(ranges, delete.boardId, allBoards = delete.scope == "all")
      }
      if (page.chunkBase) chunks.withTriggers { deleteRanges() } else deleteRanges()
    }

    private suspend fun boardKey(boardId: String): Long = boardKeys.getOrPut(boardId) {
      execute(
        listOf(SyncTable.BOARDS),
        "INSERT OR IGNORE INTO boards (id, name, ble_id, created_at, updated_at, deleted_at, sync_seq) " +
          "VALUES (?, '$PLACEHOLDER_BOARD_NAME', NULL, ?, 0, ?, 0)",
        listOf(boardId, nowMs, nowMs),
      )
      conn.usePrepared("SELECT key FROM boards WHERE id = ?") { stmt ->
        stmt.bindText(1, boardId)
        stmt.step()
        stmt.getLong(0)
      }
    }

    private suspend fun execute(tables: List<SyncTable>, sql: String, args: List<Any?>): Int =
      counted(tables) {
        conn.usePrepared(sql) { stmt ->
          args.forEachIndexed { index, value -> bind(stmt, index + 1, value) }
          stmt.step()
        }
      }

    private suspend fun counted(tables: List<SyncTable>, block: suspend () -> Unit): Int {
      val before = totalChanges()
      block()
      return record(tables, (totalChanges() - before).toInt())
    }

    private fun record(tables: List<SyncTable>, changed: Int): Int {
      if (changed > 0) {
        appliedRows += changed
        mutatedTables += tables
      }
      return changed
    }

    private suspend fun totalChanges(): Long =
      conn.usePrepared("SELECT total_changes()") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }

    private fun bind(stmt: SQLiteStatement, index: Int, value: Any?) {
      when (value) {
        null -> stmt.bindNull(index)
        is String -> stmt.bindText(index, value)
        is Long -> stmt.bindLong(index, value)
        is Double -> stmt.bindDouble(index, value)
        is ByteArray -> stmt.bindBlob(index, value)
        else -> error("unsupported pull value ${value::class}")
      }
    }
  }

  private class DeleteTarget(val table: SyncTable, val boardColumn: String?, val entityColumn: String)

  private companion object {
    const val PLACEHOLDER_BOARD_NAME = "VESC Board"

    val ACCESSORY_CHILD_TABLES = listOf(
      SyncTable.ACCESSORY_GROUND_CLEARANCE,
      SyncTable.ACCESSORY_BRAKE_LIGHT,
      SyncTable.ACCESSORY_CAPABILITY_SETTINGS,
    )

    val UNIQUE_PLACE_PRESETS = setOf("home", "work")
    const val CUSTOM_PLACE_PRESET = "custom"
    val PLACE_COLUMNS = SYNC_PULL_SPECS_BY_TABLE.getValue(SyncTable.PLACES).columns
    val PLACE_ID_INDEX = PLACE_COLUMNS.indexOfFirst { it.wire == "id" }
    val PLACE_PRESET_INDEX = PLACE_COLUMNS.indexOfFirst { it.wire == "preset" }
    val PLACE_UPDATED_AT_INDEX = PLACE_COLUMNS.indexOfFirst { it.wire == "updatedAt" }

    val BOARD_CHILD_TABLES = listOf(SyncTable.BOARD_SETTINGS, SyncTable.BOARD_WARNINGS, SyncTable.ALERTS)

    val BOARD_LOCAL_TABLES = listOf("board_config_values", "board_config_change_notices")

    val MINUTE_CHUNK_TABLES = setOf(SyncTable.TELEMETRY_CHUNKS, SyncTable.RIDE_TRACK_CHUNKS)

    val RIDE_TRACK_TABLES = setOf(SyncTable.RIDE_TRACK_CHUNKS, SyncTable.RIDE_TRACK_POINTS)

    val TELEMETRY_RANGE_TABLES = listOf(
      SyncTable.TELEMETRY_CHUNKS,
      SyncTable.RIDE_TRACK_CHUNKS,
      SyncTable.RIDE_TRACK_POINTS,
      SyncTable.TELEMETRY_MINUTE_BUCKETS,
      SyncTable.TELEMETRY_MARKERS,
    )

    val SYNC_PULL_DELETE_TARGETS = mapOf(
      "appSetting" to DeleteTarget(SyncTable.APP_SETTINGS, null, "key"),
      "boardSetting" to DeleteTarget(SyncTable.BOARD_SETTINGS, "board_id", "key"),
      "boardWarning" to DeleteTarget(SyncTable.BOARD_WARNINGS, "board_id", "kind"),
      "alert" to DeleteTarget(SyncTable.ALERTS, "board_id", "id"),
      "tuneProfile" to DeleteTarget(SyncTable.TUNE_PROFILES, null, "id"),
      "place" to DeleteTarget(SyncTable.PLACES, null, "id"),
      "favorite" to DeleteTarget(SyncTable.FAVORITES, null, "id"),
      "accessoryGroundClearance" to DeleteTarget(SyncTable.ACCESSORY_GROUND_CLEARANCE, "accessory_id", "capability_id"),
    )

    val SYNC_PULL_SQL: Map<SyncTable, String> = SYNC_PULL_SPECS.filter { it.table !in MINUTE_CHUNK_TABLES }.associate { spec -> spec.table to pullSql(spec) }

    fun pullSql(spec: SyncPullTableSpec): String {
      val table = spec.sqlTable
      val stamp = if (table in SyncSchema.PULLED_FLAG_TABLES) "pulled" to "1" else "sync_seq" to "0"
      val columns = spec.columns.joinToString(", ") { it.column } + ", ${stamp.first}"
      val values = spec.columns.joinToString(", ") { if (it.pulled) "?" else "NULL" } + ", ${stamp.second}"
      return when (spec.write) {
        SyncPullWrite.UPSERT -> {
          val updates = spec.columns.filter { it.pulled && it.column !in spec.keys }
            .joinToString(", ") { "${it.column} = ${it.update ?: "excluded.${it.column}"}" }
          "INSERT INTO $table ($columns) VALUES ($values) ON CONFLICT(${spec.keys.joinToString(", ")}) " +
            "DO UPDATE SET $updates, sync_seq = 0 WHERE excluded.updated_at >= $table.updated_at"
        }
        SyncPullWrite.IGNORE -> "INSERT OR IGNORE INTO $table ($columns) VALUES ($values)"
        SyncPullWrite.DEDUPE ->
          "INSERT INTO $table ($columns) SELECT $values WHERE NOT EXISTS " +
            "(SELECT 1 FROM $table WHERE ${spec.keys.joinToString(" AND ") { "$it IS ?" }})"
      }
    }
  }
}
