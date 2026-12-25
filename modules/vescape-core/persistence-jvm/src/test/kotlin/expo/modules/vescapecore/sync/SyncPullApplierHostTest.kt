package expo.modules.vescapecore.sync

import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useReaderConnection
import androidx.room.useWriterConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescapeRoomDatabase
import java.io.File
import java.util.Base64
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/persistence-macos/SyncPullApplierContract.swift `runSyncPullApplierContract`
 */
class SyncPullApplierHostTest {
  private val fixture = JSONObject(File("../shared/sync-pull-contract.json").readText())
  private val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
  private val nowMs = 50_000L

  private class Harness(val room: VescapeRoomDatabase) {
    val fence = DatabaseReplacementFence()
    val store = SyncStore({ room }, fence)
    val applier = SyncPullApplier({ room }, fence)
    lateinit var binding: SyncBinding

    suspend fun apply(page: SyncPullPage, nowMs: Long, binding: SyncBinding = this.binding): SyncPullResult =
      applier.apply(page, fence.ticket(), binding, nowMs)

    suspend fun sql(statement: String) = room.useWriterConnection { it.execSQL(statement) }

    suspend fun long(sql: String): Long? = room.useReaderConnection { connection ->
      connection.usePrepared(sql) { stmt -> if (stmt.step() && !stmt.isNull(0)) stmt.getLong(0) else null }
    }

    suspend fun text(sql: String): String? = room.useReaderConnection { connection ->
      connection.usePrepared(sql) { stmt -> if (stmt.step() && !stmt.isNull(0)) stmt.getText(0) else null }
    }

    suspend fun blob(sql: String): ByteArray = room.useReaderConnection { connection ->
      connection.usePrepared(sql) { stmt -> stmt.step(); stmt.getBlob(0) }
    }

    suspend fun count(table: String): Long = long("SELECT COUNT(*) FROM $table")!!

    suspend fun totalRows(): Long =
      SYNC_PULL_SPECS.sumOf { count(it.sqlTable) } + count("sync_pull_cursors") + count("sync_actions")
  }

  private fun harness(block: suspend Harness.() -> Unit) = runBlocking {
    val room = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>()
      .addCallback(SyncSchema.onCreate)
      .setDriver(BundledSQLiteDriver())
      .build()
    try {
      val harness = Harness(room)
      harness.binding = harness.store.bindAccount("acct-1", "https://sync.example", 1L).binding
      harness.block()
    } finally {
      room.close()
    }
  }

  private fun section(name: String): JSONObject = JSONObject(fixture.getJSONObject(name).toString())

  private fun page(json: JSONObject): SyncPullPage = requireNotNull(SyncPullPage.parse(json.toString())) { "page decodes" }

  private fun page(tier: String, nextSeq: Long, vararg rows: Pair<String, List<JSONObject>>): SyncPullPage =
    page(
      JSONObject()
        .put("tier", tier)
        .put("nextSeq", nextSeq)
        .put("hasMore", false)
        .put("rows", JSONObject().apply { rows.forEach { (table, items) -> put(table, JSONArray(items)) } }),
    )

