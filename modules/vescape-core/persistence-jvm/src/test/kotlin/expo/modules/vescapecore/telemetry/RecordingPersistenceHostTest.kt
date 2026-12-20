package expo.modules.vescapecore.telemetry

import androidx.room.Room
import expo.modules.vescapecore.database.SyncSchema
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.execSQL
import expo.modules.vescapecore.config.BoardConfigChangeDiff
import expo.modules.vescapecore.config.BoardConfigChangeNotice
import app.vescape.core.warnings.BoardWarningSeverity
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.async
import kotlinx.coroutines.CoroutineStart
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import expo.modules.vescapecore.database.AlertRuleEntity
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.database.BoardConfigChangeNoticeEntity
import expo.modules.vescapecore.database.BoardConfigValuesEntity
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.BoardSettingEntity
import expo.modules.vescapecore.database.BoardWarningEntity
import expo.modules.vescapecore.database.DiagnosticEventEntity
import expo.modules.vescapecore.database.FavoriteMediaEntity
import expo.modules.vescapecore.database.WeatherObservationEntity
import expo.modules.vescapecore.database.MetricExclusionRangeEntity
import expo.modules.vescapecore.database.PlaceEntity
import expo.modules.vescapecore.database.TELEMETRY_FLAG_KEYFRAME
import expo.modules.vescapecore.database.TelemetryFrameEntity
import expo.modules.vescapecore.database.TelemetryMarkerEntity
import expo.modules.vescapecore.database.TuneProfileEntity
import expo.modules.vescapecore.database.VescFaultCaptureEntity
import expo.modules.vescapecore.database.VescFaultCaptureSampleEntity
import expo.modules.vescapecore.database.VescFaultOccurrenceEntity
import expo.modules.vescapecore.database.VescapeRoomDatabase

