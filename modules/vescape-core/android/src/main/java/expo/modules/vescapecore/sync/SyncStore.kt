package expo.modules.vescapecore.sync

import androidx.annotation.WorkerThread
import androidx.room.PooledConnection
import androidx.room.deferredTransaction
import androidx.room.immediateTransaction
import androidx.room.useReaderConnection
import androidx.room.useWriterConnection
import expo.modules.vescapecore.database.AccessoryBrakeLightEntity
import expo.modules.vescapecore.database.AccessoryCapabilitySettingsEntity
import expo.modules.vescapecore.database.AccessoryGroundClearanceEntity
import expo.modules.vescapecore.database.AlertRuleEntity
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.BoardConfigRevisionEntity
import expo.modules.vescapecore.database.BoardConfigSchemaEntity
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.BoardSettingEntity
import expo.modules.vescapecore.database.BoardWarningEntity
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.DiagnosticEventEntity
import expo.modules.vescapecore.database.FavoriteEntity
import expo.modules.vescapecore.database.PlaceEntity
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.SavedAccessoryEntity
import expo.modules.vescapecore.database.SyncActionEntity
import expo.modules.vescapecore.database.SyncActionLog
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.TelemetryMarkerEntity
import expo.modules.vescapecore.database.TelemetryMinuteBucketEntity
import expo.modules.vescapecore.database.TuneProfileEntity
import expo.modules.vescapecore.database.VescFaultCaptureEntity
import expo.modules.vescapecore.database.VescFaultCaptureSampleEntity
import expo.modules.vescapecore.database.VescFaultOccurrenceEntity
import expo.modules.vescapecore.database.VescapeRoomDatabase
import androidx.room.execSQL
import java.util.UUID

/**
 * @parity /modules/vescape-core/ios/sync/SyncStore.swift `SyncBinding`
 */
