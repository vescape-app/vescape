package expo.modules.vescapecore.database

import androidx.sqlite.SQLiteConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.room.Room
import androidx.room.migration.Migration
import androidx.room.testing.MigrationTestHelper
import java.nio.file.Files
import java.nio.file.Path
import java.io.File
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DatabaseMigrationMatrixHostTest {
  private val schemas = Path.of("../android/schemas")

  private fun manifest() = JSONObject(
    Files.readString(Path.of("../shared/migration-fixture-manifest.json")),
  )

  @Test fun sharedManifestExactlyCoversTheProductionRoomGraph() {
    val room = manifest().getJSONObject("room")
    val declared = room.getJSONArray("supportedStarts").let { values ->
      (0 until values.length()).map(values::getInt).toSet()
    }
    assertEquals(SUPPORTED_ANDROID_DATABASE_VERSIONS, declared)
    assertEquals(DatabaseMigrations.all.map { it.startVersion }.toSet(), declared - VESCAPE_DATABASE_VERSION)
  }

  private fun SQLiteConnection.exec(sql: String) = prepare(sql).use { it.step() }

  private fun SQLiteConnection.text(sql: String): String? = prepare(sql).use {
    if (it.step() && !it.isNull(0)) it.getText(0) else null
  }

  private fun SQLiteConnection.long(sql: String): Long? = prepare(sql).use {
    if (it.step() && !it.isNull(0)) it.getLong(0) else null
  }

  private fun migrate(db: SQLiteConnection, from: Int, to: Int) {
    var version = from
    while (version < to) {
      val step = DatabaseMigrations.all.singleOrNull { it.startVersion == version }
        ?: error("No production migration from $version to $to")
      step.migrate(db)
      version = step.endVersion
    }
    assertEquals(to, version)
  }

  private fun productionMigrations(reached: MutableSet<Pair<Int, Int>> = mutableSetOf()): List<Migration> =
    DatabaseMigrations.all.map { step ->
      object : Migration(step.startVersion, step.endVersion) {
        override fun migrate(connection: SQLiteConnection) {
          step.migrate(connection)
          reached += step.startVersion to step.endVersion
        }
      }
    }

  private fun openWithProductionGraph(path: String) {
    val database = Room.databaseBuilder<VescapeRoomDatabase>(path).addCallback(SyncSchema.onCreate)
      .setDriver(BundledSQLiteDriver())
      .addMigrations(*productionMigrations().toTypedArray())
      .build()
    try {
      runBlocking { database.vescapeDao().getAppSetting("matrix-open") }
    } finally {
      database.close()
    }
  }

  private fun exportedVersions(): List<Int> =
    Files.list(schemas.resolve(VescapeRoomDatabase::class.qualifiedName!!)).use { files ->
      files.map { it.fileName.toString().removeSuffix(".json").toInt() }.toList()
    }.sorted()

  private fun migrateFromExport(
    start: Int,
    reached: MutableSet<Pair<Int, Int>> = mutableSetOf(),
    seed: SQLiteConnection.() -> Unit = {},
    check: SQLiteConnection.() -> Unit = {},
  ): Path {
    val path = Files.createTempFile("vescape-v$start-", ".db").also(Files::delete)
    val helper = MigrationTestHelper(schemas, path, BundledSQLiteDriver(), VescapeRoomDatabase::class)
    helper.createDatabase(start).use {
      if (start == 59) {
        it.exec(SyncSchema.SEED_SQL)
        SyncSchema.V59_TRIGGERS_SQL.forEach { sql -> it.exec(sql) }
      } else if (start == 60) {
        it.exec("DROP INDEX idx_places_preset")
        it.exec(SyncSchema.PLACES_PRESET_INDEX_SQL)
        it.exec(SyncSchema.SEED_SQL)
        SyncSchema.TRIGGERS_SQL.filterNot { sql -> "ride_track_chunks" in sql }.forEach { sql -> it.exec(sql) }
      } else if (start >= 61) {
        SyncSchema.onCreate.onCreate(it)
      }
      it.seed()
    }
    helper.runMigrationsAndValidate(VESCAPE_DATABASE_VERSION, productionMigrations(reached)).use { it.check() }
    return path
  }

  private fun SQLiteConnection.seedV3Board() {
    exec("INSERT INTO boards VALUES ('board-era3','Era Three','kept','ble-era3',1,100,42.0,63.0)")
    exec("INSERT INTO alerts VALUES ('alert-era3','speed',21.5,NULL,1,'beep',101)")
    exec("INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,device_id,device_name,flags,changed_mask_1,changed_mask_2,speed_centi_kmh) VALUES (1000,10,'ble-era3','Era Three',1,1,0,1234)")
    exec("INSERT INTO telemetry_minute_buckets VALUES (960,'ble-era3','Era Three',2,1000,1010,2400,1300,50000,1200,800,700,0,100,120,1,1,20,300)")
  }

  private fun createFromExport(version: Int, path: Path): SQLiteConnection =
    MigrationTestHelper(schemas, path, BundledSQLiteDriver(), VescapeRoomDatabase::class).createDatabase(version)

  @Test fun everyExportedSchemaMigratesToTheCurrentSchema() {
    val versions = exportedVersions()
    assertEquals("Commit the schema export for the current version", VESCAPE_DATABASE_VERSION, versions.last())
    assertEquals("The oldest supported start keeps its export", 3, versions.first())
    val reached = mutableSetOf<Pair<Int, Int>>()
    for (start in versions) {
      val path = migrateFromExport(start, reached)
      openWithProductionGraph(path.toString())
      assertMatchesSharedSchema("migrated-from-export-v$start", path)
      Files.deleteIfExists(path)
    }
    assertEquals(DatabaseMigrations.all.map { it.startVersion to it.endVersion }.toSet(), reached)
  }

  @Test fun currentSchemaExportIsCommittedAsBuilt() {
    val export = schemas.resolve("${VescapeRoomDatabase::class.qualifiedName}/$VESCAPE_DATABASE_VERSION.json").toString()
    fun git(vararg args: String) = ProcessBuilder("git", *args).inheritIO().start().waitFor()
    assertEquals("Commit $export", 0, git("ls-files", "--error-unmatch", export))
    assertEquals("$export changed: bump VESCAPE_DATABASE_VERSION or commit the export", 0, git("diff", "--quiet", "--", export))
  }

  @Test fun v3BoardTelemetryAndBucketsSurviveTheWholeUpgrade() {
    val path = migrateFromExport(3, seed = { seedV3Board() }) {
      assertEquals("Era Three", text("SELECT name FROM boards WHERE id='board-era3'"))
      assertEquals("\"kept\"", text("SELECT value_json FROM board_settings WHERE board_id='board-era3' AND key='description'"))
      assertEquals(1234L, long("SELECT speed_centi_kmh FROM telemetry_frames WHERE captured_at_ms=1000"))
      assertEquals("board-era3", text("SELECT board_id FROM telemetry_frames WHERE captured_at_ms=1000"))
      assertEquals("board-era3", text("SELECT board_id FROM telemetry_minute_buckets WHERE bucket_start_ms=960"))
      fun bucket(column: String) = long("SELECT $column FROM telemetry_minute_buckets WHERE bucket_start_ms=960")
      assertEquals(2L, bucket("sample_count"))
      assertEquals(2400L, bucket("sum_abs_speed_centi_kmh"))
      assertEquals(50000L, bucket("min_battery_voltage_mv"))
      assertEquals(0L, bucket("battery_used_wh_milli"))
      assertEquals(100L, bucket("first_odometer_cm"))
      assertEquals(120L, bucket("last_odometer_cm"))
      assertEquals(20L, bucket("gps_distance_cm"))
      assertEquals(null, bucket("moving_speed_sample_count"))
      for (metric in listOf("speed", "duty", "motor-temp", "controller-temp", "battery")) {
        assertEquals(metric, "preset(off)", text("SELECT spec FROM alerts WHERE id='preset:$metric'"))
      }
      assertEquals(0L, long("SELECT COUNT(*) FROM pragma_table_info('alerts') WHERE name IN ('source','sound_type','beep_count')"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v4SingletonSettingsGiveWayToKeyValueSettings() {
    val path = migrateFromExport(4, seed = {
      exec("INSERT INTO app_settings (id,live_history_limit,auto_connect,auto_recording) VALUES (1,17,0,1)")
    }) {
      assertEquals(0L, long("SELECT COUNT(*) FROM app_settings"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v12AppSettingKeepsItsValue() {
    val path = migrateFromExport(12, seed = {
      exec("INSERT INTO app_settings VALUES ('era-setting','\"preserved\"',1200)")
    }) {
      assertEquals("\"preserved\"", text("SELECT value_json FROM app_settings WHERE key='era-setting'"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v31FavoriteSurvives() {
    val path = migrateFromExport(31, seed = {
      exec("INSERT INTO favorites VALUES ('favorite-era31','board-era3','Favorite',900,1100,30,31,2,1,20,100,1200,1234,3)")
    }) {
      assertEquals("Favorite", text("SELECT name FROM favorites WHERE id='favorite-era31'"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v32AlertSoundsBecomeSpecs() {
    val path = migrateFromExport(32, seed = {
      exec("INSERT INTO alerts (board_id,id,control_id,threshold,enabled,sound_type,created_at,beep_count) VALUES ('board-era3','speech-era32','speed',20,1,'tts:Slow down',3200,3)")
      exec("INSERT INTO alerts (board_id,id,control_id,threshold,enabled,sound_type,created_at,beep_count) VALUES ('board-era3','beep-era32','speed',25,1,'preset:beep',3201,2)")
      exec("INSERT INTO alerts (board_id,id,control_id,threshold,enabled,sound_type,created_at,beep_count) VALUES ('board-era3','urgent-era32','speed',30,1,'preset:urgent',3202,5)")
      exec("INSERT INTO alerts (board_id,id,control_id,threshold,threshold_max,enabled,sound_type,created_at,beep_count) VALUES ('board-era3','tick-era32','duty',80,90,1,'preset:tick',3203,3)")
      for (index in 0..2) {
        exec("INSERT INTO alerts (board_id,id,control_id,threshold,enabled,sound_type,created_at,source,beep_count) VALUES ('board-era3','preset:battery:$index','battery',${30 - index * 10},1,'tts:Battery {percent}%',3204,'preset',3)")
      }
      exec("INSERT INTO alerts (board_id,id,control_id,threshold,enabled,sound_type,created_at,source,beep_count) VALUES ('board-era3','preset:motor-temp:0','motor-temp',95,1,'tts:Motor {value} {unit}',3205,'preset',3)")
      exec("INSERT INTO alerts (board_id,id,control_id,threshold,enabled,sound_type,created_at,beep_count) VALUES ('board-era3','custom-battery-era32','battery',25,1,'tts:Battery {percent}%',3206,3)")
    }) {
      assertEquals("tts:Slow down", text("SELECT spec FROM alerts WHERE id='speech-era32'"))
      assertEquals("alert(2):warning", text("SELECT spec FROM alerts WHERE id='beep-era32'"))
      assertEquals("alert(5):critical", text("SELECT spec FROM alerts WHERE id='urgent-era32'"))
      assertEquals("preset:tick", text("SELECT spec FROM alerts WHERE id='tick-era32'"))
      assertEquals("tts:Battery {percent}%", text("SELECT spec FROM alerts WHERE id='custom-battery-era32'"))
      assertEquals(0L, long("SELECT COUNT(*) FROM alerts WHERE id LIKE 'preset:%:%'"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v36BoardConfigValuesSurvive() {
    val path = migrateFromExport(36, seed = {
      exec("INSERT INTO board_config_values VALUES ('board-era3','2.0','{\"motor_current_max\":55.5}',3300)")
    }) {
      assertEquals("{\"motor_current_max\":55.5}", text("SELECT values_json FROM board_config_values WHERE board_id='board-era3'"))
      assertEquals("", text("SELECT IFNULL(schema_hash,'') FROM board_config_values WHERE board_id='board-era3'"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v56BoardConfigValuesUpgradeWithNullableSchemaHashAndSchemaTable() {
    val path = migrateFromExport(56, seed = {
      exec("INSERT INTO board_config_values (board_id,refloat_base_version,values_json,captured_at) VALUES ('board-v56','1.2','{\"leds.on\":1.0}',5600)")
    }) {
      assertEquals("{\"leds.on\":1.0}", text("SELECT values_json FROM board_config_values WHERE board_id='board-v56'"))
      assertEquals("", text("SELECT IFNULL(schema_hash,'') FROM board_config_values WHERE board_id='board-v56'"))
      exec("INSERT INTO board_config_schemas (schema_hash,raw_xml,created_at) VALUES ('hash-v56','<ConfigParams/>',5601)")
      assertEquals("<ConfigParams/>", text("SELECT raw_xml FROM board_config_schemas WHERE schema_hash='hash-v56'"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v57DropsTuneHistoryAndCreatesBoardConfigRevisions() {
    val path = migrateFromExport(57, seed = {
      exec("INSERT INTO tune_profiles (id,board_id,refloat_base_version,name,icon,color,fields_json,created_at,updated_at) VALUES ('prof-57','board-57','1.3','Trail','sliders-horizontal','purple','{\"kp\":20}',5700,5700)")
      exec("INSERT INTO tune_history_entries (profile_id,fields_json,created_at) VALUES ('prof-57','{\"kp\":19}',5701)")
      exec("INSERT INTO board_config_schemas (schema_hash,raw_xml,created_at) VALUES ('hash-57','<ConfigParams/>',5702)")
    }) {
      assertEquals(0L, long("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='tune_history_entries'"))
      assertEquals("Trail", text("SELECT name FROM tune_profiles WHERE id='prof-57'"))
      exec("INSERT INTO board_config_revisions (board_id,refloat_version,schema_hash,package_signature,raw_config,source,changes_json,tune_profile_id,created_at) VALUES ('board-57','1.3.0','hash-57',1234,X'0102','app','[]','prof-57',5703)")
      assertEquals("app", text("SELECT source FROM board_config_revisions WHERE board_id='board-57'"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v58GainsSyncSequencesAndRevisionUuids() {
    val path = migrateFromExport(58, seed = {
      exec("INSERT INTO boards (id,name,created_at) VALUES ('board-58','Fifty Eight',5800)")
      exec("INSERT INTO app_settings (key,value_json,updated_at) VALUES ('units','\"metric\"',5801)")
      exec("INSERT INTO board_config_schemas (schema_hash,raw_xml,created_at) VALUES ('hash-58','<ConfigParams/>',5802)")
      for (at in listOf(5803, 5804)) {
        exec("INSERT INTO board_config_revisions (board_id,refloat_version,schema_hash,package_signature,raw_config,source,changes_json,created_at) VALUES ('board-58','1.3.0','hash-58',1,X'01','app','[]',$at)")
      }
    }) {
      val board = long("SELECT sync_seq FROM boards WHERE id='board-58'")!!
      val setting = long("SELECT sync_seq FROM app_settings WHERE key='units'")!!
      assertTrue(board > 0 && setting > 0 && board != setting)
      assertTrue(long("SELECT updated_at FROM boards WHERE id='board-58'")!! > 0)
      assertEquals(5801L, long("SELECT updated_at FROM app_settings WHERE key='units'"))
      val global = long("SELECT value FROM sync_sequences WHERE name='global'")!!
      assertTrue(global >= maxOf(board, setting))
      assertEquals(2L, long("SELECT COUNT(DISTINCT uuid) FROM board_config_revisions WHERE uuid GLOB '[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f]-4[0-9a-f][0-9a-f][0-9a-f]-[89ab][0-9a-f][0-9a-f][0-9a-f]-[0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]'"))
      exec("UPDATE boards SET name='Renamed' WHERE id='board-58'")
      assertEquals(global + 1, long("SELECT sync_seq FROM boards WHERE id='board-58'"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v49AlertPresetSettingsFoldIntoPresetRows() {
    val path = migrateFromExport(49, seed = {
      exec("INSERT INTO boards (id,name,created_at) VALUES ('board-era3','Era Three',100)")
      exec("INSERT INTO board_settings VALUES ('board-era3','alertPreset','{\"speed\":\"safe\",\"duty\":\"custom\",\"motor-temp\":\"normal\"}',5000)")
      exec("INSERT INTO board_settings VALUES ('board-era3','alertPresetSound','{\"speed\":{\"geiger\":\"geiger:mid\"}}',5000)")
      exec("INSERT INTO board_settings VALUES ('board-era3','matchBoardConfig','{\"motor-temp\":true,\"speed\":true}',5000)")
      exec("INSERT INTO alerts (board_id,id,control_id,threshold,threshold_max,enabled,sound_type,created_at,source,threshold_kind,beep_count) VALUES ('board-era3','preset:speed:0','speed',36,45,1,'geiger:hard',5001,'preset','fixed',3)")
      exec("INSERT INTO alerts (board_id,id,control_id,threshold,threshold_max,enabled,sound_type,created_at,source,threshold_kind,beep_count) VALUES ('board-era3','preset:duty:0','duty',80,90,1,'geiger:soft',5002,'preset','fixed',3)")
    }) {
      val presets = mapOf(
        "speed" to "preset(safe):geiger=mid",
        "duty" to "preset(off):geiger=soft",
        "motor-temp" to "preset(normal):match=on",
        "controller-temp" to "preset(off)",
        "battery" to "preset(off)",
      )
      for ((metric, spec) in presets) {
        assertEquals(metric, spec, text("SELECT spec FROM alerts WHERE id='preset:$metric'"))
      }
      assertEquals(0L, long("SELECT COUNT(*) FROM alerts WHERE id LIKE 'preset:%:%'"))
      assertEquals(0L, long("SELECT COUNT(*) FROM board_settings WHERE key IN ('alertPreset','matchBoardConfig','alertPresetSound')"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v53AlertAndTuneRowsKeepEveryColumnThroughTheRebuild() {
    val alert = "board_id,id,control_id,threshold,threshold_max,threshold_kind,config_field_id,threshold_offset,threshold_max_offset,enabled,spec,created_at,repeat_every_seconds"
    val tune = "id,board_id,refloat_base_version,name,icon,color,fields_json,created_at,updated_at"
    val path = migrateFromExport(53, seed = {
      exec("INSERT INTO boards (id,name,created_at) VALUES ('board-v53','V53',100)")
      exec("INSERT INTO alerts ($alert) VALUES ('board-v53','alert-v53','speed',31.5,42.25,'config','refloat.tiltback_speed',-2.5,3.75,0,'tts:Slow down',5300,45)")
      exec("INSERT INTO tune_profiles ($tune) VALUES ('tune-v53','board-v53','1.2.1','Trail','mountain','#ff8800','[2.5]',5301,5302)")
    }) {
      assertEquals("board-v53,alert-v53,speed,31.5,42.25,config,refloat.tiltback_speed,-2.5,3.75,0,tts:Slow down,5300,45", text("SELECT ${alert.replace(",", "||','||")} FROM alerts"))
      assertEquals("tune-v53,board-v53,1.2.1,Trail,mountain,#ff8800,[2.5],5301,5302", text("SELECT ${tune.replace(",", "||','||")} FROM tune_profiles"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v60RideTrackPointsStayBesideAnEmptyTrackChunkTable() {
    val path = migrateFromExport(60, seed = {
      exec("INSERT INTO boards (id,name,created_at) VALUES ('board-v60','V60',100)")
      exec("INSERT INTO ride_track_points (board_key,fix_at_ms,latitude_e7,longitude_e7,pulled) VALUES (1,6000,10,20,0),(1,7000,11,21,1),(NULL,8000,12,22,0)")
      exec("INSERT INTO sync_cursors (table_name,uploaded_seq) VALUES ('ride_track_points',1)")
    }) {
      assertEquals("6000:0,7000:1,8000:0", text("SELECT group_concat(fix_at_ms||':'||pulled, ',') FROM (SELECT * FROM ride_track_points ORDER BY id)"))
      assertEquals(1L, long("SELECT uploaded_seq FROM sync_cursors WHERE table_name='ride_track_points'"))
      assertEquals(0L, long("SELECT COUNT(*) FROM ride_track_chunks"))
      exec("INSERT INTO ride_track_chunks (board_key,minute_start_ms,codec_version,sample_count,first_at_ms,last_at_ms,payload) VALUES (1,0,1,1,6000,6000,X'01')")
      assertTrue(long("SELECT sync_seq FROM ride_track_chunks")!! > 0)
      assertTrue(long("SELECT updated_at FROM ride_track_chunks")!! > 0)
    }
    Files.deleteIfExists(path)
  }

  @Test fun v54RideTrackMovesToBoardKeyAndMintsOrphans() {
    val path = migrateFromExport(54, seed = {
      exec("INSERT INTO boards (id,name,created_at) VALUES ('board-b','B',200),('board-a','A',100)")
      exec("INSERT INTO boards (id,name,created_at,deleted_at) VALUES ('board-gone','Gone',300,400)")
      exec("INSERT INTO ride_track_points (id,board_id,fix_at_ms,latitude_e7,longitude_e7,accuracy_cm) VALUES (7,'board-a',1000,1,2,300),(9,'board-gone',2000,3,4,NULL),(11,NULL,3000,5,6,500),(13,'replay:orphan',4000,7,8,NULL),(15,'replay:orphan',5000,9,9,NULL)")
      exec("INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,board_id,flags,changed_mask_1,changed_mask_2) VALUES (6000,1,'frame-orphan',0,0,0),(500,1,'board-b',0,0,0)")
    }) {
      assertEquals("keys follow creation order", "board-a:1,board-b:2,board-gone:3", text("SELECT group_concat(id||':'||key, ',') FROM (SELECT * FROM boards WHERE key <= 3 ORDER BY key)"))
      assertEquals("400", text("SELECT deleted_at FROM boards WHERE id='board-gone'"))
      assertEquals("replay:orphan|VESC Board|4000|5000|", text("SELECT id||'|'||name||'|'||created_at||'|'||deleted_at||'|'||IFNULL(ble_id,'') FROM boards WHERE id='replay:orphan'"))
      assertEquals("frame-orphan|6000|6000", text("SELECT id||'|'||created_at||'|'||deleted_at FROM boards WHERE id='frame-orphan'"))
      assertEquals(
        "7:board-a:1000:300,9:board-gone:2000:-,11:-:3000:500,13:replay:orphan:4000:-,15:replay:orphan:5000:-",
        text("SELECT group_concat(t.id||':'||IFNULL(b.id,'-')||':'||t.fix_at_ms||':'||IFNULL(t.accuracy_cm,'-'), ',') FROM (SELECT * FROM ride_track_points ORDER BY id) t LEFT JOIN boards b ON b.key=t.board_key"),
      )
      assertEquals(0L, long("SELECT COUNT(*) FROM pragma_foreign_key_check('ride_track_points')"))
      val before = text("SELECT group_concat(id||':'||key||':'||IFNULL(deleted_at,''), ',') FROM boards")
      val track = text("SELECT group_concat(id||':'||IFNULL(board_key,''), ',') FROM ride_track_points")
      DatabaseMigrations.all.single { it.startVersion == 54 }.migrate(this)
      assertEquals("re-run keeps every key", before, text("SELECT group_concat(id||':'||key||':'||IFNULL(deleted_at,''), ',') FROM boards"))
      assertEquals(track, text("SELECT group_concat(id||':'||IFNULL(board_key,''), ',') FROM ride_track_points"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun v55FramesStayInTheBufferBesideAnEmptyChunkTable() {
    val path = migrateFromExport(55, seed = {
      exec("INSERT INTO boards (id,name,created_at) VALUES ('board-a','A',100)")
      exec("INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,board_id,flags,changed_mask_1,changed_mask_2,speed_centi_kmh) VALUES (1000,1,'board-a',1,1,0,1234),(1500,2,NULL,0,1,0,99)")
    }) {
      assertEquals("1000:board-a:1234,1500:-:99", text("SELECT group_concat(captured_at_ms||':'||IFNULL(board_id,'-')||':'||speed_centi_kmh, ',') FROM (SELECT * FROM telemetry_frames ORDER BY captured_at_ms)"))
      assertEquals(0L, long("SELECT COUNT(*) FROM telemetry_chunks"))
      exec("INSERT INTO telemetry_chunks (board_key,minute_start_ms,codec_version,sample_count,first_at_ms,last_at_ms,payload) VALUES ((SELECT key FROM boards WHERE id='board-a'),0,1,1,1000,1000,x'01')")
      assertEquals(0L, long("SELECT COUNT(*) FROM pragma_foreign_key_check('telemetry_chunks')"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun exportAuthenticFirstAndroidBackupGenerationForIOSHost() {
    if (System.getenv("VESCAPE_BACKUP_PHASE") != "export-android") return
    val exchange = System.getenv("VESCAPE_BACKUP_EXCHANGE")?.let(::File) ?: return
    for (version in listOf(14, 18, 19, 20)) {
      val database = exchange.resolve("android-v$version.sqlite")
      MigrationTestHelper(schemas, database.toPath(), BundledSQLiteDriver(), VescapeRoomDatabase::class)
        .createDatabase(version).use { db ->
          val battery = if (version >= 19) "'{\"cells\":20}'" else "42.0,63.0"
          db.exec("INSERT INTO boards VALUES ('board-era3','Era Three','kept','ble-era3',1,100,$battery)")
          db.exec("INSERT INTO app_settings VALUES ('era-setting','\"preserved\"',1200)")
          db.exec("INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,device_id,device_name,flags,changed_mask_1,changed_mask_2,speed_centi_kmh) VALUES (1000,10,'ble-era3','Era Three',1,1,0,1234)")
          db.exec("INSERT INTO telemetry_minute_buckets (bucket_start_ms,device_id,device_name,sample_count,first_sample_at_ms,last_sample_at_ms,sum_abs_speed_centi_kmh,max_abs_speed_centi_kmh,min_battery_voltage_mv,max_motor_current_abs_ma,max_battery_current_abs_ma,battery_used_wh_milli,battery_regen_wh_milli,max_duty_abs_permille,fault_count,first_odometer_cm,last_odometer_cm,gps_point_count,precise_gps_point_count,gps_distance_cm,max_gps_speed_centi_mps) VALUES (960,'ble-era3','Era Three',2,1000,1010,2400,1300,50000,1200,800,0,0,700,0,100,120,1,1,20,300)")
          if (version == 14) {
            db.exec("INSERT INTO tune_profiles (id,board_id,name,fields_json,created_at,updated_at) VALUES ('v14-tune','board-era3','V14 Tune','{}',1400,1401)")
          } else {
            db.exec("INSERT INTO privacy_zones VALUES ('era-zone','home','Era Zone',1,510000000,170000000,250,1800,1801)")
          }
        }
      val kind = if (version == 14) "first-export" else "historical-export"
      exchange.resolve("android-v$version.zip").outputStream().use { output ->
        DatabaseBackupArchive.write(database, DatabaseBackupArchive.manifest("android", version, kind, database.length(), 1), output)
      }
    }
    val v59Db = exchange.resolve("android-v59.sqlite")
    MigrationTestHelper(schemas, v59Db.toPath(), BundledSQLiteDriver(), VescapeRoomDatabase::class)
      .createDatabase(59).use { db ->
        db.exec("INSERT INTO sync_sequences (name, value) VALUES ('global', 40)")
        db.exec("INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES ('privacy_zones', 25)")
        db.exec("INSERT INTO privacy_zones (id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at, sync_seq) VALUES ('home-old', 'home', 'Old Home', 1, 510000000, 170000000, 200, 1000, 1500, 10)")
        db.exec("INSERT INTO privacy_zones (id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at, sync_seq) VALUES ('home-new', 'home', 'New Home', 1, 520000000, 210000000, 5000, 1000, 2500, 20)")
        db.exec("INSERT INTO privacy_zones (id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at, sync_seq) VALUES ('work-1', 'work', 'Office', 0, 521000000, 211000000, 350, 1100, 2600, 22)")
        db.exec("INSERT INTO privacy_zones (id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at, sync_seq) VALUES ('custom-1', 'custom', 'Park', 1, 522000000, 212000000, 4500, 1200, 2700, 25)")
        SyncSchema.V59_TRIGGERS_SQL.forEach { sql -> db.exec(sql) }
      }
    exchange.resolve("android-v59.zip").outputStream().use { output ->
      DatabaseBackupArchive.write(v59Db, DatabaseBackupArchive.manifest("android", 59, "historical-export", v59Db.length(), 1), output)
    }
  }

  /**
   * @parity /modules/vescape-core/ios/database/DatabaseMigrationTests.swift `testPresetRowsMigrationKeepsBoardsApartAndHonoursDisabledPoints`
   */
  @Test fun presetRowsMigrationKeepsBoardsApartAndHonoursDisabledPoints() {
    val path = Files.createTempFile("vescape-v50-presets-", ".db").also(Files::delete)
    createFromExport(49, path).use { db ->
      migrate(db, 49, 50)
      db.exec("INSERT INTO boards (id,name,ble_id,created_at,deleted_at) VALUES ('board-1','One',NULL,1,NULL),('board-2','Two',NULL,2,NULL),('board-3','Three',NULL,3,4)")
      db.exec("""INSERT INTO board_settings VALUES ('board-1','alertPreset','{"speed":"minimal","battery":"safe"}',1),('board-1','alertPresetSound','{"speed":{"geiger":"geiger:hard"}}',1),('board-2','alertPreset','{"speed":"normal","duty":"normal"}',1),('board-2','matchBoardConfig','{"duty":true}',1),('board-3','alertPreset','{"speed":"safe"}',1)""")
      for ((board, id, control, enabled, sound, source) in listOf(
        Row6("board-1", "preset:speed:0", "speed", 0, "geiger:soft", "'preset'"),
        Row6("board-1", "preset:speed:1", "speed", 1, "geiger:soft", "'preset'"),
        Row6("board-1", "preset:battery:0", "battery", 0, "tts:Battery {percent}%", "'preset'"),
        Row6("board-1", "preset:battery:1", "battery", 0, "tts:Battery {percent}%", "'preset'"),
        Row6("board-2", "preset:duty:0", "duty", 0, "geiger:mid", "'preset'"),
        Row6("board-2", "preset:duty:1", "duty", 0, "geiger:mid", "'preset'"),
        Row6("board-3", "preset:speed:0", "speed", 1, "geiger:soft", "'preset'"),
        Row6("board-3", "rider-3", "speed", 1, "alert(1):warning", "NULL"),
      )) {
        db.exec("INSERT INTO alerts (board_id,id,control_id,threshold,threshold_max,enabled,sound_type,created_at,source) VALUES ('$board','$id','$control',20,NULL,$enabled,'$sound',1,$source)")
      }
      migrate(db, 50, 51)
      fun specs(board: String) = db.prepare("SELECT id, spec FROM alerts WHERE board_id='$board'").use { statement ->
        buildMap { while (statement.step()) put(statement.getText(0), statement.getText(1)) }
      }
      assertEquals(
        mapOf(
          "preset:speed" to "preset(minimal):geiger=hard",
          "preset:duty" to "preset(off)",
          "preset:motor-temp" to "preset(off)",
          "preset:controller-temp" to "preset(off)",
          "preset:battery" to "preset(off)",
        ),
        specs("board-1"),
      )
      assertEquals(
        mapOf(
          "preset:duty" to "preset(off):geiger=mid,match=on",
          "preset:motor-temp" to "preset(off)",
          "preset:controller-temp" to "preset(off)",
          "preset:battery" to "preset(off)",
        ),
        specs("board-2"),
      )
      assertEquals(mapOf("rider-3" to "alert(1):warning"), specs("board-3"))
    }
    Files.deleteIfExists(path)
  }

  /**
   * @parity /modules/vescape-core/ios/database/DatabaseMigrationTests.swift `testDropRideRecordingsFoldsSharedMinutes`
   */
  @Test fun dropRideRecordingsFoldsSharedMinutes() {
    val path = Files.createTempFile("vescape-v51-recordings-", ".db").also(Files::delete)
    createFromExport(51, path).use { db ->
      db.exec("INSERT INTO ride_recordings VALUES ('ride-a','board-era3',60000,61000,'stopped'),('ride-b','board-era3',61500,NULL,NULL)")
      db.exec("INSERT INTO telemetry_frames (captured_at_ms,elapsed_realtime_ms,board_id,recording_id,flags,changed_mask_1,changed_mask_2,speed_centi_kmh) VALUES (60500,1,'board-era3','ride-a',1,1,0,900),(61800,2,'board-era3','ride-b',1,1,0,1100)")
      db.exec("INSERT INTO ride_track_points (recording_id,board_id,fix_at_ms,latitude_e7,longitude_e7,accuracy_cm) VALUES (NULL,'board-era3',500,1,1,NULL),('ride-a','board-era3',60600,2,2,NULL),('ride-b','board-era3',61900,3,3,400)")
      val columns = "bucket_start_ms,board_id,recording_id,sample_count,first_sample_at_ms,last_sample_at_ms,sum_abs_speed_centi_kmh,moving_speed_sample_count,sum_moving_abs_speed_centi_kmh,max_abs_speed_centi_kmh,min_battery_voltage_mv,max_motor_current_abs_ma,max_battery_current_abs_ma,battery_used_wh_milli,battery_regen_wh_milli,max_duty_abs_permille,first_odometer_cm,last_odometer_cm,gps_point_count,precise_gps_point_count,gps_distance_cm,max_gps_speed_centi_mps,first_latitude_e7,first_longitude_e7,route_preview"
      db.exec("INSERT INTO telemetry_minute_buckets ($columns) VALUES (60000,'board-era3','ride-a',2,60500,61000,1800,2,1800,900,50000,100,200,10,1,300,1000,1100,1,1,50,300,NULL,NULL,'[]')")
      db.exec("INSERT INTO telemetry_minute_buckets ($columns) VALUES (60000,'board-era3','ride-b',3,61800,62000,3300,3,3300,1100,49000,300,100,20,2,400,1100,1300,1,1,70,500,520000000,170000000,'[]')")
      db.exec("INSERT INTO telemetry_minute_buckets ($columns) VALUES (120000,'board-era3','ride-b',1,120500,120500,1000,1,1000,1000,49000,0,0,0,0,0,1300,1300,0,0,0,NULL,NULL,NULL,'[[1,2,\"?\"]]')")
      migrate(db, 51, 52)
      db.exec("PRAGMA user_version = 52")

      assertFalse(db.prepare("SELECT 1 FROM sqlite_master WHERE name='ride_recordings'").use { it.step() })
      for (table in listOf("telemetry_frames", "ride_track_points", "telemetry_minute_buckets")) {
        assertEquals(table, 0L, db.long("SELECT COUNT(*) FROM pragma_table_info('$table') WHERE name='recording_id'"))
      }
      assertEquals(2L, db.long("SELECT COUNT(*) FROM telemetry_frames WHERE board_id='board-era3' AND captured_at_ms > 60000"))
      assertEquals("legacy fix stays precise", 2000L, db.long("SELECT accuracy_cm FROM ride_track_points WHERE fix_at_ms=500"))
      assertEquals("live fix without accuracy stays unknown", null, db.long("SELECT accuracy_cm FROM ride_track_points WHERE fix_at_ms=60600"))
      assertEquals(1L, db.long("SELECT COUNT(*) FROM telemetry_minute_buckets WHERE bucket_start_ms=60000"))
      fun folded(column: String) = db.long("SELECT $column FROM telemetry_minute_buckets WHERE bucket_start_ms=60000")
      assertEquals(5L, folded("sample_count"))
      assertEquals(60500L, folded("first_sample_at_ms"))
      assertEquals(62000L, folded("last_sample_at_ms"))
      assertEquals(5100L, folded("sum_abs_speed_centi_kmh"))
      assertEquals(1100L, folded("max_abs_speed_centi_kmh"))
      assertEquals(49000L, folded("min_battery_voltage_mv"))
      assertEquals(30L, folded("battery_used_wh_milli"))
      assertEquals(1000L, folded("first_odometer_cm"))
      assertEquals(1300L, folded("last_odometer_cm"))
      assertEquals(120L, folded("gps_distance_cm"))
      assertEquals("anchor from the earliest row that has one", 520000000L, folded("first_latitude_e7"))
      assertEquals("a folded minute regenerates its preview", null, db.text("SELECT route_preview FROM telemetry_minute_buckets WHERE bucket_start_ms=60000"))
      assertEquals("[[1,2,\"?\"]]", db.text("SELECT route_preview FROM telemetry_minute_buckets WHERE bucket_start_ms=120000"))
    }
    openWithProductionGraph(path.toString())
    Files.deleteIfExists(path)
  }

  private data class Row6(val board: String, val id: String, val control: String, val enabled: Int, val sound: String, val source: String)

  @Test fun missingAndUnsupportedStartsFailWithoutCreatingTargetData() {
    for (start in listOf(1, 2, 37, 38, 39, VESCAPE_DATABASE_VERSION + 1)) {
      val path = Files.createTempFile("vescape-unsupported-v$start-", ".db")
      BundledSQLiteDriver().open(path.toString()).use { db ->
        db.exec("CREATE TABLE sentinel(value TEXT NOT NULL)")
        db.exec("INSERT INTO sentinel VALUES ('original')")
        val failed = runCatching { migrate(db, start, VESCAPE_DATABASE_VERSION) }.isFailure
        assertTrue("v$start must have no migration path", failed)
        assertEquals("original", db.text("SELECT value FROM sentinel"))
        assertFalse(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='boards'").use { it.step() })
      }
      Files.deleteIfExists(path)
    }
  }

  @Test fun authenticReleasedV22TuneShapeKeepsRowsWhenAddingPresentationColumns() {
    val path = Files.createTempFile("vescape-authentic-v22-", ".db").also(Files::delete)
    createFromExport(22, path).use { db ->
      db.exec("INSERT INTO tune_profiles VALUES ('tune-v22','board-era3','Classic','{}',22,23)")
    }
    openWithProductionGraph(path.toString())
    BundledSQLiteDriver().open(path.toString()).use { db ->
      assertEquals("Classic", db.text("SELECT name FROM tune_profiles WHERE id='tune-v22'"))
      assertEquals("sliders-horizontal", db.text("SELECT icon FROM tune_profiles WHERE id='tune-v22'"))
      assertEquals("purple", db.text("SELECT color FROM tune_profiles WHERE id='tune-v22'"))
    }
    Files.deleteIfExists(path)
  }

  @Test fun placesMigrationCopiesRowsPreservesSyncSeqDemotesDuplicatePresetsAndRenamesCursor() {
    val path = migrateFromExport(
      59,
      seed = {
        exec("UPDATE sync_sequences SET value = 40 WHERE name = 'global'")
        exec("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 1)")
        exec("INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES ('privacy_zones', 25)")
        exec("INSERT INTO sync_pull_cursors (tier, after_seq) VALUES ('rides', 99)")
        exec("INSERT INTO sync_actions (target, entity_id, deleted_at) VALUES ('privacyZone', 'gone-1', 3000)")
        exec("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncRidesEnabled', 'true', 1234)")
        exec("INSERT INTO privacy_zones (id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at, sync_seq) VALUES ('home-old', 'home', 'Old Home', 1, 510000000, 170000000, 200, 1000, 1500, 10)")
        exec("INSERT INTO privacy_zones (id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at, sync_seq) VALUES ('home-new', 'home', 'New Home', 1, 520000000, 210000000, 5000, 1000, 2500, 20)")
        exec("INSERT INTO privacy_zones (id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at, sync_seq) VALUES ('work-1', 'work', 'Office', 0, 521000000, 211000000, 350, 1100, 2600, 22)")
        exec("INSERT INTO privacy_zones (id, preset, name, enabled, center_latitude_e7, center_longitude_e7, radius_meters, created_at, updated_at, sync_seq) VALUES ('custom-1', 'custom', 'Park', 1, 522000000, 212000000, 4500, 1200, 2700, 25)")
        exec("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 0)")
      },
      check = {
        assertFalse(prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='privacy_zones'").use { it.step() })
        assertEquals(4L, long("SELECT COUNT(*) FROM places"))
        assertEquals("custom", text("SELECT preset FROM places WHERE id='home-old'"))
        assertEquals("home", text("SELECT icon FROM places WHERE id='home-old'"))
        assertEquals(1L, long("SELECT privacy_zone_enabled FROM places WHERE id='home-old'"))
        assertEquals(200L, long("SELECT privacy_radius_meters FROM places WHERE id='home-old'"))
        assertEquals(10L, long("SELECT sync_seq FROM places WHERE id='home-old'"))
        assertEquals("home", text("SELECT preset FROM places WHERE id='home-new'"))
        assertEquals("home", text("SELECT icon FROM places WHERE id='home-new'"))
        assertEquals(5000L, long("SELECT privacy_radius_meters FROM places WHERE id='home-new'"))
        assertEquals(20L, long("SELECT sync_seq FROM places WHERE id='home-new'"))
        assertEquals("work", text("SELECT icon FROM places WHERE id='work-1'"))
        assertEquals(0L, long("SELECT privacy_zone_enabled FROM places WHERE id='work-1'"))
        assertEquals(22L, long("SELECT sync_seq FROM places WHERE id='work-1'"))
        assertEquals("pin", text("SELECT icon FROM places WHERE id='custom-1'"))
        assertEquals(4500L, long("SELECT privacy_radius_meters FROM places WHERE id='custom-1'"))
        assertEquals(25L, long("SELECT sync_seq FROM places WHERE id='custom-1'"))
        assertEquals(41L, long("SELECT value FROM sync_sequences WHERE name='global'"))
        assertEquals(25L, long("SELECT uploaded_seq FROM sync_cursors WHERE table_name='places'"))
        assertEquals(null, long("SELECT uploaded_seq FROM sync_cursors WHERE table_name='privacy_zones'"))
        assertEquals(99L, long("SELECT after_seq FROM sync_pull_cursors WHERE tier='rides'"))
        assertEquals(0L, long("SELECT COUNT(*) FROM sync_actions WHERE target='privacyZone'"))
        assertEquals("gone-1", text("SELECT entity_id FROM sync_actions WHERE target='place'"))
        assertEquals("true", text("SELECT value_json FROM app_settings WHERE key='syncPlacesEnabled'"))
        val duplicateHome = runCatching {
          exec("INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) VALUES ('home-dup', 'home', 'Dup', 'home', 0, 0, 1, 200, 1, 1)")
        }.isFailure
        assertTrue("partial unique index must reject duplicate home preset", duplicateHome)
      },
    )
    openWithProductionGraph(path.toString())
    assertMatchesSharedSchema("migrated-v59-places", path)
    Files.deleteIfExists(path)
  }

  @Test fun syncPullReadableMigrationAddsEmptyReadableColumn() {
    val path = migrateFromExport(
      61,
      seed = {
        exec("INSERT INTO sync_pull_cursors (tier, after_seq) VALUES ('core', 42)")
      },
      check = {
        assertEquals(42L, long("SELECT after_seq FROM sync_pull_cursors WHERE tier='core'"))
        assertEquals("", text("SELECT readable FROM sync_pull_cursors WHERE tier='core'"))
      },
    )
    openWithProductionGraph(path.toString())
    assertMatchesSharedSchema("migrated-v61-sync-pull-readable", path)
    Files.deleteIfExists(path)
  }

  private fun SQLiteConnection.seedV62Chunks(bound: Boolean) {
    if (bound) exec("INSERT INTO sync_binding (id, account_id, server_base_url, bound_at) VALUES (1, 'acct', 'https://sync', 5)")
    exec("INSERT INTO boards (key, id, name, created_at) VALUES (1, 'board-a', 'A', 1)")
    exec("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 1)")
    exec("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('global', 50)")
    exec("INSERT INTO sync_pull_cursors (tier, after_seq) VALUES ('rides', 42)")
    for (table in listOf("telemetry_chunks", "ride_track_chunks")) {
      exec("INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES ('$table', 20)")
      for ((minute, boardKey, syncSeq) in listOf(Triple(1, "1", 0), Triple(2, "1", 20), Triple(3, "1", 21), Triple(4, "NULL", 10))) {
        exec(
          "INSERT INTO $table (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload, sync_seq, updated_at) " +
            "VALUES ($boardKey, ${minute * 60_000}, 1, 1, ${minute * 60_000}, ${minute * 60_000}, x'01', $syncSeq, ${minute * 100})",
        )
      }
    }
    exec("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 0)")
  }

  private fun SQLiteConnection.chunkStates(table: String): List<List<Long?>> = (1..4).map { minute ->
    listOf("base_updated_at", "sync_seq", "updated_at").map { long("SELECT $it FROM $table WHERE minute_start_ms = ${minute * 60_000}") }
  }

  @Test fun v62ChunksInSyncGetTheirBaseAndPendingOnesStayPending() {
    val path = migrateFromExport(62, seed = { seedV62Chunks(bound = true) }) {
      for (table in listOf("telemetry_chunks", "ride_track_chunks")) {
        assertEquals(
          table,
          listOf(listOf(100L, 0L, 100L), listOf(200L, 20L, 200L), listOf(null, 21L, 300L), listOf(null, 10L, 400L)),
          chunkStates(table),
        )
      }
      assertEquals(50L, long("SELECT value FROM sync_sequences WHERE name = 'global'"))
      assertEquals(0L, long("SELECT value FROM sync_sequences WHERE name = 'pull_active'"))
      assertEquals(42L, long("SELECT after_seq FROM sync_pull_cursors WHERE tier = 'rides'"))
      assertEquals(0L, long("SELECT has_more FROM sync_pull_cursors WHERE tier = 'rides'"))
      assertEquals(null, long("SELECT value FROM sync_sequences WHERE name = 'chunk_base'"))
    }
    openWithProductionGraph(path.toString())
    assertMatchesSharedSchema("migrated-v62-chunk-base", path)
    Files.deleteIfExists(path)
  }

  @Test fun v62ChunksOfAnEarlierAccountStayOnThePhone() {
    val path = migrateFromExport(62, seed = { seedV62Chunks(bound = false) }) {
      for (table in listOf("telemetry_chunks", "ride_track_chunks")) {
        assertEquals(
          table,
          listOf(listOf(null, 0L, 100L), listOf(null, 0L, 200L), listOf(null, 21L, 300L), listOf(null, 0L, 400L)),
          chunkStates(table),
        )
      }
    }
    Files.deleteIfExists(path)
  }

  @Test fun v63GetsAnEmptyExternalIngestLedger() {
    val path = migrateFromExport(63, seed = { exec("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncOff', 'true', 5)") }) {
      assertEquals(0L, long("SELECT COUNT(*) FROM external_ingest_batches"))
      assertEquals("true", text("SELECT value_json FROM app_settings WHERE key = 'syncOff'"))
    }
    openWithProductionGraph(path.toString())
    assertMatchesSharedSchema("migrated-v63-external-ingest-batches", path)
    Files.deleteIfExists(path)
  }

  @Test fun v64GetsAnEmptyWarningClearanceTableAndKeepsWarnings() {
    val path = migrateFromExport(64, seed = {
      exec("INSERT INTO board_warnings (board_id, kind, severity, first_detected_at, last_detected_at, payload_json) VALUES ('b', 'cell-spread', 'warn', 1, 2, '{}')")
    }) {
      assertEquals(0L, long("SELECT COUNT(*) FROM board_warning_clearances"))
      assertEquals(2L, long("SELECT last_detected_at FROM board_warnings WHERE board_id = 'b'"))
    }
    openWithProductionGraph(path.toString())
    assertMatchesSharedSchema("migrated-v64-warning-clearances", path)
    Files.deleteIfExists(path)
  }
}