class RecordingPersistenceHostTest {
  @Test
  fun telemetryMaintenanceUsesOneProductionTransactionAcrossRanges(): Unit = runBlocking {
    val fixture = JSONObject(checkNotNull(javaClass.classLoader?.getResource("remaining-stores-persistence-contract.json")).readText()).getJSONObject("maintenance")
    val frames = fixture.getJSONArray("frames")
    val path = Files.createTempFile("vescape-maintenance", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    var db = open()
    val dao = db.vescapeDao()
    fun frame(at: Long, boardId: String) = TelemetryFrameEntity(
      capturedAtMs = at, elapsedRealtimeMs = at, boardId = boardId, canId = null,
      flags = TELEMETRY_FLAG_KEYFRAME, changedMask1 = Int.MAX_VALUE, changedMask2 = 0,
      speedCentiKmh = 1_000, batteryVoltageMv = 80_000, motorCurrentMa = 1_000,
      batteryCurrentMa = 500, dutyPermille = 100, pitchCentiDeg = 0, rollCentiDeg = 0,
      balancePitchCentiDeg = 0, balanceCurrentMa = 0, erpm = 1_000, state = 1,
      switchState = 1, adc1Milli = 0, adc2Milli = 0, odometerCm = at,
      tempMosfetDeciC = 300, tempMotorDeciC = 300,
    )
    dao.insertFrames((0 until frames.length()).map { index ->
      frames.getJSONObject(index).let { frame(it.getLong("at"), it.getString("boardId")) }
    })
    val delta = fixture.getJSONObject("deltaFrame")
    dao.insertFrames(listOf(frame(delta.getLong("at"), delta.getString("boardId")).copy(
      flags = 0, changedMask1 = 0, speedCentiKmh = null, batteryVoltageMv = null,
      motorCurrentMa = null, batteryCurrentMa = null, dutyPermille = null,
    )))
    dao.insertMarkers((0 until frames.length()).map { index ->
      val frame = frames.getJSONObject(index)
      TelemetryMarkerEntity(occurredAtMs = frame.getLong("at"), elapsedRealtimeMs = frame.getLong("at"), type = "m$index", boardId = frame.getString("boardId"), message = null, gapMs = null)
    })
    dao.insertExclusionRange(MetricExclusionRangeEntity(boardId = "board-a", reason = "test", startMs = 900, endMs = 3_100, sampleCount = 2))
    dao.insertExclusionRange(MetricExclusionRangeEntity(boardId = "board-a", reason = "overlap-a", startMs = 61_500, endMs = 62_500, sampleCount = 1))
    dao.insertExclusionRange(MetricExclusionRangeEntity(boardId = "board-b", reason = "overlap-b", startMs = 61_500, endMs = 62_500, sampleCount = 1))
    val maintenance = TelemetryMaintenancePersistence(dao)
    val earlyRange = fixture.getJSONObject("earlyRange")
    maintenance.deleteRanges(listOf(TelemetryTimeRange(earlyRange.getLong("fromMs"), earlyRange.getLong("toMs"))), null, allBoards = true)
    val boardRange = fixture.getJSONObject("boardRange")
    maintenance.deleteRanges(listOf(TelemetryTimeRange(boardRange.getLong("fromMs"), boardRange.getLong("toMs"))), boardRange.getString("boardId"), allBoards = false)
    assertEquals(listOf("overlap-a"), dao.getExclusions(61_500, 62_500, null).map { it.reason })
    val allRange = fixture.getJSONObject("allBoardRange")
    maintenance.deleteRanges(listOf(TelemetryTimeRange(allRange.getLong("fromMs"), allRange.getLong("toMs"))), null, allBoards = true)
    val favorite = fixture.getJSONObject("favorite")
    maintenance.clear(listOf(expandTelemetryRangeToBuckets(TelemetryTimeRange(favorite.getLong("fromMs"), favorite.getLong("toMs")))))
    dao.insertMarkers(listOf(TelemetryMarkerEntity(
      occurredAtMs = delta.getLong("at"), elapsedRealtimeMs = delta.getLong("at"),
      type = "m-delta", boardId = delta.getString("boardId"), message = null, gapMs = null,
    )))
    assertEquals(listOf("m3", "m-delta"), dao.getMarkers(0, Long.MAX_VALUE, null).map { it.type })
    rebuildRideSummaries(dao)
    assertEquals(fixture.getInt("expectedRebuiltBuckets"), dao.getAllHistoryBucketsAsc().size)
    assertEquals(fixture.getInt("expectedRebuiltSampleCount"), dao.getAllHistoryBucketsAsc().single().sampleCount)
    val rollback = fixture.getJSONArray("rollbackRanges")
    val lateTimes = (0 until rollback.length()).map { index ->
      rollback.getJSONObject(index).let { (it.getLong("fromMs") + it.getLong("toMs")) / 2 }
    }
    dao.insertFrames(lateTimes.map { frame(it, "board-b") })
    dao.insertMarkers(listOf(
      TelemetryMarkerEntity(occurredAtMs = lateTimes[0], elapsedRealtimeMs = lateTimes[0], type = "rollback-a", boardId = "board-a", message = null, gapMs = null),
      TelemetryMarkerEntity(occurredAtMs = lateTimes[1], elapsedRealtimeMs = lateTimes[1], type = "rollback-b", boardId = "board-a", message = null, gapMs = null),
    ))
    db.close()
    val connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("CREATE TRIGGER fail_second_maintenance_range BEFORE DELETE ON telemetry_markers WHEN OLD.occurred_at_ms = ${lateTimes[1]} BEGIN SELECT RAISE(FAIL, 'late range failure'); END")
    connection.close()
    db = open()
    var failed = false
    try {
      TelemetryMaintenancePersistence(db.vescapeDao()).deleteRanges((0 until rollback.length()).map { index ->
        rollback.getJSONObject(index).let { TelemetryTimeRange(it.getLong("fromMs"), it.getLong("toMs")) }
      }, null, allBoards = true)
    } catch (_: Exception) { failed = true }
    assertTrue(failed)
    db.close()
    db = open()
    assertEquals(listOf("m3", "m-delta", "rollback-a", "rollback-b"), db.vescapeDao().getMarkers(0, Long.MAX_VALUE, null).map { it.type })
    val expectedTimes = fixture.getJSONArray("expectedRemainingFrameTimes")
    assertEquals(
      (0 until expectedTimes.length()).map { expectedTimes.getLong(it) },
      db.vescapeDao().getFrames(0, Long.MAX_VALUE, null, Int.MAX_VALUE).map { it.capturedAtMs },
    )
    db.close()
    Files.deleteIfExists(path)
  }

  @Test
  fun remainingStoresSurviveReopenAndFailuresRollback(): Unit = runBlocking {
    val fixture = JSONObject(checkNotNull(javaClass.classLoader?.getResource("remaining-stores-persistence-contract.json")).readText())
    assertEquals("remaining-stores-close-reopen-rollback", fixture.getString("scenario"))
    val zone = fixture.getJSONObject("privacyZone")
    val diagnostic = fixture.getJSONObject("diagnostic")
    val warning = fixture.getJSONObject("warning")
    val fault = fixture.getJSONObject("fault")
    val config = fixture.getJSONObject("config")
    val navigation = fixture.getJSONObject("navigation")
    val path = Files.createTempFile("vescape-remaining-stores", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    var db = open()
    val navigationAt = 900L
    db.vescapeDao().replaceAppSettings(
      listOf(
        AppSettingEntity("navigationPath", JSONObject.quote(navigation.getString("path")), navigationAt),
        AppSettingEntity("navigationProfile", JSONObject.quote(navigation.getString("profile")), navigationAt),
        AppSettingEntity("directionPointLatitude", navigation.getDouble("latitude").toString(), navigationAt),
        AppSettingEntity("directionPointLongitude", navigation.getDouble("longitude").toString(), navigationAt),
      ),
      listOf("navigationPath", "navigationProfile", "directionPointLatitude", "directionPointLongitude"),
    )
    db.vescapeDao().upsertPlace(PlaceEntity(zone.getString("id"), zone.getString("preset"), zone.getString("name"), "home", zone.getInt("centerLatitudeE7"), zone.getInt("centerLongitudeE7"), true, zone.getInt("radiusMeters"), zone.getLong("createdAt"), zone.getLong("updatedAt")))
    db.vescapeDao().insertDiagnosticEvent(DiagnosticEventEntity(occurredAtMs = diagnostic.getLong("occurredAtMs"), elapsedRealtimeMs = 1, eventName = diagnostic.getString("eventName"), operation = null, phase = null, boardId = null, message = null, propertiesJson = "{}"))
    val warningBoardId = warning.getString("boardId")
    db.vescapeDao().upsertBoardWarning(BoardWarningEntity(warningBoardId, warning.getString("kind"), warning.getString("severity"), warning.getLong("firstDetectedAtMs"), warning.getLong("lastDetectedAtMs"), warning.getString("payloadJson")))
    db.vescapeDao().upsertBoardWarning(BoardWarningEntity(warningBoardId, warning.getString("kind"), "critical", warning.getLong("firstDetectedAtMs"), warning.getLong("updatedLastDetectedAtMs"), warning.getString("payloadJson")))
    val faultBoardId = fault.getString("boardId")
    val firstFaultId = fault.getString("firstId")
    db.vescapeDao().upsertVescFault(VescFaultOccurrenceEntity(firstFaultId, faultBoardId, fault.getInt("firstCode"), fault.getLong("occurredAtMs"), fault.getLong("occurredAtMs"), null, false))
    assertEquals(1, db.vescapeDao().setVescFaultDismissed(firstFaultId, true))
    db.vescapeDao().upsertVescFault(VescFaultOccurrenceEntity(firstFaultId, faultBoardId, fault.getInt("firstCode"), fault.getLong("occurredAtMs"), fault.getLong("advancedAtMs"), fault.getLong("clearedAtMs"), false))
    val secondFaultId = fault.getString("secondId")
    db.vescapeDao().upsertVescFault(VescFaultOccurrenceEntity(secondFaultId, faultBoardId, fault.getInt("secondCode"), fault.getLong("secondOccurredAtMs"), fault.getLong("secondOccurredAtMs"), null, false))
    val captureSamples = fault.getJSONArray("captureSamples")
    fun captureSample(index: Int): VescFaultCaptureSampleEntity {
      val value = captureSamples.getJSONObject(index)
      return VescFaultCaptureSampleEntity(occurrenceId = firstFaultId, capturedAtMs = value.getLong("capturedAtMs"), speed = value.getDouble("speed"), dutyCycle = null, erpm = null, batteryVoltage = null, batteryCurrent = null, motorCurrent = null, tempMosfet = null, tempMotor = null, pitch = null, roll = null, balancePitch = null, adc1 = null, adc2 = null, state = value.getInt("state"))
    }
    db.vescapeDao().saveVescFaultCapture(VescFaultCaptureEntity(firstFaultId, faultBoardId, fault.getLong("captureStartedAtMs"), fault.getLong("occurredAtMs"), captureSamples.length()), (0 until captureSamples.length()).map(::captureSample))
    db.close()
    db = open()
    assertEquals(JSONObject.quote(navigation.getString("path")), db.vescapeDao().getAppSetting("navigationPath")?.valueJson)
    assertEquals(JSONObject.quote(navigation.getString("profile")), db.vescapeDao().getAppSetting("navigationProfile")?.valueJson)
    assertEquals(zone.getString("id"), db.vescapeDao().getPlaces().single().id)
    assertEquals(diagnostic.getString("eventName"), db.vescapeDao().getDiagnosticEvents(0, Long.MAX_VALUE, null, 10).single().eventName)
    db.vescapeDao().insertDiagnosticEvent(DiagnosticEventEntity(occurredAtMs = 13_000, elapsedRealtimeMs = 2, eventName = "retained", operation = null, phase = null, boardId = null, message = null, propertiesJson = "{}"))
    db.vescapeDao().deleteDiagnosticEventsBatchBefore(5_000, Int.MAX_VALUE)
    assertEquals(listOf("retained"), db.vescapeDao().getDiagnosticEvents(0, Long.MAX_VALUE, null, 10).map { it.eventName })
    assertEquals("critical", db.vescapeDao().getBoardWarnings(warningBoardId).single().severity)
    var invalidSeverityFailed = false
    try { BoardWarningSeverity.fromWire(warning.getString("invalidSeverity")) } catch (_: IllegalArgumentException) { invalidSeverityFailed = true }
    assertTrue(invalidSeverityFailed)
    assertEquals(1, db.vescapeDao().deleteBoardWarning(warningBoardId, warning.getString("kind")))
    assertTrue(db.vescapeDao().getBoardWarnings(warningBoardId).isEmpty())
    db.vescapeDao().upsertBoardWarning(BoardWarningEntity(warningBoardId, warning.getString("kind"), "critical", warning.getLong("firstDetectedAtMs"), warning.getLong("updatedLastDetectedAtMs"), warning.getString("payloadJson")))
    assertEquals(secondFaultId, db.vescapeDao().getOpenVescFault(faultBoardId)?.id)
    assertTrue(db.vescapeDao().getVescFault(firstFaultId)!!.dismissed)
    assertEquals(captureSamples.length(), db.vescapeDao().getVescFaultCapture(firstFaultId)?.sampleCount)
    assertEquals(listOf(7800L, 7900L), db.vescapeDao().getVescFaultCaptureSamples(firstFaultId).map { it.capturedAtMs })
    val dao = db.vescapeDao()
    val boardId = config.getString("boardId")
    val base = config.getString("baseVersion")
    val persistence = ConfigPersistence(dao)
    fun boardValues(name: String): Map<String, Any> = config.getJSONObject(name).keys().asSequence().associateWith { config.getJSONObject(name).get(it) }
    fun motorValues(name: String): Map<String, Double> = config.getJSONObject(name).keys().asSequence().associateWith { config.getJSONObject(name).getDouble(it) }
    persistence.saveFreshBoard(boardId, base, boardValues("initialBoard"), 1000, null)
    assertEquals(null, dao.getBoardConfigChangeNotice(boardId))
    persistence.saveFreshBoard(boardId, base, boardValues("updatedBoard"), 2000, null)
    persistence.saveFreshMotor(boardId, config.getLong("signature"), config.getString("firmware"), motorValues("initialMotor"), 3000)
    persistence.saveFreshMotor(boardId, config.getLong("signature"), config.getString("firmware"), motorValues("updatedMotor"), 4000)
    persistence.saveFreshBoard(boardId, base, boardValues("updatedBoard") + ("kp" to 3.0), 4500, null)
    db.close()
    db = open()
    assertEquals(3.0, JSONObject(db.vescapeDao().getBoardConfigValues(boardId, base)!!.valuesJson).getDouble("kp"), 0.0)
    assertEquals(config.getJSONObject("updatedMotor").getDouble("l_temp_fet_start"), JSONObject(db.vescapeDao().getLatestMotorConfigValues(boardId)!!.valuesJson).getDouble("l_temp_fet_start"), 0.0)
    val mergedNoticeJson = db.vescapeDao().getBoardConfigChangeNotice(boardId)!!.diffsJson
    assertEquals(listOf("kp", "l_temp_fet_start"), BoardConfigChangeNotice.from(boardId, 4000, mergedNoticeJson).diffs.map { it.fieldId })
    db.close()
    var connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("CREATE TRIGGER fail_zone_update BEFORE UPDATE ON places BEGIN SELECT RAISE(FAIL, 'late zone failure'); END")
    connection.close()
    db = open()
    var failed = false
    val storedZone = db.vescapeDao().getPlaces().single()
    try { db.vescapeDao().upsertPlace(storedZone.copy(privacyZoneEnabled = false, updatedAt = 4000)) } catch (_: Exception) { failed = true }
    assertTrue(failed)
    assertTrue(db.vescapeDao().getPlaces().single().privacyZoneEnabled)
    db.vescapeDao().deletePlace(zone.getString("id"))
    assertTrue(db.vescapeDao().getPlaces().isEmpty())
    db.vescapeDao().clearDiagnosticEvents()
    assertTrue(db.vescapeDao().getDiagnosticEvents(0, Long.MAX_VALUE, null, 10).isEmpty())
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TRIGGER fail_zone_update")
    connection.execSQL("CREATE TRIGGER fail_diagnostic_insert BEFORE INSERT ON diagnostic_events BEGIN SELECT RAISE(FAIL, 'diagnostic unavailable'); END")
    connection.execSQL("CREATE TRIGGER fail_motor_baseline BEFORE UPDATE ON motor_config_values BEGIN SELECT RAISE(FAIL, 'late config failure'); END")
    connection.close()
    db = open()
    var diagnosticFailed = false
    try { db.vescapeDao().insertDiagnosticEvent(DiagnosticEventEntity(occurredAtMs = 14_000, elapsedRealtimeMs = 3, eventName = "must-fail", operation = null, phase = null, boardId = null, message = null, propertiesJson = "{}")) } catch (_: Exception) { diagnosticFailed = true }
    assertTrue(diagnosticFailed)
    var configFailed = false
    try {
      ConfigPersistence(db.vescapeDao()).saveFreshMotor(boardId, config.getLong("signature"), config.getString("firmware"), mapOf("l_temp_fet_start" to 90.0), 5000)
    } catch (_: Exception) { configFailed = true }
    assertTrue(configFailed)
    assertEquals(mergedNoticeJson, db.vescapeDao().getBoardConfigChangeNotice(boardId)!!.diffsJson)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TRIGGER fail_motor_baseline")
    connection.execSQL("UPDATE board_config_change_notices SET diffs_json = 'not-json' WHERE board_id = '$boardId'")
    connection.close()
    db = open()
    var corruptFailed = false
    try {
      ConfigPersistence(db.vescapeDao()).saveFreshMotor(boardId, config.getLong("signature"), config.getString("firmware"), mapOf("l_temp_fet_start" to 90.0), 6000)
    } catch (_: Exception) { corruptFailed = true }
    assertTrue(corruptFailed)
    assertEquals(85.0, JSONObject(db.vescapeDao().getLatestMotorConfigValues(boardId)!!.valuesJson).getDouble("l_temp_fet_start"), 0.0)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("UPDATE board_config_values SET values_json = 'not-json' WHERE board_id = '$boardId'")
    connection.close()
    db = open()
    var corruptBaselineFailed = false
    try { ConfigPersistence(db.vescapeDao()).saveFreshBoard(boardId, base, mapOf("kp" to 4.0), 7000, null) } catch (_: Exception) { corruptBaselineFailed = true }
    assertTrue(corruptBaselineFailed)
    assertEquals("not-json", db.vescapeDao().getBoardConfigValues(boardId, base)!!.valuesJson)
    db.vescapeDao().clearBoardConfigState(boardId)
    assertEquals(null, db.vescapeDao().getBoardConfigValues(boardId, base))
    assertEquals(null, db.vescapeDao().getLatestMotorConfigValues(boardId))
    assertEquals(null, db.vescapeDao().getBoardConfigChangeNotice(boardId))
    var invalidIgnoredCount = 0
    val ignorePersistence = ConfigPersistence(db.vescapeDao(), onInvalidIgnoredFields = { invalidIgnoredCount++ })
    ignorePersistence.saveFreshMotor(
      boardId,
      config.getLong("signature"),
      config.getString("firmware"),
      mapOf("foc_offsets_current[0]" to 2010.43, "foc_offsets_voltage[0]" to -0.0062, "l_current_max" to 160.0),
      8000,
    )
    assertEquals(
      null,
      ignorePersistence.saveFreshMotor(
        boardId,
        config.getLong("signature"),
        config.getString("firmware"),
        mapOf("foc_offsets_current[0]" to 2010.67, "foc_offsets_voltage[0]" to -0.0061, "l_current_max" to 160.0),
        8100,
      ),
    )
    assertEquals(null, ignorePersistence.loadNotice(boardId))
    assertEquals(2010.67, JSONObject(db.vescapeDao().getLatestMotorConfigValues(boardId)!!.valuesJson).getDouble("foc_offsets_current[0]"), 0.0001)
    db.vescapeDao().upsertBoardConfigChangeNotice(
      BoardConfigChangeNoticeEntity(
        boardId,
        8150,
        BoardConfigChangeNotice(
          boardId,
          8150,
          listOf(
            BoardConfigChangeDiff("foc_offsets_current[0]", "foc_offsets_current[0]", null, 2010.43, 2010.67),
            BoardConfigChangeDiff("ki", "ki", null, 2.0, 3.0),
          ),
        ).diffsJson(),
      ),
    )
    assertEquals(listOf("ki"), ignorePersistence.loadNotice(boardId)?.diffs?.map { it.fieldId })
    assertEquals(
      null,
      ignorePersistence.saveFreshMotor(
        boardId,
        config.getLong("signature"),
        config.getString("firmware"),
        mapOf("foc_offsets_current[0]" to 2010.91, "foc_offsets_voltage[0]" to -0.006, "l_current_max" to 160.0),
        8175,
      ),
    )
    db.vescapeDao().deleteBoardConfigChangeNotice(boardId)
    ignorePersistence.saveFreshBoard(boardId, base, mapOf("kp" to 1.0, "ki" to 2.0), 8200, null)
    db.vescapeDao().upsertBoardSetting(BoardSettingEntity(boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY, "not-json", 8220))
    ignorePersistence.saveFreshBoard(boardId, base, mapOf("kp" to 1.0, "ki" to 2.0), 8230, null)
    assertTrue(invalidIgnoredCount > 0)
    db.vescapeDao().deleteBoardSetting(boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY)
    ignorePersistence.setFieldIgnored(boardId, "kp", true, now = 8250)
    ignorePersistence.saveFreshBoard(boardId, base, mapOf("kp" to 5.0, "ki" to 3.0), 8300, null)
    assertEquals(listOf("ki"), ignorePersistence.loadNotice(boardId)?.diffs?.map { it.fieldId })
    assertEquals(5.0, JSONObject(db.vescapeDao().getBoardConfigValues(boardId, base)!!.valuesJson).getDouble("kp"), 0.0)
    ignorePersistence.setFieldIgnored(boardId, "ki", true, now = 8350)
    assertEquals(null, ignorePersistence.loadNotice(boardId))
    assertEquals(
      listOf("kp", "ki"),
      BoardConfigChangeNotice.decodeIgnoredFields(
        db.vescapeDao().getBoardSetting(boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY)?.valueJson,
      ),
    )
    ignorePersistence.setFieldIgnored(boardId, "ki", false, now = 8400)
    assertEquals(listOf("ki"), ignorePersistence.loadNotice(boardId)?.diffs?.map { it.fieldId })
    ignorePersistence.clearIgnoredFields(boardId)
    assertEquals(null, db.vescapeDao().getBoardSetting(boardId, BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY))
    db.vescapeDao().clearBoardConfigState(boardId)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("CREATE TRIGGER fail_fault_sample BEFORE INSERT ON vesc_fault_capture_samples WHEN NEW.captured_at = 7900 BEGIN SELECT RAISE(FAIL, 'late fault capture failure'); END")
    connection.close()
    db = open()
    var captureFailed = false
    try {
      db.vescapeDao().saveVescFaultCapture(VescFaultCaptureEntity(secondFaultId, faultBoardId, 6000, 8000, captureSamples.length()), (0 until captureSamples.length()).map { captureSample(it).copy(occurrenceId = secondFaultId) })
    } catch (_: Exception) { captureFailed = true }
    assertTrue(captureFailed)
    assertTrue(db.vescapeDao().getVescFaultCaptureSamples(secondFaultId).isEmpty())
    assertEquals(null, db.vescapeDao().getVescFaultCapture(secondFaultId))
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TABLE board_warnings")
    connection.close()
    db = open()
    var warningQueryFailed = false
    try { db.vescapeDao().getAllBoardWarnings() } catch (_: Exception) { warningQueryFailed = true }
    assertTrue(warningQueryFailed)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TABLE vesc_fault_occurrences")
    connection.close()
    db = open()
    var faultQueryFailed = false
    try { db.vescapeDao().getAllVescFaults() } catch (_: Exception) { faultQueryFailed = true }
    assertTrue(faultQueryFailed)
    db.close()
    Files.deleteIfExists(path)
  }
  @Test
  fun tuneHistoryAndBoardAlertsSurviveReopenAndRollbackAtomically(): Unit = runBlocking {
    val fixture = JSONObject(checkNotNull(javaClass.classLoader?.getResource("tune-alert-persistence-contract.json")).readText())
    assertEquals("tune-history-alert-close-reopen-rollback", fixture.getString("scenario"))
    val boardId = fixture.getString("boardId")
    val profileValues = fixture.getJSONObject("profile")
    val alertValues = fixture.getJSONObject("alert")
    val expected = fixture.getJSONObject("expected")
    val path = Files.createTempFile("vescape-tune-alert-contract", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    val profile = TuneProfileEntity(profileValues.getString("id"), boardId, profileValues.getString("refloatBaseVersion"), profileValues.getString("name"), fieldsJson = profileValues.getString("initialFieldsJson"), createdAt = 1, updatedAt = 1)
    var db = open()
    var dao = db.vescapeDao()
    var persistence = TuneAlertPersistence(dao)
    persistence.createProfile(profile)
    val compatibility = fixture.getJSONObject("compatibility")
    val versions = compatibility.getJSONArray("storedVersions")
    for (index in 0 until versions.length()) {
      persistence.createProfile(profile.copy(id = "compat-$index", boardId = "compat-board", refloatBaseVersion = versions.getString(index)))
    }
    persistence.saveProfile(profile.id, profileValues.getString("updatedFieldsJson"), 2)
    persistence.saveAlert(AlertRuleEntity(boardId, alertValues.getString("id"), alertValues.getString("controlId"), alertValues.getDouble("threshold"), null, enabled = true, spec = alertValues.getString("spec"), createdAt = 1))
    persistence.setAlertEnabled(boardId, alertValues.getString("id"), false)
    db.close()

    db = open(); dao = db.vescapeDao(); persistence = TuneAlertPersistence(dao)
    assertEquals(profileValues.getString("updatedFieldsJson"), dao.getTuneProfile(profile.id)?.fieldsJson)
    val requests = compatibility.getJSONArray("requestVersions")
    for (index in 0 until requests.length()) {
      val visible = persistence.profiles("compat-board", requests.getString(index))
      assertEquals(compatibility.getInt("visibleCount"), visible.size)
      assertEquals((0..3).map { "compat-$it" }.toSet(), visible.map { it.id }.toSet())
      assertEquals(0, persistence.profiles("other-board", requests.getString(index)).size)
    }
    assertEquals("1.2.7-postfix", persistence.profile("compat-2")?.refloatBaseVersion)
    for (index in 0..2) dao.deleteTuneProfileSafe("compat-$index")
    var lastDeleteFailed = false
    try { dao.deleteTuneProfileSafe("compat-3") } catch (_: IllegalStateException) { lastDeleteFailed = true }
    assertTrue(lastDeleteFailed)
    val riderRule = persistence.alertRules(boardId) { throw it }.single { !AlertPresetPersistence.isPresetId(it.id) }
    assertEquals(alertValues.getString("id"), riderRule.id)
    assertEquals(expected.getBoolean("alertEnabled"), riderRule.enabled)
    assertEquals(null, persistence.profile("absent"))
    db.close()

    var connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("CREATE TRIGGER fail_tune_update BEFORE UPDATE ON tune_profiles BEGIN SELECT RAISE(FAIL, 'late tune failure'); END")
    connection.close()
    db = open(); dao = db.vescapeDao(); persistence = TuneAlertPersistence(dao)
    var failed = false
    try { persistence.saveProfile(profile.id, profileValues.getString("failedFieldsJson"), 3) } catch (_: Exception) { failed = true }
    assertTrue(failed)
    assertEquals(profileValues.getString("updatedFieldsJson"), dao.getTuneProfile(profile.id)?.fieldsJson)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TRIGGER fail_tune_update")
    connection.execSQL("UPDATE tune_profiles SET fields_json = 'not-json' WHERE id = '${profile.id}'")
    connection.close()
    db = open(); persistence = TuneAlertPersistence(db.vescapeDao())
    var malformedFailed = false
    try { persistence.profile(profile.id) } catch (_: Exception) { malformedFailed = true }
    assertTrue(malformedFailed)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TABLE alerts")
    connection.close()
    db = open(); persistence = TuneAlertPersistence(db.vescapeDao())
    var queryFailed = false
    try { persistence.alertRules(boardId) { throw it } } catch (_: Exception) { queryFailed = true }
    assertTrue(queryFailed)
    db.close()
    Files.deleteIfExists(path)
  }

  @Test
  fun favoriteCreateRenameTrimDeleteAndReopen(): Unit = runBlocking {
    val contract = JSONObject(checkNotNull(javaClass.classLoader?.getResource("favorite-persistence-contract.json")).readText())
    assertEquals("favorite-create-rename-trim-delete-reopen", contract.getString("scenario"))
    val input = contract.getJSONObject("input")
    val expected = contract.getJSONObject("expected")
    val samples = input.getJSONArray("samples")
    val points = (0 until samples.length()).map { index ->
      val sample = samples.getJSONObject(index)
      BucketTelemetryPoint(sample.getLong("capturedAtMs"), null, sample.getInt("speedCentiKmh"),
        80_000, 0, 0, 100, sample.getLong("odometerCm"), 300, 300)
    }
    val summary = buildFavoriteSummary(buildTelemetryBuckets(points, emptyList()))
    assertEquals(expected.getInt("sampleCount"), summary.sampleCount)
    assertEquals(expected.getLong("distanceCm"), summary.distanceCm)
    assertEquals(expected.getInt("avgSpeedCentiKmh"), summary.avgSpeedCentiKmh)
    val path = Files.createTempFile("vescape-favorite-contract", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    var db = open()
    val createdRange = TelemetryTimeRange(input.getLong("startMs"), input.getLong("endMs"))
    val created = persistFavorite(db.vescapeDao(), null, createdRange, input.getString("boardId"), input.getString("name"), input.getLong("startMs"), { input.getString("id") }) { requested, boardId ->
      assertEquals(createdRange, requested); assertEquals(input.getString("boardId"), boardId); summary
    }!!
    val trimmedRange = TelemetryTimeRange(input.getLong("trimmedStartMs"), input.getLong("trimmedEndMs"))
    val trimmed = persistFavorite(db.vescapeDao(), created.id, trimmedRange, null, input.getString("renamed"), created.updatedAt + 1, { error("must preserve id") }) { requested, boardId ->
      assertEquals(trimmedRange, requested); assertEquals(input.getString("boardId"), boardId); summary
    }!!
    assertEquals(input.getString("boardId"), trimmed.boardId)
    val conflicting = persistFavorite(db.vescapeDao(), created.id, trimmedRange, "conflicting-board", input.getString("renamed"), trimmed.updatedAt + 1, { error("must preserve id") }) { _, boardId ->
      assertEquals(input.getString("boardId"), boardId); summary
    }!!
    assertEquals(input.getString("boardId"), conflicting.boardId)
    val ownerless = persistFavorite(db.vescapeDao(), null, createdRange, null, null, created.updatedAt, { "ownerless-favorite" }) { _, boardId ->
      assertEquals(null, boardId); summary
    }!!
    val ownerlessUpdated = persistFavorite(db.vescapeDao(), ownerless.id, trimmedRange, "conflicting-board", null, ownerless.updatedAt + 1, { error("must preserve id") }) { _, boardId ->
      assertEquals(null, boardId); summary
    }!!
    assertEquals(null, ownerlessUpdated.boardId)
    assertEquals(1, db.vescapeDao().deleteFavorite(ownerless.id))
    db.close()
    db = open()
    val reopened = db.vescapeDao().getFavorite(created.id)!!
    assertEquals(created.id, reopened.id)
    assertEquals(created.createdAt, reopened.createdAt)
    assertEquals(input.getString("renamed"), reopened.name)
    assertEquals(input.getLong("trimmedStartMs"), reopened.startMs)
    assertEquals(expected.getInt("sampleCount"), reopened.sampleCount)
    val protectedRange = expandTelemetryRangeToBuckets(TelemetryTimeRange(reopened.startMs, reopened.endMs))
    val deletable = subtractProtectedTelemetryRanges(TelemetryTimeRange(0, 120_000), listOf(protectedRange))
    assertTrue(deletable.all { it.endMs < protectedRange.startMs || it.startMs > protectedRange.endMs })
    db.vescapeDao().insertFavoriteMedia(FavoriteMediaEntity(
      "owned-media", created.id, null, "image/jpeg", "photo", 1, "00", created.createdAt,
    ))
    db.close()
    var connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("CREATE TRIGGER fail_favorite_delete BEFORE DELETE ON favorites BEGIN SELECT RAISE(FAIL, 'late Favorite delete failure'); END")
    connection.close()
    db = open()
    var deleteFailed = false
    try { db.vescapeDao().deleteFavorite(created.id) } catch (_: Exception) { deleteFailed = true }
    assertTrue(deleteFailed)
    assertEquals(1, db.vescapeDao().getFavoriteMedia(created.id).size)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TRIGGER fail_favorite_delete")
    connection.close()
    db = open()
    assertEquals(1, db.vescapeDao().deleteFavorite(created.id))
    assertEquals(null, db.vescapeDao().getFavorite(created.id))
    db.close()
    Files.deleteIfExists(path)
  }
  @Test
  fun boardAndSettingsSurviveReopenAndFailuresStayExplicit(): Unit = runBlocking {
    val fixture = JSONObject(
      checkNotNull(javaClass.classLoader?.getResource("board-settings-persistence-contract.json")).readText(),
    )
    assertEquals("board-settings-close-reopen", fixture.getString("scenario"))
    val board = fixture.getJSONObject("board")
    val setting = fixture.getJSONObject("setting")
    val path = Files.createTempFile("vescape-board-settings", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()

    var db = open()
    var persistence = BoardSettingsPersistence(db.vescapeDao())
    val boardId = board.getString("id")
    val createdAt = board.getLong("createdAt")
    persistence.upsertBoard(
      BoardEntity(boardId, board.getString("name"), "AA:BB", createdAt),
      listOf(BoardSettingEntity(boardId, "description", JSONObject.quote(board.getString("description")), createdAt)),
      emptyList(),
    )
    db.vescapeDao().upsertBoardConfigValues(BoardConfigValuesEntity("delete-rollback", "1.0", "{}", createdAt))
    db.vescapeDao().upsertBoardConfigChangeNotice(BoardConfigChangeNoticeEntity("delete-rollback", createdAt, "[]"))
    persistence.upsertSetting(AppSettingEntity(setting.getString("key"), setting.getString("valueJson"), createdAt))
    persistence.upsertBoard(BoardEntity(boardId, board.getString("renamed"), "AA:BB", createdAt), emptyList(), emptyList())
    persistence.upsertSetting(AppSettingEntity(setting.getString("key"), setting.getString("updatedValueJson"), createdAt + 1))
    val units = fixture.getJSONObject("units")
    assertEquals(units.getString("default"), AppSettings().distanceUnit)
    assertEquals("km", validDistanceUnit(null) ?: AppSettings().distanceUnit)
    val invalidUnits = units.getJSONArray("invalid")
    for (i in 0 until invalidUnits.length()) assertEquals(null, validDistanceUnit(invalidUnits.get(i)))
    persistence.upsertSetting(AppSettingEntity("distanceUnit", JSONObject.quote(checkNotNull(validDistanceUnit(units.getString("selected")))), createdAt))
    val clock = fixture.getJSONObject("timeFormat")
    assertEquals(clock.getString("default"), AppSettings().timeFormat)
    val invalidFormats = clock.getJSONArray("invalid")
    for (i in 0 until invalidFormats.length()) assertEquals(null, validTimeFormat(invalidFormats.get(i)))
    persistence.upsertSetting(AppSettingEntity("timeFormat", JSONObject.quote(checkNotNull(validTimeFormat(clock.getString("selected")))), createdAt))
    val dateFormat = fixture.getJSONObject("dateFormat")
    assertEquals(dateFormat.getString("default"), AppSettings().dateFormat)
    val invalidDateFormats = dateFormat.getJSONArray("invalid")
    for (i in 0 until invalidDateFormats.length()) assertEquals(null, validDateFormat(invalidDateFormats.get(i)))
    persistence.upsertSetting(AppSettingEntity("dateFormat", JSONObject.quote(checkNotNull(validDateFormat(dateFormat.getString("selected")))), createdAt))
    val reroute = fixture.getJSONObject("navigationReroute")
    val rerouteKey = reroute.getString("key")
    assertEquals(reroute.getDouble("default"), AppSettings().navigationRerouteDistanceMeters, 0.0)
    persistence.upsertSetting(AppSettingEntity(rerouteKey, reroute.getDouble("selected").toString(), createdAt))
    val trail = fixture.getJSONObject("telemetryTrail")
    val trailKey = trail.getString("key")
    assertEquals(trail.getBoolean("default"), AppSettings().wearTelemetryTrailEnabled)
    persistence.upsertSetting(AppSettingEntity(trailKey, trail.getBoolean("selected").toString(), createdAt))

    db.close()

    db = open()
    persistence = BoardSettingsPersistence(db.vescapeDao())
    assertEquals(units.getString("selected"), persistence.getSettings(mapOf("distanceUnit" to AppSettings().distanceUnit))["distanceUnit"])
    val clockDefaults = mapOf("timeFormat" to AppSettings().timeFormat)
    assertEquals(clock.getString("selected"), persistence.getSettings(clockDefaults)["timeFormat"])
    persistence.deleteSetting("timeFormat")
    assertEquals(clock.getString("default"), persistence.getSettings(clockDefaults)["timeFormat"])
    val dateDefaults = mapOf("dateFormat" to AppSettings().dateFormat)
    assertEquals(dateFormat.getString("selected"), persistence.getSettings(dateDefaults)["dateFormat"])
    persistence.deleteSetting("dateFormat")
    assertEquals(dateFormat.getString("default"), persistence.getSettings(dateDefaults)["dateFormat"])
    val rerouteDefaults = mapOf(rerouteKey to AppSettings().navigationRerouteDistanceMeters)
    assertEquals(reroute.getDouble("selected"), (persistence.getSettings(rerouteDefaults)[rerouteKey] as Number).toDouble(), 0.0)
    persistence.deleteSetting(rerouteKey)
    assertEquals(reroute.getDouble("default"), (persistence.getSettings(rerouteDefaults)[rerouteKey] as Number).toDouble(), 0.0)
    val trailDefaults = mapOf(trailKey to AppSettings().wearTelemetryTrailEnabled)
    assertEquals(trail.getBoolean("selected"), persistence.getSettings(trailDefaults)[trailKey])
    persistence.deleteSetting(trailKey)
    assertEquals(trail.getBoolean("default"), persistence.getSettings(trailDefaults)[trailKey])
    persistence.deleteSetting("distanceUnit")
    assertEquals(units.getString("default"), persistence.getSettings(mapOf("distanceUnit" to AppSettings().distanceUnit))["distanceUnit"])
    assertEquals(board.getString("renamed"), persistence.getBoards().single().name)
    assertEquals(JSONObject.quote(board.getString("description")), persistence.getBoardSettings(boardId).single().valueJson)
    assertEquals(setting.getString("updatedValueJson"), persistence.getSettings().single { it.key == setting.getString("key") }.valueJson)
    persistence.deleteSetting(setting.getString("key"))
    assertTrue(persistence.getSettings().none { it.key == setting.getString("key") })
    assertEquals("system", persistence.getSettings(mapOf(setting.getString("key") to "system"))[setting.getString("key")])
    persistence.upsertSetting(AppSettingEntity(setting.getString("key"), setting.getString("malformedValueJson"), createdAt + 2))
    var malformedFailed = false
    try { persistence.getSettings(mapOf(setting.getString("key") to "system")) } catch (_: Exception) { malformedFailed = true }
    assertTrue(malformedFailed)
    persistence.deleteSetting(setting.getString("key"))
    persistence.deleteBoard(boardId, createdAt + 2)
    assertTrue(persistence.getBoards().isEmpty())
    assertEquals(boardId, persistence.getBoard(boardId)?.id)
    assertTrue(persistence.getBoardSettings(boardId).isEmpty())
    db.close()

    var connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("CREATE TRIGGER fail_board_setting BEFORE INSERT ON board_settings BEGIN SELECT RAISE(FAIL, 'deterministic failure'); END")
    connection.close()
    db = open()
    persistence = BoardSettingsPersistence(db.vescapeDao())
    var saveFailed = false
    try {
      persistence.upsertBoard(
        BoardEntity("rollback", "Must Roll Back", null, createdAt),
        listOf(BoardSettingEntity("rollback", "description", "\"fail\"", createdAt)),
        emptyList(),
      )
    } catch (_: Exception) { saveFailed = true }
    assertTrue(saveFailed)
    assertEquals(null, persistence.getBoard("rollback"))
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TRIGGER fail_board_setting")
    connection.execSQL("CREATE TRIGGER fail_board_tombstone BEFORE UPDATE ON boards WHEN NEW.deleted_at IS NOT NULL BEGIN SELECT RAISE(FAIL, 'late delete failure'); END")
    connection.close()
    db = open()
    persistence = BoardSettingsPersistence(db.vescapeDao())
    persistence.upsertBoard(
      BoardEntity("delete-rollback", "Keep", null, createdAt),
      listOf(BoardSettingEntity("delete-rollback", "description", "\"keep\"", createdAt)),
      emptyList(),
    )
    var deleteFailed = false
    try { persistence.deleteBoard("delete-rollback", createdAt + 3) } catch (_: Exception) { deleteFailed = true }
    assertTrue(deleteFailed)
    assertEquals("Keep", persistence.getBoards().single().name)
    assertEquals(1, persistence.getBoardSettings("delete-rollback").size)
    assertEquals("{}", db.vescapeDao().getBoardConfigValues("delete-rollback", "1.0")?.valuesJson)
    assertEquals("[]", db.vescapeDao().getBoardConfigChangeNotice("delete-rollback")?.diffsJson)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TRIGGER fail_board_tombstone")
    connection.execSQL("DROP TABLE app_settings")
    connection.close()
    db = open()
    persistence = BoardSettingsPersistence(db.vescapeDao())
    var readFailed = false
    try { persistence.getSettings() } catch (_: Exception) { readFailed = true }
    assertTrue(readFailed)
    db.close()
    Files.deleteIfExists(path)
  }

  @Test
  fun historyReadsDistinguishEmptyCurrentPagedAndFailure(): Unit = runBlocking {
    val contract = JSONObject(
      checkNotNull(javaClass.classLoader?.getResource("history-read-contract.json")).readText(),
    )
    assertEquals("precomputed-history-reads", contract.getString("scenario"))
    val expected = contract.getJSONObject("expected")
    val gapMs = contract.getLong("gapMs")
    val path = Files.createTempFile("vescape-history-read", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()

    var db = open()
    val emptyPage = readRideHistoryPage(db.vescapeDao(), mapOf("limit" to contract.getInt("pageSize")), gapMs)
    assertEquals(expected.getInt("emptySessionCount"), (emptyPage["sessions"] as List<*>).size)
    val emptyStats = readProfileStatsSnapshot(db.vescapeDao(), emptyMap(), gapMs)
    assertEquals(expected.getInt("emptyRideCount"), (emptyStats["total"] as Map<*, *>)["rideCount"])

    val recording = JSONObject(
      checkNotNull(javaClass.classLoader?.getResource("recording-persistence-contract.json")).readText(),
    )
    val boardId = recording.getString("boardId")
    val samples = recording.getJSONArray("samples")
    val points = (0 until samples.length()).map { index ->
      val sample = samples.getJSONObject(index)
      BucketTelemetryPoint(sample.getLong("capturedAtMs"), boardId, sample.getInt("speedCentiKmh"),
        sample.getInt("batteryVoltageMv"), 5000, 2000, 200, sample.getLong("odometerCm"), 300, 350)
    }
    val current = buildTelemetryBuckets(points, emptyList()).single()
    val nextPoints = points.map { point ->
      point.copy(capturedAtMs = point.capturedAtMs + 60_000L, odometerCm = point.odometerCm?.plus(100L))
    }
    val currentNext = buildTelemetryBuckets(nextPoints, emptyList()).single()
    val offset = contract.getLong("olderRideOffsetMs")
    val older = current.copy(
      bucketStartMs = current.bucketStartMs - offset,
      firstSampleAtMs = current.firstSampleAtMs - offset,
      lastSampleAtMs = current.lastSampleAtMs - offset,
      firstMovingAtMs = current.firstMovingAtMs?.minus(offset),
      lastMovingAtMs = current.lastMovingAtMs?.minus(offset),
    )
    RecordingPersistence(db.vescapeDao()).commit(emptyList(), listOf(current, currentNext, older), emptyList())
    assertEquals(3, db.vescapeDao().getAllHistoryBucketsAsc().size)
    assertEquals(2, (readRideHistoryPage(db.vescapeDao(), mapOf("limit" to 50), gapMs)["sessions"] as List<*>).size)
    val first = readRideHistoryPage(db.vescapeDao(), mapOf("limit" to contract.getInt("pageSize")), gapMs)
    assertEquals(expected.getInt("firstPageSessionCount"), (first["sessions"] as List<*>).size)
    assertEquals(expected.getBoolean("firstPageHasMore"), first["hasMore"])
    val firstSession = (first["sessions"] as List<Map<String, Any?>>).single()
    assertEquals(expected.getLong("currentStartAtMs"), firstSession["startAtMs"])
    assertEquals(expected.getLong("currentEndAtMs"), firstSession["endAtMs"])
    assertEquals(expected.getInt("currentSampleCount"), firstSession["sampleCount"])
    assertEquals(expected.getDouble("currentDistanceM"), firstSession["distanceM"])
    val second = readRideHistoryPage(
      db.vescapeDao(),
      mapOf("limit" to contract.getInt("pageSize"), "cursorBeforeMs" to first["nextCursorBeforeMs"]),
      gapMs,
    )
    assertEquals(expected.getInt("secondPageSessionCount"), (second["sessions"] as List<*>).size)
    assertEquals(expected.getBoolean("secondPageHasMore"), second["hasMore"])
    assertEquals(older.firstSampleAtMs, (second["sessions"] as List<Map<String, Any?>>).single()["startAtMs"])
    val currentStart = firstSession["startAtMs"] as Long
    val fromCurrent = readRideHistoryPage(db.vescapeDao(), mapOf("limit" to 50, "fromMs" to currentStart), gapMs)
    assertEquals(listOf(currentStart), (fromCurrent["sessions"] as List<Map<String, Any?>>).map { it["startAtMs"] })
    assertEquals(false, fromCurrent["hasMore"])
    val beforeCurrent = readRideHistoryPage(db.vescapeDao(), mapOf("limit" to 50, "toMs" to currentStart), gapMs)
    assertEquals(listOf(older.firstSampleAtMs), (beforeCurrent["sessions"] as List<Map<String, Any?>>).map { it["startAtMs"] })
    assertTrue((readRideHistoryPage(db.vescapeDao(), mapOf("boardIds" to listOf("other-board")), gapMs)["sessions"] as List<*>).isEmpty())
    assertEquals(2, countRideHistory(db.vescapeDao(), emptyMap(), gapMs))
    assertEquals(1, countRideHistory(db.vescapeDao(), mapOf("fromMs" to currentStart), gapMs))
    assertEquals(2, countRideHistory(db.vescapeDao(), mapOf("boardIds" to listOf(boardId)), gapMs))
    db.vescapeDao().insertWeatherObservation(
      WeatherObservationEntity.of(WeatherObservation(currentStart - 1, 2, 0, null, true)),
    )
    val cold = readRideHistoryPage(db.vescapeDao(), mapOf("weather" to listOf("cold")), gapMs)
    assertEquals(listOf(currentStart), (cold["sessions"] as List<Map<String, Any?>>).map { it["startAtMs"] })
    assertTrue((readRideHistoryPage(db.vescapeDao(), mapOf("weather" to listOf("hot")), gapMs)["sessions"] as List<*>).isEmpty())
    assertEquals(1, countRideHistory(db.vescapeDao(), mapOf("weather" to listOf("clear", "rain", "cold")), gapMs))
    assertEquals(0, countRideHistory(db.vescapeDao(), mapOf("weather" to listOf("rain", "cold")), gapMs))
    db.vescapeDao().clearWeatherObservations()
    val stats = readProfileStatsSnapshot(db.vescapeDao(), emptyMap(), gapMs)
    val total = stats["total"] as Map<*, *>
    assertEquals(expected.getInt("profileRideCount"), total["rideCount"])
    assertEquals(expected.getLong("profileRideTimeMs"), total["rideTimeMs"])
    assertEquals(expected.getDouble("profileDistanceM"), total["distanceM"])
    assertEquals(expected.getDouble("profileTopSpeedKmh"), total["topSpeedKmh"])
    assertEquals(expected.getDouble("profileAvgSpeedKmh"), total["avgSpeedKmh"])
    assertEquals(expected.getInt("profileMonthCount"), (stats["months"] as List<*>).size)
    val withMonthStats = readProfileStatsSnapshot(db.vescapeDao(), mapOf("includeMonthStats" to true), gapMs)
    assertEquals(listOf((stats["selectedMonth"] as Map<*, *>) + ("stats" to stats["monthly"])), withMonthStats["monthStats"])
    assertNull(stats["monthStats"])
    val currentId = firstSession["id"] as String
    val olderId = (second["sessions"] as List<Map<String, Any?>>).single()["id"] as String
    assertEquals(currentId, total["longestRideId"])
    assertEquals(currentId, readRideSession(db.vescapeDao(), currentId, gapMs)?.get("id"))
    assertEquals(olderId, readRideSession(db.vescapeDao(), olderId, gapMs)?.get("id"))
    assertNull(readRideSession(db.vescapeDao(), "$boardId:1:2", gapMs))
    assertEquals(expected.getInt("selectedYear"), (stats["selectedMonth"] as Map<*, *>)["year"])
    assertEquals(expected.getInt("selectedMonth"), (stats["selectedMonth"] as Map<*, *>)["month"])
    val olderSession = (second["sessions"] as List<Map<String, Any?>>).single()
    val picked = selectedRides(db.vescapeDao(), mapOf("filter" to mapOf("boardIds" to listOf(boardId)), "excludeIds" to listOf(currentId)), gapMs)
    assertEquals(listOf(older.firstSampleAtMs), picked.map { it.fromMs })
    assertEquals(olderSession["boardName"], picked.single().name)
    assertEquals(listOf(RideBatch.Item(1, 2, null, "Fav")),
      selectedRides(db.vescapeDao(), mapOf("rides" to listOf(mapOf("fromMs" to 1, "toMs" to 2, "name" to "Fav"))), gapMs))
    val utc = java.time.ZoneOffset.UTC
    val day = 1_785_772_800_000L
    val batch = listOf(RideBatch.Item(day, day + 1, null, "Pint X"), RideBatch.Item(day + 30_000, day + 40_000, null, "Pint X"),
      RideBatch.Item(day + 86_400_000, day + 86_400_001, null, "Ł"))
    val exportDir = Files.createTempDirectory("vescape-batch").toFile()
    val progress = mutableListOf<Int>()
    val zipped = RideBatch.zip(exportDir, batch, RideExport.Format.CSV, utc, { false }, { done, _ -> progress += done }) { writer, item ->
      repeat(5_000) { writer.write("ride ${item.fromMs}\n") }
    }
    val zipFile = java.io.File(java.net.URI(zipped["uri"] as String))
    assertEquals("vescape-rides-2026-08-03_2026-08-04.zip", zipFile.name)
    assertEquals(listOf(1, 2, 3), progress)
    val unzipped = mutableMapOf<String, String>()
    java.util.zip.ZipInputStream(zipFile.inputStream()).use { zip ->
      while (true) { val entry = zip.nextEntry ?: break; unzipped[entry.name] = zip.readBytes().toString(Charsets.UTF_8) }
    }
    assertEquals(setOf("2026-08-03_1600_Pint-X.csv", "2026-08-03_1600_Pint-X-2.csv", "2026-08-04_1600_ride.csv"), unzipped.keys)
    assertEquals("ride ${day + 30_000}\n".repeat(5_000), unzipped["2026-08-03_1600_Pint-X-2.csv"])
    assertEquals("vescape-rides-2026-08-03.zip", RideBatch.zipName(batch.take(1), utc))
    var cancelled = false
    try { RideBatch.zip(exportDir, batch, RideExport.Format.CSV, utc, { true }, { _, _ -> }) { writer, _ -> writer.write("x") } }
    catch (_: RideBatch.Cancelled) { cancelled = true }
    assertTrue(cancelled)
    assertEquals(1, exportDir.listFiles()!!.size)
    exportDir.deleteRecursively()
    db.vescapeDao().deleteBoardRanges(mapOf(boardId to listOf(TelemetryTimeRange(older.firstSampleAtMs, olderSession["endAtMs"] as Long))))
    assertEquals(1, countRideHistory(db.vescapeDao(), emptyMap(), gapMs))

    db.close()
    val connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TABLE telemetry_minute_buckets")
    connection.close()
    db = open()
    var pageFailed = false
    try { readRideHistoryPage(db.vescapeDao(), emptyMap(), gapMs) } catch (_: Exception) { pageFailed = true }
    assertTrue(pageFailed)
    var profileFailed = false
    try { readProfileStatsSnapshot(db.vescapeDao(), emptyMap(), gapMs) } catch (_: Exception) { profileFailed = true }
    assertTrue(profileFailed)
    db.close()
    Files.deleteIfExists(path)
  }

  @Test
  fun failedTransactionRollsBackAndStopsIngestion(): Unit = runBlocking {
    val path = Files.createTempFile("vescape-recording-failure", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    var db = open()
    var persistence = RecordingPersistence(db.vescapeDao())
    fun marker(at: Long, type: String) = TelemetryMarkerEntity(
      occurredAtMs = at, elapsedRealtimeMs = at, type = type, boardId = null, message = null, gapMs = null,
    )
    persistence.commit(emptyList(), emptyList(), listOf(marker(1, "committed")))
    db.close()
    var connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("""
      CREATE TRIGGER fail_recording_marker BEFORE INSERT ON telemetry_markers
      WHEN NEW.type = 'fail' BEGIN SELECT RAISE(FAIL, 'deterministic recording failure'); END
    """.trimIndent())
    connection.close()
    db = open()
    persistence = RecordingPersistence(db.vescapeDao())
    var reports = 0
    val boundary = RecordingCommitBoundary(persistence, onFailure = { reports++ })
    val failingFlush = async(start = CoroutineStart.UNDISPATCHED) {
      boundary.commit(emptyList(), emptyList(), listOf(marker(2, "pending"), marker(3, "fail")))
    }
    val competingFlush = async {
      boundary.commit(emptyList(), emptyList(), listOf(marker(4, "after_failure")))
    }
    assertFalse(failingFlush.await())
    assertFalse(competingFlush.await())
    assertFalse(boundary.isAccepting())
    assertFalse(boundary.commit(emptyList(), emptyList(), listOf(marker(5, "later"))))
    assertEquals(1, reports)
    db.close()
    connection = BundledSQLiteDriver().open(path.toString())
    connection.execSQL("DROP TRIGGER fail_recording_marker")
    connection.close()
    db = open()
    assertEquals(listOf("committed"), db.vescapeDao().getMarkers(0, Long.MAX_VALUE, null).map { it.type })
    db.close()
    Files.deleteIfExists(path)
  }

  @Test
  fun movingRecordingSurvivesCloseAndReopen(): Unit = runBlocking {
    val fixture = JSONObject(
      checkNotNull(javaClass.classLoader?.getResource("recording-persistence-contract.json")).readText(),
    )
    assertEquals("moving-recording-close-reopen", fixture.getString("scenario"))
    val path = Files.createTempFile("vescape-recording-contract", ".db")
    Files.deleteIfExists(path)

    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate)
      .setDriver(BundledSQLiteDriver())
      .build()

    var db = open()
    val samples = fixture.getJSONArray("samples")
    val boardId = fixture.getString("boardId")
    val frames = (0 until samples.length()).map { index ->
      val sample = samples.getJSONObject(index)
      TelemetryFrameEntity(
        capturedAtMs = sample.getLong("capturedAtMs"), elapsedRealtimeMs = sample.getLong("elapsedRealtimeMs"),
        boardId = boardId, canId = null, flags = TELEMETRY_FLAG_KEYFRAME,
        changedMask1 = Int.MAX_VALUE, changedMask2 = 1,
        speedCentiKmh = sample.getInt("speedCentiKmh"), batteryVoltageMv = sample.getInt("batteryVoltageMv"),
        motorCurrentMa = 5000, batteryCurrentMa = 2000, dutyPermille = 200,
        pitchCentiDeg = 0, rollCentiDeg = 0, balancePitchCentiDeg = 0, balanceCurrentMa = 0,
        erpm = 1000, state = 1, switchState = 2, adc1Milli = 1000, adc2Milli = 1000,
        odometerCm = sample.getLong("odometerCm"), tempMosfetDeciC = 300, tempMotorDeciC = 350,
      )
    }
    val expected = fixture.getJSONObject("expected")
    val points = (0 until samples.length()).map { index ->
      val sample = samples.getJSONObject(index)
      BucketTelemetryPoint(sample.getLong("capturedAtMs"), boardId, sample.getInt("speedCentiKmh"),
        sample.getInt("batteryVoltageMv"), 5000, 2000, 200, sample.getLong("odometerCm"), 300, 350)
    }
    val buckets = buildTelemetryBuckets(points, emptyList())
    RecordingPersistence(db.vescapeDao()).commit(frames, buckets, emptyList())
    db.close()

    db = open()
    val dao = db.vescapeDao()
    assertEquals(expected.getLong("frameCount"), dao.countFrames())
    val reopened = RecordingPersistence(dao).readCommittedRide()
    assertEquals(expected.getInt("bucketCount"), reopened.size)
    assertEquals(expected.getInt("sampleCount"), reopened.single().sampleCount)
    assertEquals(expected.getLong("rideStartAtMs"), reopened.single().firstSampleAtMs)
    assertEquals(expected.getLong("rideEndAtMs"), reopened.single().lastSampleAtMs)
    assertEquals(expected.getInt("movingSampleCount"), reopened.single().movingSpeedSampleCount)
    assertEquals(expected.getLong("sumMovingSpeedCentiKmh"), reopened.single().sumMovingAbsSpeedCentiKmh)
    assertEquals(expected.getInt("maxSpeedCentiKmh"), reopened.single().maxAbsSpeedCentiKmh)
    assertEquals(expected.getInt("minBatteryVoltageMv"), reopened.single().minBatteryVoltageMv)
    assertEquals(expected.getLong("firstOdometerCm"), reopened.single().firstOdometerCm)
    assertEquals(expected.getLong("lastOdometerCm"), reopened.single().lastOdometerCm)
    db.close()
    Files.deleteIfExists(path)
  }
}