data class SyncBinding(
  val accountId: String,
  val serverBaseUrl: String,
  val boundAt: Long,
  val replicaId: String,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncStore.swift `SyncPendingSummary`
 */
data class SyncPendingSummary(
  val pendingRows: Int,
  val pendingBytes: Long,
) {
  operator fun plus(other: SyncPendingSummary): SyncPendingSummary =
    SyncPendingSummary(pendingRows + other.pendingRows, pendingBytes + other.pendingBytes)

  operator fun minus(other: SyncPendingSummary): SyncPendingSummary =
    SyncPendingSummary(pendingRows - other.pendingRows, pendingBytes - other.pendingBytes)

  companion object {
    val EMPTY = SyncPendingSummary(0, 0L)
  }
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncStore.swift `SyncTierPending`
 */
data class SyncTierPending(
  val byTier: Map<SyncTier, SyncPendingSummary>,
  val diagnosticEvents: SyncPendingSummary,
) {
  fun summary(tiers: Set<SyncTier>): SyncPendingSummary =
    tiers.fold(SyncPendingSummary.EMPTY) { total, tier -> total + (byTier[tier] ?: SyncPendingSummary.EMPTY) }

  fun riderSummary(tiers: Set<SyncTier>): SyncPendingSummary {
    val all = summary(tiers)
    return if (SyncTable.DIAGNOSTIC_EVENTS.tier in tiers) all - diagnosticEvents else all
  }

  companion object {
    val EMPTY = SyncTierPending(emptyMap(), SyncPendingSummary.EMPTY)
  }
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncStore.swift `SyncBindResult`
 */
data class SyncBindResult(
  val binding: SyncBinding,
  val resetOccurred: Boolean,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncStore.swift `SyncStore`
 */
internal class SyncStore(
  private val databaseProvider: () -> VescapeRoomDatabase,
  private val fence: DatabaseReplacementFence = DatabaseReplacementFence.process,
  private val tables: List<SyncTable> = SyncTable.entries,
) {
  private val pullApplier = SyncPullApplier(databaseProvider, fence)

  fun fenceTicket(): Long = fence.ticket()

  @WorkerThread
  suspend fun applyPull(page: SyncPullPage, fenceTicket: Long, binding: SyncBinding, nowMs: Long): SyncPullResult =
    pullApplier.apply(page, fenceTicket, binding, nowMs)

  @WorkerThread
  suspend fun readBinding(): SyncBinding? =
    databaseProvider().useReaderConnection { reader ->
      readBinding(reader)
    }

  private suspend fun readBinding(conn: PooledConnection): SyncBinding? =
    conn.usePrepared("SELECT account_id, server_base_url, bound_at, replica_id FROM sync_binding WHERE id = 1") { stmt ->
      if (!stmt.step()) null
      else SyncBinding(stmt.getText(0), stmt.getText(1), stmt.getLong(2), stmt.getText(3))
    }

  @WorkerThread
  suspend fun bindAccount(accountId: String, serverBaseUrl: String, nowMs: Long): SyncBindResult {
    val normalizedOrigin = serverBaseUrl.trimEnd('/')
    return databaseProvider().useWriterConnection { writer ->
      writer.immediateTransaction {
        val existing = readBinding(this)
        if (existing != null && existing.accountId == accountId && existing.serverBaseUrl == normalizedOrigin) {
          return@immediateTransaction SyncBindResult(existing, resetOccurred = false)
        }
        val resetOccurred = existing != null
        if (existing != null) {
          val resetSql = if (existing.accountId == accountId) {
            SyncSchema.RESTORE_RESET_SQL
          } else {
            SyncSchema.ACCOUNT_SWITCH_RESET_SQL
          }
          resetSql.forEach { execSQL(it) }
        }
        val replicaId = UUID.randomUUID().toString()
        usePrepared(
          "INSERT OR REPLACE INTO sync_binding (id, account_id, server_base_url, bound_at, replica_id) VALUES (1, ?, ?, ?, ?)",
        ) { stmt ->
          stmt.bindText(1, accountId)
          stmt.bindText(2, normalizedOrigin)
          stmt.bindLong(3, nowMs)
          stmt.bindText(4, replicaId)
          stmt.step()
        }
        SyncBindResult(SyncBinding(accountId, normalizedOrigin, nowMs, replicaId), resetOccurred)
      }
    }
  }

  @WorkerThread
  suspend fun clearBindingAndCursors() {
    databaseProvider().useWriterConnection { writer ->
      writer.immediateTransaction {
        SyncSchema.ACCOUNT_SWITCH_RESET_SQL.forEach { execSQL(it) }
      }
    }
  }

  @WorkerThread
  suspend fun readSyncWifiOnly(): Boolean = readFlag(SYNC_WIFI_ONLY_KEY)

  @WorkerThread
  suspend fun writeSyncWifiOnly(enabled: Boolean, nowMs: Long) = writeFlag(SYNC_WIFI_ONLY_KEY, enabled, nowMs)

  @WorkerThread
  suspend fun readSyncEnabled(): Boolean = !readFlag(SYNC_OFF_KEY)

  @WorkerThread
  suspend fun writeSyncEnabled(enabled: Boolean, nowMs: Long) = writeFlag(SYNC_OFF_KEY, !enabled, nowMs)

  @WorkerThread
  suspend fun readSyncRidesEnabled(): Boolean = readFlag(SYNC_RIDES_ENABLED_KEY)

  @WorkerThread
  suspend fun writeSyncRidesEnabled(enabled: Boolean, nowMs: Long) = writeFlag(SYNC_RIDES_ENABLED_KEY, enabled, nowMs)

  @WorkerThread
  suspend fun readSyncPlacesEnabled(): Boolean = readFlag(SYNC_PLACES_ENABLED_KEY)

  @WorkerThread
  suspend fun writeSyncPlacesEnabled(enabled: Boolean, nowMs: Long) = writeFlag(SYNC_PLACES_ENABLED_KEY, enabled, nowMs)

  private suspend fun readFlag(key: String): Boolean =
    databaseProvider().useReaderConnection { reader ->
      reader.usePrepared("SELECT value_json FROM app_settings WHERE key = ?") { stmt ->
        stmt.bindText(1, key)
        if (!stmt.step()) false else stmt.getText(0).trim() == "true"
      }
    }

  private suspend fun writeFlag(key: String, enabled: Boolean, nowMs: Long) {
    databaseProvider().useWriterConnection { writer ->
      writer.immediateTransaction { putFlag(this, key, enabled, nowMs) }
    }
  }

  private suspend fun putFlag(conn: PooledConnection, key: String, enabled: Boolean, nowMs: Long) {
    conn.usePrepared("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)") { stmt ->
      stmt.bindText(1, key)
      stmt.bindText(2, if (enabled) "true" else "false")
      stmt.bindLong(3, nowMs)
      stmt.step()
    }
  }

  @WorkerThread
  suspend fun prepareServerCopyDelete(scope: SyncDeleteScope, nowMs: Long) {
    val tables = SyncTable.entries
      .filter { it != SyncTable.DELETE_ACTIONS && it.tier in scope.tiers }
      .map { it.cursorName }
      .toSet()
    databaseProvider().useWriterConnection { writer ->
      writer.immediateTransaction {
        if (SyncTier.RIDES in scope.tiers) putFlag(this, SYNC_RIDES_ENABLED_KEY, false, nowMs)
        if (SyncTier.PLACES in scope.tiers) putFlag(this, SYNC_PLACES_ENABLED_KEY, false, nowMs)
        if (scope == SyncDeleteScope.ALL) {
          putFlag(this, SYNC_OFF_KEY, true, nowMs)
          execSQL(SyncSchema.FORGET_LAST_SYNCED_SQL)
        }
        SyncSchema.uploadAgainSql(tables, scope.tiers.map { it.wire }.toSet()).forEach { execSQL(it) }
      }
    }
  }

  @WorkerThread
  suspend fun readLastSyncedAtMs(): Long? =
    databaseProvider().useReaderConnection { reader ->
      reader.usePrepared("SELECT value_json FROM app_settings WHERE key = ?") { stmt ->
        stmt.bindText(1, SyncSchema.LAST_SYNCED_AT_KEY)
        if (!stmt.step()) null else stmt.getText(0).trim().toLongOrNull()
      }
    }

  @WorkerThread
  suspend fun writeLastSyncedAtMs(atMs: Long) {
    databaseProvider().useWriterConnection { writer ->
      writer.immediateTransaction {
        usePrepared("INSERT OR REPLACE INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?)") { stmt ->
          stmt.bindText(1, SyncSchema.LAST_SYNCED_AT_KEY)
          stmt.bindText(2, atMs.toString())
          stmt.bindLong(3, atMs)
          stmt.step()
        }
      }
    }
  }

  @WorkerThread
  suspend fun readPullCursor(tier: SyncTier): Long =
    databaseProvider().useReaderConnection { reader ->
      reader.usePrepared("SELECT after_seq, readable FROM sync_pull_cursors WHERE tier = ?") { stmt ->
        stmt.bindText(1, tier.wire)
        if (stmt.step() && stmt.getText(1).split(",").containsAll(syncPullReadable(tier))) stmt.getLong(0) else 0L
      }
    }

  @WorkerThread
  suspend fun readCursor(table: SyncTable): Long =
    databaseProvider().useReaderConnection { reader ->
      readCursors(reader)[table.cursorName] ?: 0L
    }

  @WorkerThread
  suspend fun readActionCursor(tier: SyncTier): Long =
    databaseProvider().useReaderConnection { reader ->
      readCursors(reader)[tier.actionCursorName] ?: 0L
    }

  @WorkerThread
  suspend fun pendingByTier(): SyncTierPending =
    databaseProvider().useReaderConnection { reader ->
      reader.deferredTransaction {
        val cursors = readCursors(this)
        val byTier = HashMap<SyncTier, SyncPendingSummary>()
        var diagnosticEvents = SyncPendingSummary.EMPTY
        fun add(tier: SyncTier, summary: SyncPendingSummary) {
          byTier[tier] = (byTier[tier] ?: SyncPendingSummary.EMPTY) + summary
        }
        for (table in tables) {
          if (table == SyncTable.DELETE_ACTIONS) {
            for (tier in SyncTier.entries) {
              add(tier, countPendingActions(this, cursors, setOf(tier)))
            }
          } else {
            val summary = countPending(this, table, cursors[table.cursorName] ?: 0L)
            add(table.tier, summary)
            if (table == SyncTable.DIAGNOSTIC_EVENTS) diagnosticEvents = summary
          }
        }
        SyncTierPending(byTier, diagnosticEvents)
      }
    }

  @WorkerThread
  suspend fun pendingSummary(tiers: Set<SyncTier> = SyncTier.ALL): SyncPendingSummary =
    pendingByTier().summary(tiers)

  @WorkerThread
  suspend fun pendingCount(tiers: Set<SyncTier> = SyncTier.ALL): Int = pendingSummary(tiers).pendingRows

  @WorkerThread
  suspend fun readPending(rowCap: Int, tiers: Set<SyncTier>): SyncPendingSnapshot {
    val ticket = fence.ticket()
    val skippedAdvances = LinkedHashMap<SyncTable, Long>()
    val groups = databaseProvider().useReaderConnection { reader ->
      reader.deferredTransaction {
        val cursors = readCursors(this)
        val serverChunkBase = usePrepared(SyncSchema.CHUNK_BASE_SQL) { stmt -> if (stmt.step()) stmt.getLong(0) == 1L else null }
        val sendsBase = serverChunkBase == true
        val chunksHeld = serverChunkBase == null || sendsBase && exists(this, UNFINISHED_RIDES_PULL_SQL)
        var remaining = rowCap
        buildList {
          for (table in tables) {
            if (remaining <= 0) break
            if (table == SyncTable.DELETE_ACTIONS) {
              val rows = readPendingActions(this@deferredTransaction, cursors, tiers, remaining)
              if (rows.isNotEmpty()) {
                add(SyncPendingTable(table, rows))
                remaining -= rows.size
              }
              continue
            }
            if (table.tier !in tiers || chunksHeld && table.cursorName in SyncSchema.MINUTE_CHUNK_TABLES) continue
            val cursor = cursors[table.cursorName] ?: 0L
            val rows = readPendingRows(this@deferredTransaction, table, cursor, remaining, sendsBase)
            if (rows.isNotEmpty()) {
              add(SyncPendingTable(table, rows))
              remaining -= rows.size
            } else {
              val skipped = maxSkippedCursor(this@deferredTransaction, table, cursor)
              if (skipped != null && skipped > cursor) {
                skippedAdvances[table] = skipped
              }
            }
          }
        }
      }
    }
    return SyncPendingSnapshot(ticket, tiers, groups, skippedAdvances)
  }

  @WorkerThread
  suspend fun commitPush(fenceTicket: Long, tiers: Set<SyncTier>, push: SyncPushCommit): Boolean {
    if (push.advances.isEmpty()) return true
    return fence.write(fenceTicket) {
      databaseProvider().useWriterConnection { writer ->
        writer.immediateTransaction {
          for ((table, cursor) in push.advances) {
            if (table != SyncTable.DELETE_ACTIONS) {
              advanceCursor(this, table.cursorName, cursor)
              continue
            }
            for (tier in tiers) {
              advanceCursor(this, tier.actionCursorName, cursor)
              usePrepared("DELETE FROM sync_actions WHERE id <= ? AND target != 'telemetryRange' AND ${actionTierFilter(tier)}") { stmt ->
                stmt.bindLong(1, cursor)
                stmt.step()
              }
            }
          }
          markSynced(this, push.syncedChunks)
          push.chunkBase?.let { supported -> usePrepared(SyncSchema.writeChunkBaseSql(supported)) { it.step() } }
        }
      }
      true
    } ?: false
  }

  @WorkerThread
  suspend fun markChunkBaseUnsupported(fenceTicket: Long): Boolean =
    fence.write(fenceTicket) {
      databaseProvider().useWriterConnection { writer -> writer.execSQL(SyncSchema.writeChunkBaseSql(supported = false)) }
      true
    } ?: false

  private suspend fun markSynced(conn: PooledConnection, chunks: List<SyncUploadedChunk>) {
    if (chunks.isEmpty()) return
    conn.execSQL("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('${SyncSchema.PULL_ACTIVE}', 1)")
    for ((table, uploaded) in chunks.groupBy { it.key.table }) {
      conn.usePrepared("UPDATE ${table.cursorName} SET base_updated_at = ? WHERE id = ? AND base_updated_at IS ?") { stmt ->
        for (chunk in uploaded) {
          stmt.reset()
          stmt.bindLong(1, chunk.updatedAt)
          stmt.bindLong(2, chunk.rowId)
          if (chunk.baseUpdatedAt == null) stmt.bindNull(3) else stmt.bindLong(3, chunk.baseUpdatedAt)
          stmt.step()
        }
      }
    }
    conn.execSQL("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('${SyncSchema.PULL_ACTIVE}', 0)")
  }

  private suspend fun exists(conn: PooledConnection, sql: String): Boolean = conn.usePrepared(sql) { it.step() }

  private suspend fun advanceCursor(conn: PooledConnection, cursorName: String, cursor: Long) {
    conn.usePrepared(
      "INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES (?, ?) " +
        "ON CONFLICT(table_name) DO UPDATE SET uploaded_seq = MAX(uploaded_seq, excluded.uploaded_seq)",
    ) { stmt ->
      stmt.bindText(1, cursorName)
      stmt.bindLong(2, cursor)
      stmt.step()
    }
  }

  private suspend fun readCursors(conn: PooledConnection): Map<String, Long> {
    val cursors = HashMap<String, Long>()
    conn.usePrepared("SELECT table_name, uploaded_seq FROM sync_cursors") { stmt ->
      while (stmt.step()) {
        cursors[stmt.getText(0)] = stmt.getLong(1)
      }
    }
    return cursors
  }

  private fun actionTierFilter(tier: SyncTier): String = when (tier) {
    SyncTier.CORE -> "target NOT IN ($RIDES_ACTION_TARGETS_SQL, $PLACES_ACTION_TARGETS_SQL)"
    SyncTier.RIDES -> "target IN ($RIDES_ACTION_TARGETS_SQL)"
    SyncTier.PLACES -> "target IN ($PLACES_ACTION_TARGETS_SQL)"
  }

  private fun actionLanes(tiers: Set<SyncTier>): String =
    SyncTier.entries.filter { it in tiers }.joinToString(" OR ") { "(id > ? AND ${actionTierFilter(it)})" }

  private fun bindActionCursors(stmt: androidx.sqlite.SQLiteStatement, cursors: Map<String, Long>, tiers: Set<SyncTier>): Int {
    var index = 1
    for (tier in SyncTier.entries.filter { it in tiers }) {
      stmt.bindLong(index, cursors[tier.actionCursorName] ?: 0L)
      index += 1
    }
    return index
  }

  private suspend fun countPendingActions(
    conn: PooledConnection,
    cursors: Map<String, Long>,
    tiers: Set<SyncTier>,
  ): SyncPendingSummary {
    if (tiers.isEmpty()) return SyncPendingSummary.EMPTY
    return conn.usePrepared(
      "SELECT COUNT(*), COALESCE(SUM(LENGTH(target) + COALESCE(LENGTH(board_id), 0) + COALESCE(LENGTH(entity_id), 0) + 96), 0) " +
        "FROM sync_actions WHERE (${actionLanes(tiers)}) AND (target != 'telemetryRange' OR start_ms <= MIN(end_ms, deleted_at))",
    ) { stmt ->
      bindActionCursors(stmt, cursors, tiers)
      if (!stmt.step()) SyncPendingSummary.EMPTY else SyncPendingSummary(stmt.getInt(0), stmt.getLong(1))
    }
  }

  private suspend fun readPendingActions(
    conn: PooledConnection,
    cursors: Map<String, Long>,
    tiers: Set<SyncTier>,
    limit: Int,
  ): List<SyncPendingRow> {
    if (tiers.isEmpty()) return emptyList()
    return conn.usePrepared(
      "SELECT id, target, board_id, entity_id, scope, start_ms, end_ms, deleted_at " +
        "FROM sync_actions WHERE (${actionLanes(tiers)}) AND (target != 'telemetryRange' OR start_ms <= MIN(end_ms, deleted_at)) ORDER BY id ASC LIMIT ?",
    ) { stmt ->
      val limitIndex = bindActionCursors(stmt, cursors, tiers)
      stmt.bindLong(limitIndex, limit.toLong())
      buildList {
        while (stmt.step()) {
          val target = stmt.getText(1)
          val deletedAt = stmt.getLong(7)
          val rawEndMs = if (stmt.isNull(6)) null else stmt.getLong(6)
          val boundedEndMs = if (target == "telemetryRange" && rawEndMs != null) minOf(rawEndMs, deletedAt) else rawEndMs
          val entity = SyncActionEntity(
            id = stmt.getLong(0),
            target = target,
            boardId = if (stmt.isNull(2)) null else stmt.getText(2),
            entityId = if (stmt.isNull(3)) null else stmt.getText(3),
            scope = if (stmt.isNull(4)) null else stmt.getText(4),
            startMs = if (stmt.isNull(5)) null else stmt.getLong(5),
            endMs = boundedEndMs,
            deletedAt = deletedAt,
          )
          add(SyncPendingRow(stmt.getLong(0), SyncWire.deleteAction(entity)))
        }
      }
    }
  }

  private suspend fun countPending(
    conn: PooledConnection,
    table: SyncTable,
    cursor: Long,
  ): SyncPendingSummary {
    val sql = when (table) {
      SyncTable.APP_SETTINGS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(key) + LENGTH(value_json) + 48), 0) FROM app_settings " +
          "WHERE sync_seq > ? AND $LOCAL_APP_SETTINGS_FILTER_SQL"
      SyncTable.BOARDS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(name) + COALESCE(LENGTH(ble_id), 0) + 96), 0) FROM boards WHERE sync_seq > ?"
      SyncTable.BOARD_SETTINGS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(key) + LENGTH(value_json) + 64), 0) FROM board_settings WHERE sync_seq > ?"
      SyncTable.BOARD_WARNINGS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(kind) + LENGTH(payload_json) + 128), 0) FROM board_warnings WHERE sync_seq > ?"
      SyncTable.ALERTS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + LENGTH(id) + LENGTH(spec) + 192), 0) FROM alerts WHERE sync_seq > ?"
      SyncTable.TUNE_PROFILES ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(board_id) + LENGTH(fields_json) + 160), 0) FROM tune_profiles WHERE sync_seq > ?"
      SyncTable.PLACES ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(name) + LENGTH(icon) + 160), 0) FROM places WHERE sync_seq > ?"
      SyncTable.FAVORITES ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + COALESCE(LENGTH(name), 0) + 256), 0) FROM favorites WHERE sync_seq > ?"
      SyncTable.BOARD_CONFIG_SCHEMAS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(schema_hash) + LENGTH(raw_xml) + 64), 0) FROM board_config_schemas WHERE sync_seq > ?"
      SyncTable.BOARD_CONFIG_REVISIONS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(uuid) + LENGTH(changes_json) + ((LENGTH(raw_config) * 4) / 3) + 192), 0) FROM board_config_revisions WHERE id > ? AND pulled = 0"
      SyncTable.ACCESSORIES ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(name) + LENGTH(capabilities_json) + 160), 0) FROM accessories WHERE sync_seq > ?"
      SyncTable.ACCESSORY_BRAKE_LIGHT ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 112), 0) FROM accessory_brake_light WHERE sync_seq > ?"
      SyncTable.ACCESSORY_CAPABILITY_SETTINGS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 112), 0) FROM accessory_capability_settings WHERE sync_seq > ?"
      SyncTable.ACCESSORY_GROUND_CLEARANCE ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(accessory_id) + LENGTH(capability_id) + 144), 0) FROM accessory_ground_clearance WHERE sync_seq > ?"
      SyncTable.TELEMETRY_CHUNKS, SyncTable.RIDE_TRACK_CHUNKS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(b.id) + ((LENGTH(c.payload) * 4) / 3) + 192), 0) " +
          "FROM ${table.cursorName} c INNER JOIN boards b ON b.key = c.board_key WHERE c.sync_seq > ? AND ${SyncSchema.dirtyChunkSql("c")}"
      SyncTable.RIDE_TRACK_POINTS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(b.id) + 160), 0) " +
          "FROM ride_track_points p INNER JOIN boards b ON b.key = p.board_key WHERE p.id > ? AND p.pulled = 0"
      SyncTable.TELEMETRY_MINUTE_BUCKETS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(board_id) + COALESCE(LENGTH(route_preview), 0) + 512), 0) " +
          "FROM telemetry_minute_buckets WHERE sync_seq > ? AND board_id != ''"
      SyncTable.TELEMETRY_MARKERS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(type) + COALESCE(LENGTH(board_id), 0) + COALESCE(LENGTH(message), 0) + 128), 0) " +
          "FROM telemetry_markers WHERE id > ? AND pulled = 0"
      SyncTable.DIAGNOSTIC_EVENTS ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(event_name) + COALESCE(LENGTH(operation), 0) + COALESCE(LENGTH(phase), 0) + " +
          "COALESCE(LENGTH(board_id), 0) + COALESCE(LENGTH(message), 0) + LENGTH(properties_json) + 160), 0) " +
          "FROM diagnostic_events WHERE id > ?"
      SyncTable.VESC_FAULT_OCCURRENCES ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(id) + LENGTH(board_id) + 160), 0) FROM vesc_fault_occurrences WHERE sync_seq > ?"
      SyncTable.VESC_FAULT_CAPTURES ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(occurrence_id) + LENGTH(board_id) + 144), 0) FROM vesc_fault_captures WHERE sync_seq > ?"
      SyncTable.VESC_FAULT_CAPTURE_SAMPLES ->
        "SELECT COUNT(*), COALESCE(SUM(LENGTH(occurrence_id) + 256), 0) FROM vesc_fault_capture_samples WHERE id > ? AND pulled = 0"
      SyncTable.DELETE_ACTIONS -> return SyncPendingSummary.EMPTY
    }
    return conn.usePrepared(sql) { stmt ->
      stmt.bindLong(1, cursor)
      if (!stmt.step()) SyncPendingSummary.EMPTY else SyncPendingSummary(stmt.getInt(0), stmt.getLong(1))
    }
  }

  private suspend fun readPendingRows(
    conn: PooledConnection,
    table: SyncTable,
    cursor: Long,
    limit: Int,
    sendsBase: Boolean,
  ): List<SyncPendingRow> = when (table) {
    SyncTable.APP_SETTINGS -> queryRows(
      conn,
      "SELECT sync_seq, key, value_json, updated_at FROM app_settings " +
        "WHERE sync_seq > ? AND $LOCAL_APP_SETTINGS_FILTER_SQL " +
        "ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val key = stmt.getText(1)
      if (SyncActionLog.isLocalOnlyAppSetting(key)) {
        null
      } else {
        SyncPendingRow(
          cursor = stmt.getLong(0),
          json = SyncWire.appSetting(AppSettingEntity(key, stmt.getText(2), stmt.getLong(3))),
        )
      }
    }
    SyncTable.BOARDS -> queryRows(
      conn,
      "SELECT sync_seq, id, name, ble_id, created_at, updated_at, deleted_at FROM boards " +
        "WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = BoardEntity(
        id = stmt.getText(1),
        name = stmt.getText(2),
        bleId = if (stmt.isNull(3)) null else stmt.getText(3),
        createdAt = stmt.getLong(4),
        deletedAt = if (stmt.isNull(6)) null else stmt.getLong(6),
      ).also { it.updatedAt = stmt.getLong(5) }
      SyncPendingRow(stmt.getLong(0), SyncWire.board(entity))
    }
    SyncTable.BOARD_SETTINGS -> queryRows(
      conn,
      "SELECT sync_seq, board_id, key, value_json, updated_at FROM board_settings " +
        "WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = BoardSettingEntity(stmt.getText(1), stmt.getText(2), stmt.getText(3), stmt.getLong(4))
      SyncPendingRow(stmt.getLong(0), SyncWire.boardSetting(entity))
    }
    SyncTable.BOARD_WARNINGS -> queryRows(
      conn,
      "SELECT sync_seq, board_id, kind, severity, first_detected_at, last_detected_at, payload_json, updated_at " +
        "FROM board_warnings WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = BoardWarningEntity(
        boardId = stmt.getText(1),
        kind = stmt.getText(2),
        severity = stmt.getText(3),
        firstDetectedAt = stmt.getLong(4),
        lastDetectedAt = stmt.getLong(5),
        payloadJson = stmt.getText(6),
      ).also { it.updatedAt = stmt.getLong(7) }
      SyncPendingRow(stmt.getLong(0), SyncWire.boardWarning(entity))
    }
    SyncTable.ALERTS -> queryRows(
      conn,
      "SELECT sync_seq, board_id, id, control_id, threshold, threshold_max, threshold_kind, config_field_id, " +
        "threshold_offset, threshold_max_offset, enabled, spec, repeat_every_seconds, created_at, updated_at " +
        "FROM alerts WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = AlertRuleEntity(
        boardId = stmt.getText(1),
        id = stmt.getText(2),
        controlId = stmt.getText(3),
        threshold = stmt.getDouble(4),
        thresholdMax = if (stmt.isNull(5)) null else stmt.getDouble(5),
        thresholdKind = stmt.getText(6),
        configFieldId = if (stmt.isNull(7)) null else stmt.getText(7),
        thresholdOffset = if (stmt.isNull(8)) null else stmt.getDouble(8),
        thresholdMaxOffset = if (stmt.isNull(9)) null else stmt.getDouble(9),
        enabled = stmt.getLong(10) != 0L,
        spec = stmt.getText(11),
        repeatEverySeconds = if (stmt.isNull(12)) null else stmt.getLong(12),
        createdAt = stmt.getLong(13),
      ).also { it.updatedAt = stmt.getLong(14) }
      SyncPendingRow(stmt.getLong(0), SyncWire.alert(entity))
    }
    SyncTable.TUNE_PROFILES -> queryRows(
      conn,
      "SELECT sync_seq, id, board_id, refloat_base_version, name, icon, color, fields_json, created_at, updated_at " +
        "FROM tune_profiles WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = TuneProfileEntity(
        id = stmt.getText(1),
        boardId = stmt.getText(2),
        refloatBaseVersion = stmt.getText(3),
        name = stmt.getText(4),
        icon = stmt.getText(5),
        color = stmt.getText(6),
        fieldsJson = stmt.getText(7),
        createdAt = stmt.getLong(8),
        updatedAt = stmt.getLong(9),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.tuneProfile(entity))
    }
    SyncTable.PLACES -> queryRows(
      conn,
      "SELECT sync_seq, id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at " +
        "FROM places WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = PlaceEntity(
        id = stmt.getText(1),
        preset = stmt.getText(2),
        name = stmt.getText(3),
        icon = stmt.getText(4),
        centerLatitudeE7 = stmt.getInt(5),
        centerLongitudeE7 = stmt.getInt(6),
        privacyZoneEnabled = stmt.getLong(7) != 0L,
        privacyRadiusMeters = stmt.getInt(8),
        createdAt = stmt.getLong(9),
        updatedAt = stmt.getLong(10),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.place(entity))
    }
    SyncTable.FAVORITES -> queryRows(
      conn,
      "SELECT sync_seq, id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count, " +
        "distance_cm, moving_duration_ms, avg_speed_centi_kmh, max_speed_centi_kmh, battery_used_wh_milli " +
        "FROM favorites WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = FavoriteEntity(
        id = stmt.getText(1),
        boardId = if (stmt.isNull(2)) null else stmt.getText(2),
        name = if (stmt.isNull(3)) null else stmt.getText(3),
        startMs = stmt.getLong(4),
        endMs = stmt.getLong(5),
        createdAt = stmt.getLong(6),
        updatedAt = stmt.getLong(7),
        sampleCount = stmt.getInt(8),
        gpsPointCount = stmt.getInt(9),
        distanceCm = if (stmt.isNull(10)) null else stmt.getLong(10),
        movingDurationMs = stmt.getLong(11),
        avgSpeedCentiKmh = stmt.getInt(12),
        maxSpeedCentiKmh = stmt.getInt(13),
        batteryUsedWhMilli = stmt.getLong(14),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.favorite(entity))
    }
    SyncTable.BOARD_CONFIG_SCHEMAS -> queryRows(
      conn,
      "SELECT sync_seq, schema_hash, raw_xml, created_at FROM board_config_schemas " +
        "WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = BoardConfigSchemaEntity(stmt.getText(1), stmt.getText(2), stmt.getLong(3))
      SyncPendingRow(stmt.getLong(0), SyncWire.boardConfigSchema(entity))
    }
    SyncTable.BOARD_CONFIG_REVISIONS -> queryRows(
      conn,
      "SELECT id, uuid, board_id, refloat_version, schema_hash, package_signature, raw_config, source, changes_json, " +
        "tune_profile_id, created_at FROM board_config_revisions WHERE id > ? AND pulled = 0 ORDER BY id ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = BoardConfigRevisionEntity(
        id = stmt.getLong(0),
        uuid = stmt.getText(1),
        boardId = stmt.getText(2),
        refloatVersion = stmt.getText(3),
        schemaHash = stmt.getText(4),
        packageSignature = stmt.getLong(5),
        rawConfig = stmt.getBlob(6),
        source = stmt.getText(7),
        changesJson = stmt.getText(8),
        tuneProfileId = if (stmt.isNull(9)) null else stmt.getText(9),
        createdAt = stmt.getLong(10),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.boardConfigRevision(entity))
    }
    SyncTable.ACCESSORIES -> queryRows(
      conn,
      "SELECT sync_seq, accessory_id, name, firmware_version, protocol_version, device_id, capabilities_json, " +
        "enrolled_at, last_connected_at, updated_at FROM accessories WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = SavedAccessoryEntity(
        accessoryId = stmt.getText(1),
        name = stmt.getText(2),
        firmwareVersion = stmt.getText(3),
        protocolVersion = if (stmt.isNull(4)) null else stmt.getInt(4),
        deviceId = if (stmt.isNull(5)) null else stmt.getText(5),
        capabilitiesJson = stmt.getText(6),
        enrolledAt = stmt.getLong(7),
        lastConnectedAt = if (stmt.isNull(8)) null else stmt.getLong(8),
      ).also { it.updatedAt = stmt.getLong(9) }
      SyncPendingRow(stmt.getLong(0), SyncWire.accessory(entity))
    }
    SyncTable.ACCESSORY_BRAKE_LIGHT -> queryRows(
      conn,
      "SELECT sync_seq, accessory_id, capability_id, sensitivity, parked, updated_at FROM accessory_brake_light " +
        "WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = AccessoryBrakeLightEntity(
        accessoryId = stmt.getText(1),
        capabilityId = stmt.getText(2),
        sensitivity = stmt.getInt(3),
        parked = stmt.getText(4),
      ).also { it.updatedAt = stmt.getLong(5) }
      SyncPendingRow(stmt.getLong(0), SyncWire.accessoryBrakeLight(entity))
    }
    SyncTable.ACCESSORY_CAPABILITY_SETTINGS -> queryRows(
      conn,
      "SELECT sync_seq, accessory_id, capability_id, enabled, sampling_rate_hz, updated_at FROM accessory_capability_settings " +
        "WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = AccessoryCapabilitySettingsEntity(
        accessoryId = stmt.getText(1),
        capabilityId = stmt.getText(2),
        enabled = stmt.getLong(3) != 0L,
        samplingRateHz = if (stmt.isNull(4)) null else stmt.getDouble(4),
      ).also { it.updatedAt = stmt.getLong(5) }
      SyncPendingRow(stmt.getLong(0), SyncWire.accessoryCapabilitySettings(entity))
    }
    SyncTable.ACCESSORY_GROUND_CLEARANCE -> queryRows(
      conn,
      "SELECT sync_seq, accessory_id, capability_id, near_cm, far_cm, direction, strength_percent, updated_at " +
        "FROM accessory_ground_clearance WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = AccessoryGroundClearanceEntity(
        accessoryId = stmt.getText(1),
        capabilityId = stmt.getText(2),
        nearCm = stmt.getDouble(3),
        farCm = stmt.getDouble(4),
        direction = stmt.getText(5),
        strengthPercent = stmt.getInt(6),
        updatedAt = stmt.getLong(7),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.accessoryGroundClearance(entity))
    }
    SyncTable.TELEMETRY_CHUNKS, SyncTable.RIDE_TRACK_CHUNKS -> queryRows(
      conn,
      "SELECT c.sync_seq, b.id, c.minute_start_ms, c.codec_version, c.sample_count, c.first_at_ms, c.last_at_ms, " +
        "c.payload, c.updated_at, c.base_updated_at, c.id FROM ${table.cursorName} c INNER JOIN boards b ON b.key = c.board_key " +
        "WHERE c.sync_seq > ? AND ${SyncSchema.dirtyChunkSql("c")} ORDER BY c.sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val chunk = SyncMinuteChunk(
        boardId = stmt.getText(1),
        minuteStartMs = stmt.getLong(2),
        codecVersion = stmt.getInt(3),
        sampleCount = stmt.getInt(4),
        firstAtMs = stmt.getLong(5),
        lastAtMs = stmt.getLong(6),
        payload = stmt.getBlob(7),
        updatedAt = stmt.getLong(8),
        baseUpdatedAt = if (stmt.isNull(9)) null else stmt.getLong(9),
      )
      SyncPendingRow(
        cursor = stmt.getLong(0),
        json = SyncWire.minuteChunk(table, chunk, sendsBase),
        chunk = if (!sendsBase) null else {
          SyncUploadedChunk(SyncChunkKey(table, chunk.boardId, chunk.minuteStartMs), stmt.getLong(10), chunk.updatedAt, chunk.baseUpdatedAt)
        },
      )
    }
    SyncTable.RIDE_TRACK_POINTS -> queryRows(
      conn,
      "SELECT p.id, b.id, p.fix_at_ms, p.latitude_e7, p.longitude_e7, p.accuracy_cm, p.gps_speed_centi_mps, " +
        "p.bearing_centi_deg, p.altitude_cm FROM ride_track_points p INNER JOIN boards b ON b.key = p.board_key " +
        "WHERE p.id > ? AND p.pulled = 0 ORDER BY p.id ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val point = RideTrackPoint(
        id = stmt.getLong(0),
        boardId = stmt.getText(1),
        fixAtMs = stmt.getLong(2),
        latitudeE7 = stmt.getInt(3),
        longitudeE7 = stmt.getInt(4),
        accuracyCm = if (stmt.isNull(5)) null else stmt.getInt(5),
        gpsSpeedCentiMps = if (stmt.isNull(6)) null else stmt.getInt(6),
        bearingCentiDeg = if (stmt.isNull(7)) null else stmt.getInt(7),
        altitudeCm = if (stmt.isNull(8)) null else stmt.getInt(8),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.rideTrackPoint(point))
    }
    SyncTable.TELEMETRY_MINUTE_BUCKETS -> queryRows(
      conn,
      "SELECT sync_seq, board_id, bucket_start_ms, updated_at, sample_count, first_sample_at_ms, last_sample_at_ms, " +
        "sum_abs_speed_centi_kmh, moving_speed_sample_count, sum_moving_abs_speed_centi_kmh, max_abs_speed_centi_kmh, " +
        "min_battery_voltage_mv, max_motor_current_abs_ma, max_battery_current_abs_ma, battery_used_wh_milli, " +
        "battery_regen_wh_milli, max_duty_abs_permille, first_odometer_cm, last_odometer_cm, gps_point_count, " +
        "precise_gps_point_count, gps_distance_cm, max_gps_speed_centi_mps, max_temp_mosfet_deci_c, " +
        "max_temp_motor_deci_c, first_latitude_e7, first_longitude_e7, first_moving_at_ms, last_moving_at_ms, " +
        "route_preview FROM telemetry_minute_buckets WHERE sync_seq > ? AND board_id != '' ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = TelemetryMinuteBucketEntity(
        bucketStartMs = stmt.getLong(2),
        boardId = stmt.getText(1),
        sampleCount = stmt.getInt(4),
        firstSampleAtMs = stmt.getLong(5),
        lastSampleAtMs = stmt.getLong(6),
        sumAbsSpeedCentiKmh = stmt.getLong(7),
        movingSpeedSampleCount = if (stmt.isNull(8)) null else stmt.getInt(8),
        sumMovingAbsSpeedCentiKmh = if (stmt.isNull(9)) null else stmt.getLong(9),
        maxAbsSpeedCentiKmh = stmt.getInt(10),
        minBatteryVoltageMv = if (stmt.isNull(11)) null else stmt.getInt(11),
        maxMotorCurrentAbsMa = stmt.getInt(12),
        maxBatteryCurrentAbsMa = stmt.getInt(13),
        batteryUsedWhMilli = stmt.getLong(14),
        batteryRegenWhMilli = stmt.getLong(15),
        maxDutyAbsPermille = stmt.getInt(16),
        firstOdometerCm = if (stmt.isNull(17)) null else stmt.getLong(17),
        lastOdometerCm = if (stmt.isNull(18)) null else stmt.getLong(18),
        gpsPointCount = stmt.getInt(19),
        preciseGpsPointCount = stmt.getInt(20),
        gpsDistanceCm = stmt.getLong(21),
        maxGpsSpeedCentiMps = if (stmt.isNull(22)) null else stmt.getInt(22),
        maxTempMosfetDeciC = if (stmt.isNull(23)) null else stmt.getInt(23),
        maxTempMotorDeciC = if (stmt.isNull(24)) null else stmt.getInt(24),
        firstLatitudeE7 = if (stmt.isNull(25)) null else stmt.getInt(25),
        firstLongitudeE7 = if (stmt.isNull(26)) null else stmt.getInt(26),
        firstMovingAtMs = if (stmt.isNull(27)) null else stmt.getLong(27),
        lastMovingAtMs = if (stmt.isNull(28)) null else stmt.getLong(28),
        routePreview = if (stmt.isNull(29)) null else stmt.getText(29),
      ).also { it.updatedAt = stmt.getLong(3) }
      SyncPendingRow(stmt.getLong(0), SyncWire.telemetryMinuteBucket(entity))
    }
    SyncTable.TELEMETRY_MARKERS -> queryRows(
      conn,
      "SELECT id, occurred_at_ms, elapsed_realtime_ms, type, board_id, message, gap_ms " +
        "FROM telemetry_markers WHERE id > ? AND pulled = 0 ORDER BY id ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = TelemetryMarkerEntity(
        id = stmt.getLong(0),
        occurredAtMs = stmt.getLong(1),
        elapsedRealtimeMs = stmt.getLong(2),
        type = stmt.getText(3),
        boardId = if (stmt.isNull(4)) null else stmt.getText(4),
        message = if (stmt.isNull(5)) null else stmt.getText(5),
        gapMs = if (stmt.isNull(6)) null else stmt.getLong(6),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.telemetryMarker(entity))
    }
    SyncTable.DIAGNOSTIC_EVENTS -> queryRows(
      conn,
      "SELECT id, occurred_at_ms, elapsed_realtime_ms, event_name, operation, phase, board_id, message, properties_json " +
        "FROM diagnostic_events WHERE id > ? ORDER BY id ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = DiagnosticEventEntity(
        id = stmt.getLong(0),
        occurredAtMs = stmt.getLong(1),
        elapsedRealtimeMs = stmt.getLong(2),
        eventName = stmt.getText(3),
        operation = if (stmt.isNull(4)) null else stmt.getText(4),
        phase = if (stmt.isNull(5)) null else stmt.getText(5),
        boardId = if (stmt.isNull(6)) null else stmt.getText(6),
        message = if (stmt.isNull(7)) null else stmt.getText(7),
        propertiesJson = stmt.getText(8),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.diagnosticEvent(entity))
    }
    SyncTable.VESC_FAULT_OCCURRENCES -> queryRows(
      conn,
      "SELECT sync_seq, id, board_id, code, occurred_at, last_observed_at, cleared_at, dismissed, updated_at " +
        "FROM vesc_fault_occurrences WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = VescFaultOccurrenceEntity(
        id = stmt.getText(1),
        boardId = stmt.getText(2),
        code = stmt.getInt(3),
        occurredAtMs = stmt.getLong(4),
        lastObservedAtMs = stmt.getLong(5),
        clearedAtMs = if (stmt.isNull(6)) null else stmt.getLong(6),
        dismissed = stmt.getLong(7) != 0L,
      ).also { it.updatedAt = stmt.getLong(8) }
      SyncPendingRow(stmt.getLong(0), SyncWire.vescFaultOccurrence(entity))
    }
    SyncTable.VESC_FAULT_CAPTURES -> queryRows(
      conn,
      "SELECT sync_seq, occurrence_id, board_id, started_at, opened_at, sample_count, updated_at " +
        "FROM vesc_fault_captures WHERE sync_seq > ? ORDER BY sync_seq ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = VescFaultCaptureEntity(
        occurrenceId = stmt.getText(1),
        boardId = stmt.getText(2),
        startedAtMs = stmt.getLong(3),
        openedAtMs = stmt.getLong(4),
        sampleCount = stmt.getInt(5),
      ).also { it.updatedAt = stmt.getLong(6) }
      SyncPendingRow(stmt.getLong(0), SyncWire.vescFaultCapture(entity))
    }
    SyncTable.VESC_FAULT_CAPTURE_SAMPLES -> queryRows(
      conn,
      "SELECT id, occurrence_id, captured_at, speed, duty_cycle, erpm, battery_voltage, battery_current, " +
        "motor_current, temp_mosfet, temp_motor, pitch, roll, balance_pitch, adc1, adc2, state " +
        "FROM vesc_fault_capture_samples WHERE id > ? AND pulled = 0 ORDER BY id ASC LIMIT ?",
      cursor,
      limit,
    ) { stmt ->
      val entity = VescFaultCaptureSampleEntity(
        id = stmt.getLong(0),
        occurrenceId = stmt.getText(1),
        capturedAtMs = stmt.getLong(2),
        speed = if (stmt.isNull(3)) null else stmt.getDouble(3),
        dutyCycle = if (stmt.isNull(4)) null else stmt.getDouble(4),
        erpm = if (stmt.isNull(5)) null else stmt.getDouble(5),
        batteryVoltage = if (stmt.isNull(6)) null else stmt.getDouble(6),
        batteryCurrent = if (stmt.isNull(7)) null else stmt.getDouble(7),
        motorCurrent = if (stmt.isNull(8)) null else stmt.getDouble(8),
        tempMosfet = if (stmt.isNull(9)) null else stmt.getDouble(9),
        tempMotor = if (stmt.isNull(10)) null else stmt.getDouble(10),
        pitch = if (stmt.isNull(11)) null else stmt.getDouble(11),
        roll = if (stmt.isNull(12)) null else stmt.getDouble(12),
        balancePitch = if (stmt.isNull(13)) null else stmt.getDouble(13),
        adc1 = if (stmt.isNull(14)) null else stmt.getDouble(14),
        adc2 = if (stmt.isNull(15)) null else stmt.getDouble(15),
        state = if (stmt.isNull(16)) null else stmt.getInt(16),
      )
      SyncPendingRow(stmt.getLong(0), SyncWire.vescFaultCaptureSample(entity))
    }
    SyncTable.DELETE_ACTIONS -> emptyList()
  }

  private suspend fun maxSkippedCursor(
    conn: PooledConnection,
    table: SyncTable,
    cursor: Long,
  ): Long? {
    val sql = when (table) {
      SyncTable.APP_SETTINGS -> "SELECT MAX(sync_seq) FROM app_settings WHERE sync_seq > ?"
      SyncTable.TELEMETRY_CHUNKS, SyncTable.RIDE_TRACK_CHUNKS -> "SELECT MAX(sync_seq) FROM ${table.cursorName} WHERE sync_seq > ?"
      SyncTable.RIDE_TRACK_POINTS -> "SELECT MAX(id) FROM ride_track_points WHERE id > ?"
      SyncTable.BOARD_CONFIG_REVISIONS -> "SELECT MAX(id) FROM board_config_revisions WHERE id > ?"
      SyncTable.TELEMETRY_MARKERS -> "SELECT MAX(id) FROM telemetry_markers WHERE id > ?"
      SyncTable.VESC_FAULT_CAPTURE_SAMPLES -> "SELECT MAX(id) FROM vesc_fault_capture_samples WHERE id > ?"
      SyncTable.TELEMETRY_MINUTE_BUCKETS -> "SELECT MAX(sync_seq) FROM telemetry_minute_buckets WHERE sync_seq > ?"
      else -> return null
    }
    return conn.usePrepared(sql) { stmt ->
      stmt.bindLong(1, cursor)
      if (!stmt.step() || stmt.isNull(0)) null else stmt.getLong(0)
    }
  }

  private suspend fun queryRows(
    conn: PooledConnection,
    sql: String,
    cursor: Long,
    limit: Int,
    mapper: (androidx.sqlite.SQLiteStatement) -> SyncPendingRow?,
  ): List<SyncPendingRow> = conn.usePrepared(sql) { stmt ->
    stmt.bindLong(1, cursor)
    stmt.bindLong(2, limit.toLong())
    buildList {
      while (stmt.step()) {
        mapper(stmt)?.let(::add)
      }
    }
  }

  private companion object {
    const val SYNC_WIFI_ONLY_KEY = "syncWifiOnly"
    const val SYNC_RIDES_ENABLED_KEY = "syncRidesEnabled"
    const val SYNC_PLACES_ENABLED_KEY = "syncPlacesEnabled"
    const val SYNC_OFF_KEY = "syncOff"
    const val UNFINISHED_RIDES_PULL_SQL = "SELECT 1 FROM sync_pull_cursors WHERE tier = 'rides' AND has_more = 1"
    val RIDES_ACTION_TARGETS_SQL = RIDES_SYNC_ACTION_TARGETS.joinToString(", ") { "'$it'" }
    val PLACES_ACTION_TARGETS_SQL = PLACES_SYNC_ACTION_TARGETS.joinToString(", ") { "'$it'" }
    val LOCAL_APP_SETTINGS_FILTER_SQL =
      SyncActionLog.LOCAL_ONLY_APP_SETTING_PREFIXES.joinToString(" AND ") { "key NOT GLOB '$it*'" } +
        " AND key NOT IN (${SyncActionLog.LOCAL_ONLY_APP_SETTINGS.sorted().joinToString(", ") { "'$it'" }})"
  }
}