  private fun row(sectionName: String, table: String, index: Int = 0, vararg overrides: Pair<String, Any?>): JSONObject =
    JSONObject(fixture.getJSONObject(sectionName).getJSONObject("rows").getJSONArray(table).getJSONObject(index).toString())
      .apply { overrides.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) } }

  private fun json(vararg fields: Pair<String, Any?>) =
    JSONObject().apply { fields.forEach { (key, value) -> put(key, value ?: JSONObject.NULL) } }

  @Test fun fullCoreRidesAndPlacesPagesApplyAdvanceCursorsAndLeaveNothingPending() = harness {
    val core = apply(page(section("core")), nowMs)
    val rides = apply(page(section("rides")), nowMs)
    val places = apply(page(section("places")), nowMs)
    assertTrue(core.applied && rides.applied && places.applied)
    assertEquals(setOf(SyncTable.PLACES), places.mutatedTables)
    assertTrue(core.appliedRows > 0 && rides.appliedRows > 0)
    assertTrue(SyncTable.BOARDS in core.mutatedTables)
    assertTrue(rides.mutatedTables.containsAll(listOf(SyncTable.TELEMETRY_CHUNKS, SyncTable.TELEMETRY_MINUTE_BUCKETS)))
    assertEquals(22L, long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'core'"))
    assertEquals(37L, long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'rides'"))
    assertEquals(41L, long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'places'"))
    assertEquals(0, store.pendingCount())
    assertEquals(0L, count("sync_actions"))
    assertEquals(0L, long("SELECT value FROM sync_sequences WHERE name = 'pull_active'"))

    assertEquals("Onewheel", text("SELECT name FROM boards WHERE id = '$boardId'"))
    assertEquals(1200L, long("SELECT deleted_at FROM boards WHERE id = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'"))
    assertEquals(1L, long("SELECT enabled FROM alerts WHERE id = 'alert-1'"))
    assertArrayEquals(byteArrayOf(1, 2, 3, 4), blob("SELECT raw_config FROM board_config_revisions"))
    assertEquals(-1234567890123L, long("SELECT package_signature FROM board_config_revisions"))
    assertEquals(900L, long("SELECT occurred_at FROM vesc_fault_occurrences WHERE id = 'fault-1'"))
    assertEquals(2L, count("telemetry_markers"))
    assertEquals(1L, count("vesc_fault_capture_samples"))
    for (spec in SYNC_PULL_SPECS.filter { it.write == SyncPullWrite.UPSERT }) {
      assertEquals("${spec.sqlTable} keeps sync_seq 0", 0L, long("SELECT COALESCE(MAX(sync_seq), 0) FROM ${spec.sqlTable}"))
    }
    assertEquals(1000L, long("SELECT updated_at FROM tune_profiles WHERE id = 'tune-1'"))
    assertEquals(90000L, long("SELECT updated_at FROM telemetry_chunks"))
    assertEquals("home", text("SELECT icon FROM places WHERE id = 'zone-1'"))
    assertEquals("coffee", text("SELECT icon FROM places WHERE id = 'place-cafe'"))
    assertEquals(250L, long("SELECT privacy_radius_meters FROM places WHERE id = 'zone-1'"))
  }

  @Test fun ridesPagesIgnoreLegacyPrivacyZonesServedToOlderApps() = harness {
    apply(page(section("places")), nowMs)
    val legacy = apply(
      page(
        "rides", 38,
        "privacyZones" to listOf(row("rides", "privacyZones", 0, "name" to "Legacy Name", "updatedAt" to 5000)),
        "deleteActions" to listOf(json("target" to "privacyZone", "id" to "place-cafe", "deletedAt" to 5000)),
      ),
      nowMs,
    )
    assertTrue(legacy.applied)
    assertEquals(0, legacy.appliedRows)
    assertEquals("Home", text("SELECT name FROM places WHERE id = 'zone-1'"))
    assertNotNull(text("SELECT id FROM places WHERE id = 'place-cafe'"))
    assertEquals(38L, long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'rides'"))
  }

  @Test fun pulledHomeWithAnotherIdDemotesTheLosingHomeToCustom() = harness {
    suspend fun insertLocalHome(id: String, updatedAt: Long) = sql(
      "INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) " +
        "VALUES ('$id', 'home', 'Local Home', 'home', 100, 200, 1, 150, 500, $updatedAt)",
    )
    insertLocalHome("home-local", 500)
    apply(page("places", 1, "places" to listOf(row("places", "places", 0))), nowMs)
    assertEquals("custom", text("SELECT preset FROM places WHERE id = 'home-local'"))
    assertEquals(1L, long("SELECT privacy_zone_enabled FROM places WHERE id = 'home-local'"))
    assertEquals("zone-1", text("SELECT id FROM places WHERE preset = 'home'"))

    sql("DELETE FROM places")
    insertLocalHome("home-local", 5000)
    val stale = apply(page("places", 2, "places" to listOf(row("places", "places", 0))), nowMs)
    assertTrue(stale.applied)
    assertEquals("home-local", text("SELECT id FROM places WHERE preset = 'home'"))
    assertEquals("custom", text("SELECT preset FROM places WHERE id = 'zone-1'"))
    assertEquals(2L, long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'places'"))
    assertEquals(0L, count("sync_actions"))

    sql("DELETE FROM places")
    insertLocalHome("zzz-local", 1000)
    apply(page("places", 3, "places" to listOf(row("places", "places", 0))), nowMs)
    assertEquals("zzz-local", text("SELECT id FROM places WHERE preset = 'home'"))
    assertEquals("custom", text("SELECT preset FROM places WHERE id = 'zone-1'"))
  }

  @Test fun pulledHomeOlderThanTheSameLocalRowLeavesOtherPlacesAlone() = harness {
    sql(
      "INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) " +
        "VALUES ('zone-1', 'custom', 'Renamed', 'pin', 100, 200, 1, 150, 500, 9000), " +
        "('home-local', 'home', 'Local Home', 'home', 100, 200, 1, 150, 500, 500)",
    )
    apply(page("places", 1, "places" to listOf(row("places", "places", 0))), nowMs)
    assertEquals("home-local", text("SELECT id FROM places WHERE preset = 'home'"))
    assertEquals("Renamed", text("SELECT name FROM places WHERE id = 'zone-1'"))
  }

  @Test fun accountSwitchSuppressesPriorRowsAndClearsRidesConsent() = harness {
    apply(page(section("core")), nowMs)
    apply(page(section("rides")), nowMs)
    val dao = room.vescapeDao()
    dao.upsertAppSetting(AppSettingEntity("units", "\"imperial\"", 2000))
    dao.upsertAppSetting(AppSettingEntity("syncRidesEnabled", "true", 2000))
    dao.upsertAppSetting(AppSettingEntity("syncPlacesEnabled", "true", 2000))
    dao.upsertAppSetting(AppSettingEntity("syncRidesBannerDismissed", "true", 2000))
    sql(
      "INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) " +
        "VALUES ('zone-a', 'custom', 'Custom A', 'coffee', 100, 200, 1, 150, 2000, 2000)",
    )
    val boardKey = long("SELECT key FROM boards WHERE id = '$boardId'")!!
    sql(
      "INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7, accuracy_cm, gps_speed_centi_mps, bearing_centi_deg, altitude_cm) " +
        "VALUES ($boardKey, 750000, 100, 200, 500, 0, 0, 0)",
    )
    assertTrue(store.pendingCount() >= 3)

    assertTrue(store.bindAccount("acct-2", "https://sync.example", 2L).resetOccurred)

    assertEquals(0, store.pendingCount())
    assertFalse(store.readSyncRidesEnabled())
    assertFalse(store.readSyncPlacesEnabled())
    assertNull(text("SELECT value_json FROM app_settings WHERE key = 'syncRidesEnabled'"))
    assertNull(text("SELECT value_json FROM app_settings WHERE key = 'syncRidesBannerDismissed'"))
    assertNotNull(text("SELECT id FROM places WHERE id = 'zone-a'"))

    dao.upsertAppSetting(AppSettingEntity("units", "\"metric\"", 3000))
    assertEquals(1, store.pendingCount())
  }

  @Test fun localRestoreResetReArmsPulledRowsKeepingUpdatedAt() = harness {
    apply(page(section("core")), nowMs)
    apply(page(section("rides")), nowMs)
    assertEquals(0, store.pendingCount())
    val tuneUpdatedAt = long("SELECT updated_at FROM tune_profiles WHERE id = 'tune-1'")
    val chunkUpdatedAt = long("SELECT updated_at FROM telemetry_chunks")
    val boardUpdatedAt = long("SELECT updated_at FROM boards WHERE id = '$boardId'")

    SyncSchema.RESTORE_RESET_SQL.forEach { sql(it) }
    assertFalse(store.bindAccount(binding.accountId, binding.serverBaseUrl, 2L).resetOccurred)

    for (table in SyncSchema.MUTABLE_TABLES + SyncSchema.INSERT_ONLY_SEQ_TABLES) {
      assertEquals("$table is re-armed", 0L, long("SELECT COUNT(*) FROM $table WHERE sync_seq = 0"))
    }
    for (table in SyncSchema.PULLED_FLAG_TABLES) {
      assertEquals("$table is re-armed", 0L, long("SELECT COUNT(*) FROM $table WHERE pulled = 1"))
    }
    val maxSeq = (SyncSchema.MUTABLE_TABLES + SyncSchema.INSERT_ONLY_SEQ_TABLES).maxOf { long("SELECT COALESCE(MAX(sync_seq), 0) FROM $it")!! }
    assertTrue(long("SELECT value FROM sync_sequences WHERE name = 'global'")!! >= maxSeq)
    assertEquals(0L, long("SELECT value FROM sync_sequences WHERE name = 'pull_active'"))
    assertTrue(store.pendingCount() >= count("tune_profiles") + count("telemetry_chunks") + count("ride_track_points"))
    assertEquals(tuneUpdatedAt, long("SELECT updated_at FROM tune_profiles WHERE id = 'tune-1'"))
    assertEquals(chunkUpdatedAt, long("SELECT updated_at FROM telemetry_chunks"))
    assertEquals(boardUpdatedAt, long("SELECT updated_at FROM boards WHERE id = '$boardId'"))
  }

  @Test fun lastWriterWinsAndTiesGoToTheServer() = harness {
    sql("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"imperial\"', 2000)")
    assertEquals(1, store.pendingCount())
    apply(page("core", 1, "appSettings" to listOf(row("core", "appSettings", 0, "valueJson" to "\"older\"", "updatedAt" to 1999))), nowMs)
    assertEquals("\"imperial\"", text("SELECT value_json FROM app_settings WHERE key = 'units'"))
    assertEquals(1, store.pendingCount())
    apply(page("core", 2, "appSettings" to listOf(row("core", "appSettings", 0, "valueJson" to "\"tie\"", "updatedAt" to 2000))), nowMs)
    assertEquals("\"tie\"", text("SELECT value_json FROM app_settings WHERE key = 'units'"))
    assertEquals(0L, long("SELECT sync_seq FROM app_settings WHERE key = 'units'"))
    assertEquals(0, store.pendingCount())
  }

  @Test fun placeholderBoardIsReplacedAndRestoredKeepingItsKey() = harness {
    apply(page(section("rides")), nowMs)
    assertEquals("VESC Board", text("SELECT name FROM boards WHERE id = '$boardId'"))
    assertEquals(0L, long("SELECT updated_at FROM boards WHERE id = '$boardId'"))
    assertEquals(nowMs, long("SELECT deleted_at FROM boards WHERE id = '$boardId'"))
    assertNull(text("SELECT ble_id FROM boards WHERE id = '$boardId'"))
    val key = long("SELECT key FROM boards WHERE id = '$boardId'")
    assertEquals(key, long("SELECT board_key FROM telemetry_chunks"))
    assertEquals(key, long("SELECT board_key FROM ride_track_points"))

    apply(page(section("core")), nowMs)
    assertEquals("Onewheel", text("SELECT name FROM boards WHERE id = '$boardId'"))
    assertNull(long("SELECT deleted_at FROM boards WHERE id = '$boardId'"))
    assertEquals(key, long("SELECT key FROM boards WHERE id = '$boardId'"))
  }

  @Test fun localHardwareIdsAreNeverPulled() = harness {
    apply(page(section("core")), nowMs)
    assertNull(text("SELECT ble_id FROM boards WHERE id = '$boardId'"))
    assertNull(text("SELECT device_id FROM accessories WHERE accessory_id = 'acc-1'"))
    sql("UPDATE boards SET ble_id = 'LOCAL-BLE' WHERE id = '$boardId'")
    sql("UPDATE accessories SET device_id = 'LOCAL-DEVICE' WHERE accessory_id = 'acc-1'")
    val key = long("SELECT key FROM boards WHERE id = '$boardId'")
    apply(
      page(
        "core", 30,
        "boards" to listOf(row("core", "boards", 0, "name" to "Renamed", "updatedAt" to 9_000_000_000_000L)),
        "accessories" to listOf(row("core", "accessories", 0, "name" to "Front light", "updatedAt" to 9_000_000_000_000L)),
      ),
      nowMs,
    )
    assertEquals("Renamed", text("SELECT name FROM boards WHERE id = '$boardId'"))
    assertEquals("LOCAL-BLE", text("SELECT ble_id FROM boards WHERE id = '$boardId'"))
    assertEquals(key, long("SELECT key FROM boards WHERE id = '$boardId'"))
    assertEquals("Front light", text("SELECT name FROM accessories WHERE accessory_id = 'acc-1'"))
    assertEquals("LOCAL-DEVICE", text("SELECT device_id FROM accessories WHERE accessory_id = 'acc-1'"))
  }

  @Test fun phoneLocalSettingsAreNeverPulledOrPushed() = harness {
    val dao = room.vescapeDao()
    val local = listOf("selectedBoardId", "wearComplication", "maintenanceJob.cleanup", "syncRidesEnabled")
    local.forEach { dao.upsertAppSetting(AppSettingEntity(it, "\"local\"", 10)) }
    assertEquals(0, store.pendingCount())
    apply(
      page(
        "core", 5,
        "appSettings" to local.map { json("key" to it, "valueJson" to "\"remote\"", "updatedAt" to 99) },
        "deleteActions" to local.map { json("target" to "appSetting", "key" to it, "deletedAt" to 99) },
      ),
      nowMs,
    )
    local.forEach { assertEquals(it, "\"local\"", text("SELECT value_json FROM app_settings WHERE key = '$it'")) }
    dao.upsertAppSetting(AppSettingEntity("units", "\"metric\"", 10))
    assertEquals(1, store.pendingCount())
  }

  @Test fun appendOnlyRowsDedupeAndPulledRowsNeverEcho() = harness {
    sql(
      "INSERT INTO telemetry_markers (occurred_at_ms, elapsed_realtime_ms, type, board_id, message, gap_ms) " +
        "VALUES (61000, 1, 'recording-started', NULL, NULL, NULL)",
    )
    apply(page(section("core")), nowMs)
    apply(page(section("rides")), nowMs)
    val counts = listOf("board_config_schemas", "board_config_revisions", "ride_track_points", "telemetry_markers", "vesc_fault_capture_samples")
      .associateWith { count(it) }
    assertEquals(2L, counts["telemetry_markers"])
    assertEquals(1L, long("SELECT COUNT(*) FROM telemetry_markers WHERE pulled = 0"))
    val again = apply(page(section("rides")), nowMs)
    apply(page(section("core")), nowMs)
    counts.forEach { (table, expected) -> assertEquals(table, expected, count(table)) }
    assertFalse(SyncTable.RIDE_TRACK_POINTS in again.mutatedTables)
    for (table in SyncSchema.PULLED_FLAG_TABLES) {
      val local = if (table == "telemetry_markers") 1L else 0L
      assertEquals("$table pulled rows are flagged", local, long("SELECT COUNT(*) FROM $table WHERE pulled = 0"))
    }
    assertEquals(1, store.pendingCount())
  }

  @Test fun entityDeletesRespectUpdatedAtAndRangeDeletesKeepFavorites() = harness {
    apply(
      page(
        "core", 3,
        "appSettings" to listOf(
          json("key" to "old", "valueJson" to "1", "updatedAt" to 1200),
          json("key" to "new", "valueJson" to "1", "updatedAt" to 1400),
        ),
        "boards" to listOf(
          row("core", "boards", 0, "updatedAt" to 1200),
          row("core", "boards", 1, "id" to "board-newer", "deletedAt" to null, "updatedAt" to 1400),
          row("core", "boards", 1, "id" to "board-gone", "deletedAt" to 1250, "updatedAt" to 1250),
        ),
      ),
      nowMs,
    )
    val deletes = apply(
      page(
        "core", 4,
        "deleteActions" to listOf(
          json("target" to "appSetting", "key" to "old", "deletedAt" to 1300),
          json("target" to "appSetting", "key" to "new", "deletedAt" to 1300),
          json("target" to "board", "id" to boardId, "deletedAt" to 1300),
          json("target" to "board", "id" to "board-newer", "deletedAt" to 1300),
          json("target" to "board", "id" to "board-gone", "deletedAt" to 1300),
        ),
      ),
      nowMs,
    )
    assertTrue(deletes.mutatedTables.containsAll(listOf(SyncTable.APP_SETTINGS, SyncTable.BOARDS)))
    assertEquals(setOf("old"), deletes.mutatedSettingKeys)
    assertNull(text("SELECT key FROM app_settings WHERE key = 'old'"))
    assertNotNull(text("SELECT key FROM app_settings WHERE key = 'new'"))
    assertEquals(1300L, long("SELECT deleted_at FROM boards WHERE id = '$boardId'"))
    assertEquals(1300L, long("SELECT deleted_at FROM boards WHERE id = 'board-newer'"))
    assertEquals(1400L, long("SELECT updated_at FROM boards WHERE id = 'board-newer'"))
    assertEquals(1250L, long("SELECT deleted_at FROM boards WHERE id = 'board-gone'"))

    val chunk = row("rides", "telemetryChunks")
    apply(
      page(
        "rides", 5,
        "favorites" to listOf(row("rides", "favorites")),
        "telemetryChunks" to listOf(
          chunk,
          JSONObject(chunk.toString()).put("minuteStartMs", 600000).put("firstAtMs", 600100).put("lastAtMs", 629900),
          JSONObject(chunk.toString()).put("minuteStartMs", 780000).put("firstAtMs", 780100).put("lastAtMs", 809900),
        ),
      ),
      nowMs,
    )
    val range = apply(
      page(
        "rides", 6,
        "deleteActions" to listOf(
          json("target" to "telemetryRange", "scope" to "all", "startMs" to 0, "endMs" to 9_007_199_254_740_991L, "deletedAt" to 700000),
        ),
      ),
      nowMs,
    )
    assertTrue(SyncTable.TELEMETRY_CHUNKS in range.mutatedTables)
    assertEquals(2L, count("telemetry_chunks"))
    assertEquals(1L, long("SELECT COUNT(*) FROM telemetry_chunks WHERE minute_start_ms = 60000"))
    assertEquals(1L, long("SELECT COUNT(*) FROM telemetry_chunks WHERE minute_start_ms = 780000"))
    assertEquals(1L, count("favorites"))
    assertEquals(0L, count("sync_actions"))
  }

  private fun trackChunk(fixes: List<RideTrackFix>, updatedAt: Long): JSONObject = row(
    "rides", "rideTrackChunks", 0,
    "sampleCount" to fixes.size, "firstAtMs" to fixes.first().fixAtMs, "lastAtMs" to fixes.last().fixAtMs,
    "payload" to Base64.getEncoder().encodeToString(RideTrackChunkCodec.encode(fixes)), "updatedAt" to updatedAt,
  )

  private fun trackFix(atMs: Long) = RideTrackFix(atMs, 10_000_000 + atMs.toInt(), 20_000_000, 400, null, null, null)

  private fun trackPoint(atMs: Long) =
    row("rides", "rideTrackPoints", 0, "fixAtMs" to atMs, "latitudeE7" to 10_000_000 + atMs, "longitudeE7" to 20_000_000)

  @Test fun pulledTrackChunkReplacesItsPointsAndLatePointsDoNotReturn() = harness {
    val fixes = listOf(1_000L, 2_000L, 3_000L)
    apply(page("rides", 1, "rideTrackPoints" to (fixes + 2_500L).map(::trackPoint)), nowMs)
    assertEquals(4L, count("ride_track_points"))

    val chunk = trackChunk(fixes.map(::trackFix), 90_000)
    val result = apply(page("rides", 2, "rideTrackChunks" to listOf(chunk)), nowMs)
    assertTrue(SyncTable.RIDE_TRACK_CHUNKS in result.mutatedTables)
    assertEquals("a point the chunk lacks stays", 2_500L, long("SELECT group_concat(fix_at_ms) FROM ride_track_points"))

    apply(page("rides", 3, "rideTrackPoints" to fixes.map(::trackPoint)), nowMs)
    assertEquals(1L, count("ride_track_points"))
    assertEquals(4L, room.vescapeDao().countRideTrackPoints())

    apply(page("rides", 4, "rideTrackChunks" to listOf(trackChunk(listOf(trackFix(1_000)), 80_000))), nowMs)
    assertEquals("an older chunk loses", 3L, long("SELECT sample_count FROM ride_track_chunks"))
    assertEquals(0, SyncStore({ room }, tables = listOf(SyncTable.RIDE_TRACK_CHUNKS, SyncTable.RIDE_TRACK_POINTS)).pendingCount())
  }

  @Test fun pulledTrackChunkThisAppCannotReadKeepsThePoints() = harness {
    apply(page("rides", 1, "rideTrackPoints" to listOf(trackPoint(58_000))), nowMs)
    assertTrue(apply(page("rides", 2, "rideTrackChunks" to listOf(row("rides", "rideTrackChunks"))), nowMs).applied)
    assertEquals(1L, count("ride_track_points"))
    assertEquals(1L, count("ride_track_chunks"))
  }

  @Test fun pulledRangeDeleteReachesTrackChunksAndPoints() = harness {
    apply(page("rides", 1, "rideTrackChunks" to listOf(trackChunk(listOf(1_000L, 2_000L, 3_000L).map(::trackFix), 90_000)),
      "rideTrackPoints" to listOf(trackPoint(2_500), trackPoint(61_000))), nowMs)
    apply(page("rides", 2, "deleteActions" to listOf(
      json("target" to "telemetryRange", "scope" to "board", "boardId" to boardId, "startMs" to 1_500, "endMs" to 2_999, "deletedAt" to 100_000),
    )), nowMs)
    assertEquals(listOf(1_000L, 3_000L, 61_000L), room.vescapeDao().getRideTrackPoints(0, 100_000, boardId, 10).map { it.fixAtMs })
    assertEquals(0L, count("sync_actions"))
  }

  @Test fun boardDeleteCascadesChildRowsAndBlocksStaleResurrection() = harness {
    apply(page(section("core")), nowMs)
    sql("INSERT INTO board_config_values (board_id, refloat_base_version, values_json, captured_at, schema_hash) VALUES ('$boardId', '1.0', '{}', 1, NULL)")
    sql("INSERT INTO board_config_change_notices (board_id, detected_at, diffs_json) VALUES ('$boardId', 1, '[]')")
    val clearance = "SELECT cleared_at FROM board_warning_clearances WHERE board_id = '$boardId'"
    val deleted = apply(page("core", 30, "deleteActions" to listOf(json("target" to "board", "id" to boardId, "deletedAt" to 1300))), nowMs)
    assertEquals("the pulled Board delete stamps its warning", 1300L, long(clearance))
    for ((deletedAt, stamp) in listOf(1_400L to 1_400L, 1_200L to 1_400L, nowMs + 5_000 to nowMs)) {
      apply(page("core", 30, "deleteActions" to listOf(
        json("target" to "boardWarning", "boardId" to boardId, "kind" to "battery-sag", "deletedAt" to deletedAt))), nowMs)
      assertEquals("a pulled delete stamps even without a row", stamp, long("$clearance AND kind = 'battery-sag'"))
    }
    assertTrue(
      deleted.mutatedTables.containsAll(listOf(SyncTable.BOARDS, SyncTable.BOARD_SETTINGS, SyncTable.BOARD_WARNINGS, SyncTable.ALERTS)),
    )
    for (table in listOf("board_settings", "board_warnings", "alerts", "board_config_values", "board_config_change_notices")) {
      assertEquals("$table is cascaded", 0L, long("SELECT COUNT(*) FROM $table WHERE board_id = '$boardId'"))
    }
    assertEquals(1300L, long("SELECT deleted_at FROM boards WHERE id = '$boardId'"))
    assertEquals(1300L, long("SELECT updated_at FROM boards WHERE id = '$boardId'"))
    assertEquals(0L, long("SELECT sync_seq FROM boards WHERE id = '$boardId'"))
    apply(page("core", 31, "boards" to listOf(row("core", "boards", 0, "updatedAt" to 1250))), nowMs)
    assertEquals(1300L, long("SELECT deleted_at FROM boards WHERE id = '$boardId'"))
    assertEquals(0, store.pendingCount())
  }

  @Test fun boardTombstoneWith1msOrNewerRenameStillCleansLocalConfigTables() = harness {
    apply(page("core", 10, "boards" to listOf(row("core", "boards", 0, "updatedAt" to 1400, "deletedAt" to null))), nowMs)
    sql("INSERT INTO board_config_values (board_id, refloat_base_version, values_json, captured_at, schema_hash) VALUES ('$boardId', '1.0', '{}', 1, NULL)")
    sql("INSERT INTO board_config_change_notices (board_id, detected_at, diffs_json) VALUES ('$boardId', 1, '[]')")
    apply(
      page(
        "core", 11,
        "boards" to listOf(row("core", "boards", 0, "name" to "Offline Rename", "updatedAt" to 1400, "deletedAt" to 1300)),
        "deleteActions" to listOf(json("target" to "board", "id" to boardId, "deletedAt" to 1300)),
      ),
      nowMs,
    )
    assertEquals(1300L, long("SELECT deleted_at FROM boards WHERE id = '$boardId'"))
    assertEquals(1400L, long("SELECT updated_at FROM boards WHERE id = '$boardId'"))
    assertEquals(0L, long("SELECT COUNT(*) FROM board_config_values WHERE board_id = '$boardId'"))
    assertEquals(0L, long("SELECT COUNT(*) FROM board_config_change_notices WHERE board_id = '$boardId'"))
  }

  @Test fun boardDeleteAdvancesPlaceholderSoAStaleBoardCannotRestoreIt() = harness {
    apply(page(section("rides")), nowMs)
    assertEquals(0L, long("SELECT updated_at FROM boards WHERE id = '$boardId'"))
    apply(page("core", 30, "deleteActions" to listOf(json("target" to "board", "id" to boardId, "deletedAt" to 1300))), nowMs)
    assertEquals(1300L, long("SELECT deleted_at FROM boards WHERE id = '$boardId'"))
    assertEquals(1300L, long("SELECT updated_at FROM boards WHERE id = '$boardId'"))
    apply(page("core", 31, "boards" to listOf(row("core", "boards", 0))), nowMs)
    assertEquals(1300L, long("SELECT deleted_at FROM boards WHERE id = '$boardId'"))
    assertEquals("VESC Board", text("SELECT name FROM boards WHERE id = '$boardId'"))
  }

  @Test fun fenceOrBindingMismatchWritesNothing() = harness {
    val before = totalRows()
    val stale = fence.ticket()
    fence.fence { }
    assertEquals(SyncPullResult.FENCED, applier.apply(page(section("core")), stale, binding, nowMs))
    assertEquals(SyncPullResult.FENCED, apply(page(section("core")), nowMs, binding.copy(accountId = "acct-2")))
    assertEquals(SyncPullResult.FENCED, apply(page(section("rides")), nowMs, binding.copy(serverBaseUrl = "https://other.example")))
    store.clearBindingAndCursors()
    assertEquals(SyncPullResult.FENCED, apply(page(section("core")), nowMs))
    assertEquals(before, totalRows())
    assertEquals(0L, long("SELECT value FROM sync_sequences WHERE name = 'pull_active'") ?: 0L)
  }

  @Test fun unknownTablesAndDeleteTargetsAreSkippedAndReadableCursorResetsWhenIncomplete() = harness {
    val mixed = apply(
      page(
        "core", 15,
        "futureWidgets" to listOf(json("id" to "w-1", "name" to "Widget")),
        "boards" to listOf(row("core", "boards", 0)),
        "deleteActions" to listOf(json("target" to "futureWidget", "id" to "w-1", "deletedAt" to 5000)),
      ),
      nowMs,
    )
    assertTrue(mixed.applied)
    assertEquals("Onewheel", text("SELECT name FROM boards WHERE id = '$boardId'"))
    assertEquals(15L, store.readPullCursor(SyncTier.CORE))
    assertNull(
      SyncPullPage.parse(
        json(
          "tier" to "core",
          "nextSeq" to 16,
          "hasMore" to false,
          "rows" to json("deleteActions" to JSONArray(listOf(json("deletedAt" to 5000)))),
        ).toString(),
      ),
    )

    sql("UPDATE sync_pull_cursors SET readable = '' WHERE tier = 'core'")
    assertEquals(0L, store.readPullCursor(SyncTier.CORE))

    val partial = syncPullReadable(SyncTier.CORE).dropLast(1).joinToString(",")
    sql("UPDATE sync_pull_cursors SET readable = '$partial' WHERE tier = 'core'")
    assertEquals(0L, store.readPullCursor(SyncTier.CORE))

    val superset = (syncPullReadable(SyncTier.CORE) + "futureWidgets").joinToString(",")
    sql("UPDATE sync_pull_cursors SET readable = '$superset' WHERE tier = 'core'")
    assertEquals(15L, store.readPullCursor(SyncTier.CORE))
  }

  @Test fun pulledFaultsMergeTheirLifecycleWithoutBecomingPending() = harness {
    suspend fun pull(seq: Long, lastObservedAtMs: Long, clearedAtMs: Long?, updatedAt: Long, dismissed: Boolean = false) =
      apply(page("rides", seq, "vescFaultOccurrences" to listOf(row("rides", "vescFaultOccurrences", 0,
        "lastObservedAtMs" to lastObservedAtMs, "clearedAtMs" to clearedAtMs, "updatedAt" to updatedAt, "dismissed" to dismissed))), nowMs)
    suspend fun stored() = listOf("last_observed_at", "cleared_at", "dismissed", "updated_at", "sync_seq")
      .map { long("SELECT $it FROM vesc_fault_occurrences WHERE id = 'fault-1'") }

    pull(1, 2_000, 2_100, 10)
    pull(2, 1_500, null, 20, dismissed = true)
    assertEquals("a newer row cannot reopen or rewind the fault", listOf(2_000L, 2_100L, 1L, 20L, 0L), stored())
    pull(3, 2_050, 2_200, 30)
    assertEquals("the earliest clearance wins", listOf(2_050L, 2_100L, 0L, 30L, 0L), stored())
    pull(4, 2_050, 2_060, 40)
    assertEquals(listOf(2_050L, 2_060L, 0L, 40L, 0L), stored())
    repeat(2) { pull(5L + it, 2_050, 2_060, 40) }
    assertEquals("the merge settles", listOf(2_050L, 2_060L, 0L, 40L, 0L), stored())
    assertEquals("a merged row never uploads by itself", 0, store.pendingCount())
  }
}
