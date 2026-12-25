package expo.modules.vescapecore.telemetry

import expo.modules.vescapecore.database.LastGpsLocation
import expo.modules.vescapecore.navigation.DEFAULT_REROUTE_DISTANCE_METERS
import expo.modules.vescapecore.navigation.REROUTE_DISTANCE_RANGE
import expo.modules.vescapecore.weather.WEATHER_ALERT_LEVEL_DEFAULT
import expo.modules.vescapecore.weather.WEATHER_ALERT_LEVEL_SETTINGS
import app.vescape.core.config.BoardConfigValues
import app.vescape.core.config.MotorConfigValues
import app.vescape.core.config.BoardConfigChangeNotice
import app.vescape.core.config.BoardConfigRevisionSource
import app.vescape.core.config.RefloatConfigSchema
import expo.modules.vescapecore.recording.RecordingStorageFailure

import expo.modules.vescapecore.diagnostics.DiagnosticReporter

import expo.modules.vescapecore.service.BoardSessionHost

import app.vescape.core.protocol.BoardTransport
import expo.modules.vescapecore.alerts.MySounds
import expo.modules.vescapecore.alerts.EFFECTS_PACK_FALLBACK
import expo.modules.vescapecore.alerts.EFFECTS_PACK_IDS
import expo.modules.vescapecore.alerts.RENAMED_EFFECTS_PACK_IDS
import expo.modules.vescapecore.alerts.RENAMED_VOICE_PACK_IDS
import expo.modules.vescapecore.alerts.RETIRED_EFFECTS_PACK_IDS
import expo.modules.vescapecore.alerts.VOICE_LEVELS
import expo.modules.vescapecore.alerts.VOICE_LEVEL_DEFAULT
import expo.modules.vescapecore.alerts.VOICE_MATCHING
import expo.modules.vescapecore.alerts.VOICE_PACK_IDS
import expo.modules.vescapecore.watch.WatchMapGauges
import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import app.vescape.core.alerts.AlertRule
import app.vescape.core.alerts.normalizedAlertRepeatSeconds
import expo.modules.vescapecore.database.AlertRuleEntity
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.database.BoardConfigValuesEntity
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.BoardSettingEntity
import expo.modules.vescapecore.database.PlaceEntity
import expo.modules.vescapecore.database.TuneProfileEntity
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.sync.SyncCoordinator

// @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `AppDataScope`
// @parity /modules/vescape-core/src/index.ts `AppDataChangedEvent`
internal enum class AppDataScope(val wire: String) {
  BOARDS("boards"),
  ALERTS("alerts"),
  SETTINGS("settings"),
  TUNE_PROFILES("tuneProfiles"),
  PLACES("places"),
  ACCESSORIES("accessories"),
  BOARD_WARNINGS("boardWarnings"),
  VESC_FAULTS("vescFaults"),
  BOARD_CONFIG_REVISIONS("boardConfigRevisions"),
}

/** @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `voice` */
internal fun validVoice(value: Any?): String? =
  (value as? String)?.let { RENAMED_VOICE_PACK_IDS[it] ?: it }?.takeIf { it == VOICE_MATCHING || it in VOICE_PACK_IDS }

internal fun validMapStyleKey(value: Any?): String? =
  (value as? String)?.takeIf { it in setOf("onedark", "outdoors", "satellite", "mapy") }

internal fun validThemeMode(value: Any?): String? =
  (value as? String)?.takeIf { it in setOf("system", "light", "dark", "sun") }

/** @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `navigationRerouteDistanceMeters` */
internal fun validRerouteDistanceMeters(value: Any?): Double? =
  (value as? Number)?.toDouble()?.takeIf { it.isFinite() && it in REROUTE_DISTANCE_RANGE }

internal fun validMapOrientationMode(value: Any?): String? =
  (value as? String)?.takeIf { it in setOf("northUp", "gpsHeading", "phoneHeading", "freeRotate") }

internal fun validSatelliteImageryOpacity(value: Any?): Double? =
  (value as? Number)
    ?.toDouble()
    ?.takeIf { it.isFinite() }
    ?.coerceIn(0.1, 1.0)

internal fun validSatelliteImagerySaturation(value: Any?): Double? =
  (value as? Number)
    ?.toDouble()
    ?.takeIf { it.isFinite() }
    ?.coerceIn(-1.0, 1.0)

internal fun validLiveHistoryLimitMinutes(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(MIN_LIVE_HISTORY_LIMIT_MINUTES, MAX_LIVE_HISTORY_LIMIT_MINUTES)

internal fun validSocEstimateWindowSeconds(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(0, 120)

internal fun validBoardMoveStrengthPercent(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(10, 100)

/** @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `speedScaledVolumeMinPercent` */
internal fun validSpeedScaledVolumeMinPercent(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(10, 90)

/** @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `speedScaledVolumeSpeedKmh` */
internal fun validSpeedScaledVolumeSpeedKmh(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(0, 50)

internal fun validTelemetryPollRateHz(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(0, 100)

internal fun validCompanionCooldownMinutes(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(0, 1440)

internal fun validDismissedCommunityMessageIds(value: Any?): List<String>? {
  val list = value as? List<*> ?: return null
  return list.filterIsInstance<String>().filter { it.isNotEmpty() }.distinct()
}

/**
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `boardQuickControls`
 * @parity /modules/vescape-core/src/index.ts `BOARD_QUICK_CONTROLS`
 */
internal val BOARD_QUICK_CONTROLS = setOf("tune", "main-lights", "headlight", "tilt", "move", "legal")

/**
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `pinnedBoardControls`
 */
internal fun validPinnedBoardControls(value: Any?): List<String>? {
  val list = value as? List<*> ?: return null
  return list.filterIsInstance<String>()
    .filter { it in BOARD_QUICK_CONTROLS }
    .distinct()
}

internal fun validRideSplitGapMinutes(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(1, 1440)

internal fun validAutoCloseDelayMinutes(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(1, 1440)

internal const val DEFAULT_TOP_SPEED_KMH = 50.0

/**
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `topSpeedKmh`
 */
internal fun validTopSpeedKmh(value: Any?): Double? =
  (value as? Number)
    ?.toDouble()
    ?.takeIf { it.isFinite() }
    ?.coerceIn(5.0, 150.0)

internal fun validWearTiltRatePercent(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(1, 100)

internal fun validWearPushRateHz(value: Any?): Int? =
  (value as? Number)
    ?.toInt()
    ?.coerceIn(1, 20)

private val historyMetricHotRangeKeys = setOf(
  "speed",
  "duty",
  "battery",
  "tempMotor",
  "tempController",
  "motorCurrent",
  "batteryCurrent",
)

private fun validHistoryMetricHotRanges(value: Any?): Map<String, Map<String, Double>>? {
  val entries: Sequence<Pair<String, Any?>> = when (value) {
    is JSONObject -> value.keys().asSequence().map { it to value.opt(it) }
    is Map<*, *> -> value.asSequence().mapNotNull { (key, range) ->
      (key as? String)?.let { it to range }
    }
    else -> return null
  }

  val ranges = mutableMapOf<String, Map<String, Double>>()
  for ((metric, rawRange) in entries) {
    if (metric !in historyMetricHotRangeKeys) continue
    val start: Double?
    val end: Double?
    when (rawRange) {
      is JSONObject -> {
        start = (rawRange.opt("start") as? Number)?.toDouble()
        end = (rawRange.opt("end") as? Number)?.toDouble()
      }
      is Map<*, *> -> {
        start = (rawRange["start"] as? Number)?.toDouble()
        end = (rawRange["end"] as? Number)?.toDouble()
      }
      else -> continue
    }
    if (start != null && end != null && start.isFinite() && end.isFinite() && start != end) {
      ranges[metric] = mapOf("start" to start, "end" to end)
    }
  }
  return ranges
}

private fun Any?.asStringKeyMap(): Map<String, Any?>? = when (this) {
  is JSONObject -> keys().asSequence().associateWith { key -> opt(key).takeUnless { it == JSONObject.NULL } }
  is Map<*, *> -> entries.associate { (key, value) ->
    (key as? String ?: return null) to value
  }
  else -> null
}

// @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift
class AppDataRepository private constructor(private val context: Context) {
  private val dao = VescapeDatabase.get(context).vescapeDao()
  private val tuneAlerts = TuneAlertPersistence(dao)
  private val boardSettings = BoardSettingsPersistence(dao)

  suspend fun getBoards(): List<Map<String, Any?>> = withContext(Dispatchers.IO) {
    val boards = boardSettings.getBoards()
    val settingsByBoard =
      if (boards.isEmpty()) emptyMap() else boardSettings.getBoardSettings(boards.map { it.id }).groupBy { it.boardId }
    boards.map { it.toMap(settingsByBoard[it.id].orEmpty()) }
  }

  suspend fun getBoard(id: String): Map<String, Any?>? = withContext(Dispatchers.IO) {
    boardSettings.getBoard(id)?.toMap(boardSettings.getBoardSettings(id))
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `upsertBoard`
   */
  suspend fun upsertBoard(board: Map<String, Any?>, initialAlerts: Map<String, Any?>?): Unit = withContext(Dispatchers.IO) {
    val boardId = board.getString("id")
    val (settings, deletedKeys) = board.toBoardSettingEntities(boardId)
    val alerts = initialAlerts?.let { initialAlertRows(boardId, it) }.orEmpty()
    boardSettings.upsertBoard(board.toBoardEntity(), settings, deletedKeys, alerts)
    notifyDataChanged(AppDataScope.BOARDS)
    notifyDataChanged(AppDataScope.ALERTS)
  }

  suspend fun applyAlertPreset(boardId: String, metric: String, level: String?, geiger: String?, match: Boolean?): Unit = withContext(Dispatchers.IO) {
    dao.applyAlertPreset(boardId, metric, level, geiger, match)
    notifyDataChanged(AppDataScope.ALERTS)
  }

  suspend fun deleteBoard(id: String): Unit = withContext(Dispatchers.IO) {
    boardSettings.deleteBoard(id, System.currentTimeMillis())
    notifyDataChanged(AppDataScope.BOARDS)
  }

  /**
   * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `load`
   */
  internal suspend fun getBoardConfigValues(boardId: String, refloatBaseVersion: String): BoardConfigValues? =
    withContext(Dispatchers.IO) {
      if (boardId.isBlank() || refloatBaseVersion.isBlank()) return@withContext null
      val row = dao.getBoardConfigValues(boardId, refloatBaseVersion) ?: return@withContext null
      val schema = row.schemaHash?.let { configPersistence().loadSchema(it) }
      BoardConfigValues.lastKnown(
        boardId = boardId,
        refloatBaseVersion = refloatBaseVersion,
        capturedAtMs = row.capturedAt,
        valuesJson = row.valuesJson,
        schemaHash = row.schemaHash,
        schema = schema,
      )
    }

  /**
   * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `loadLatest`
   */
  internal suspend fun getLatestBoardConfigValues(boardId: String): BoardConfigValues? =
    withContext(Dispatchers.IO) {
      if (boardId.isBlank()) return@withContext null
      val row = dao.getLatestBoardConfigValues(boardId) ?: return@withContext null
      val schema = row.schemaHash?.let { configPersistence().loadSchema(it) }
      BoardConfigValues.lastKnown(
        boardId = boardId,
        refloatBaseVersion = row.refloatBaseVersion,
        capturedAtMs = row.capturedAt,
        valuesJson = row.valuesJson,
        schemaHash = row.schemaHash,
        schema = schema,
      )
    }

  /**
   * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `loadSchema`
   */
  internal suspend fun getBoardConfigSchema(schemaHash: String): RefloatConfigSchema? =
    withContext(Dispatchers.IO) {
      configPersistence().loadSchema(schemaHash)
    }

  /**
   * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `saveWrite`
   */
  internal suspend fun saveBoardConfigValues(
    values: BoardConfigValues,
    source: BoardConfigRevisionSource = BoardConfigRevisionSource.APP,
    tuneProfileId: String? = null,
  ): Unit = withContext(Dispatchers.IO) {
    val boardId = values.boardId?.takeIf { it.isNotBlank() } ?: return@withContext
    val refloatBaseVersion = values.refloatBaseVersion?.takeIf { it.isNotBlank() } ?: return@withContext
    val schema = values.schema ?: values.writeBase?.schema
    configPersistence().saveBoardWrite(
      boardId = boardId,
      base = refloatBaseVersion,
      values = values.values,
      capturedAt = values.capturedAtMs,
      schema = schema,
      refloatVersion = values.refloatVersion,
      rawConfig = values.writeBase?.rawConfig,
      packageSignature = values.writeBase?.packageSignature,
      source = source,
      tuneProfileId = tuneProfileId,
    )
  }

  /**
   * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `loadRevisions`
   */
  internal suspend fun getBoardConfigRevisions(
    boardId: String,
    limit: Int = ConfigPersistence.DEFAULT_REVISIONS_LIMIT,
  ): List<Map<String, Any?>> = withContext(Dispatchers.IO) {
    configPersistence().loadRevisions(boardId, limit).map { it.toBridgeMap() }
  }

  /**
   * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `planRevert`
   */
  internal suspend fun planBoardConfigRevert(
    boardId: String,
    current: BoardConfigValues?,
    revisionId: Long,
  ): Map<String, Any?> = withContext(Dispatchers.IO) {
    configPersistence().planRevert(boardId, current, revisionId).toBridgeMap()
  }

  /**
   * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `patch`
   */
  internal suspend fun patchBoardConfigValues(
    boardId: String,
    refloatBaseVersion: String,
    patch: Map<String, Any>,
  ): Unit = withContext(Dispatchers.IO) {
    if (boardId.isBlank() || refloatBaseVersion.isBlank() || patch.isEmpty()) return@withContext
    dao.patchBoardConfigValues(boardId, refloatBaseVersion) { row ->
      val stored = BoardConfigValues.lastKnown(boardId, refloatBaseVersion, row.capturedAt, row.valuesJson, row.schemaHash)
      row.copy(valuesJson = stored.copy(values = stored.values + patch).valuesJson())
    }
  }

  private fun configPersistence() = ConfigPersistence(
    dao = dao,
    onInvalidIgnoredFields = { error ->
      RecordingStorageFailure.reportRead("board_config_ignored_fields_read", error)
    },
    onInvalidSchemaXml = { error ->
      RecordingStorageFailure.reportRead("board_config_schema_parse", error)
    },
  )

  internal suspend fun saveFreshBoardConfigValues(values: BoardConfigValues): BoardConfigChangeNotice? = withContext(Dispatchers.IO) {
    val boardId = values.boardId ?: return@withContext null
    val base = values.refloatBaseVersion ?: return@withContext null
    val saved = configPersistence().saveFreshBoard(
      boardId = boardId,
      base = base,
      values = values.values,
      capturedAt = values.capturedAtMs,
      schema = values.schema ?: values.writeBase?.schema,
      refloatVersion = values.refloatVersion,
      rawConfig = values.writeBase?.rawConfig,
      packageSignature = values.writeBase?.packageSignature,
    )
    if (saved.tuneProfilesCompleted) notifyDataChanged(AppDataScope.TUNE_PROFILES)
    saved.notice
  }

  internal suspend fun getBoardConfigChangeNotice(boardId: String): BoardConfigChangeNotice? = withContext(Dispatchers.IO) {
    configPersistence().loadNotice(boardId)
  }

  suspend fun dismissBoardConfigChangeNotice(boardId: String) = withContext(Dispatchers.IO) {
    dao.deleteBoardConfigChangeNotice(boardId)
    BoardSessionHost.emitEvent?.invoke("onBoardConfigChangeNotice", mapOf("notice" to null))
  }

  suspend fun setBoardConfigChangeFieldIgnored(boardId: String, fieldId: String, ignored: Boolean) = withContext(Dispatchers.IO) {
    configPersistence().setFieldIgnored(boardId, fieldId, ignored)
    notifyDataChanged(AppDataScope.BOARDS)
  }

  suspend fun clearIgnoredBoardConfigChangeFields(boardId: String) = withContext(Dispatchers.IO) {
    configPersistence().clearIgnoredFields(boardId)
    notifyDataChanged(AppDataScope.BOARDS)
  }

  /**
   * @parity /modules/vescape-core/ios/config/MotorConfigStore.swift `loadLatest`
   */
  internal suspend fun getLatestMotorConfigValues(boardId: String): MotorConfigValues? =
    withContext(Dispatchers.IO) {
      if (boardId.isBlank()) return@withContext null
      val row = dao.getLatestMotorConfigValues(boardId) ?: return@withContext null
      MotorConfigValues.lastKnown(
        boardId = boardId,
        signature = row.mcconfSignature,
        firmware = row.firmware,
        capturedAtMs = row.capturedAt,
        valuesJson = row.valuesJson,
      )
    }

  /**
   * @parity /modules/vescape-core/ios/config/MotorConfigStore.swift `saveFresh`
   */
  internal suspend fun saveFreshMotorConfigValues(values: MotorConfigValues): BoardConfigChangeNotice? =
    withContext(Dispatchers.IO) {
      val boardId = values.boardId?.takeIf { it.isNotBlank() } ?: return@withContext null
      configPersistence().saveFreshMotor(boardId, values.signature, values.firmware, values.values, values.capturedAtMs)
    }

  /**
   * @parity /modules/vescape-core/ios/config/BoardConfigStore.swift `clear`
   */
  internal suspend fun clearBoardConfigValues(boardId: String): Unit = withContext(Dispatchers.IO) {
    if (boardId.isBlank()) return@withContext
    dao.clearBoardConfigState(boardId)
  }

  suspend fun getAlertRules(boardId: String): List<Map<String, Any?>> = withContext(Dispatchers.IO) {
    tuneAlerts.alertRules(boardId, ::reportPresetFailure).map { it.toMap() }
  }

  @Suppress("UNCHECKED_CAST")
  private fun initialAlertRows(boardId: String, alerts: Map<String, Any?>): List<AlertRuleEntity> {
    val createdAt = System.currentTimeMillis()
    val presets = (alerts["presets"] as? Map<String, Any?>).orEmpty().mapNotNull { (metric, spec) ->
      AlertPresetPersistence.presetRow(boardId, metric, requireNotNull(spec as? String) { "Invalid preset spec" }, createdAt)
    }
    val rules = (alerts["rules"] as? List<Map<String, Any?>>).orEmpty().map { raw ->
      tuneAlerts.riderRule(raw.toAlertRuleEntity()).also { require(it.boardId == boardId) { "Alert Rule belongs to another Board" } }
    }
    return presets + rules
  }

  private fun reportPresetFailure(error: Throwable) = RecordingStorageFailure.reportRead("alert_preset_expand", error)

  suspend fun getAlertPresets(boardId: String): Map<String, String> = withContext(Dispatchers.IO) {
    AlertPresetPersistence.specs(dao, boardId)
  }

  suspend fun getEnabledAlertRules(boardId: String): List<AlertRule> =
    withContext(Dispatchers.IO) {
      tuneAlerts.alertRules(boardId, ::reportPresetFailure).filter { it.enabled }.map { it.toAlertRule() }
    }

  suspend fun upsertAlertRule(rule: Map<String, Any?>): Unit = withContext(Dispatchers.IO) {
    tuneAlerts.saveAlert(rule.toAlertRuleEntity())
  }

  suspend fun setAlertRuleEnabled(boardId: String, id: String, enabled: Boolean): Unit =
    withContext(Dispatchers.IO) {
      tuneAlerts.setAlertEnabled(boardId, id, enabled)
    }

  suspend fun deleteAlertRule(boardId: String, id: String): Unit = withContext(Dispatchers.IO) {
    tuneAlerts.deleteAlert(boardId, id)
  }

  suspend fun getSettings(): Map<String, Any?> = withContext(Dispatchers.IO) {
    getTypedSettings().toMap()
  }

  suspend fun getTypedSettings(): AppSettings = withContext(Dispatchers.IO) {
    val rows = boardSettings.getSettings()
    val map = rows.associateBy { it.key }
    val badKeys = mutableListOf<String>()

    fun <T : Any> req(key: String, default: T, coerce: (Any?) -> T?): T {
      val row = map[key] ?: return default
      return try {
        coerce(decodeSettingJson(row.valueJson)) ?: run { badKeys += key; default }
      } catch (_: Exception) { badKeys += key; default }
    }

    fun <T : Any> opt(key: String, coerce: (Any) -> T?): T? {
      val row = map[key] ?: return null
      return try {
        val raw = decodeSettingJson(row.valueJson) ?: return null
        coerce(raw) ?: run { badKeys += key; null }
      } catch (_: Exception) { badKeys += key; null }
    }

    val settings = AppSettings(
      liveHistoryLimit = req("liveHistoryLimit", 5, ::validLiveHistoryLimitMinutes),
      autoConnect = req("autoConnect", true) { it as? Boolean },
      autoRecording = req("autoRecording", true) { it as? Boolean },
      selectedBoardId = opt("selectedBoardId") { it as? String },
      lastGpsLocation = opt("lastGpsLocation", ::parseLastGpsLocation) ?: legacyLastGpsLocation(map),
      directionPointLatitude = opt(DIRECTION_POINT_LATITUDE) { (it as? Number)?.toDouble() },
      directionPointLongitude = opt(DIRECTION_POINT_LONGITUDE) { (it as? Number)?.toDouble() },
      movingSpeedThresholdKmh = req("movingSpeedThresholdKmh", 3.0) { (it as? Number)?.toDouble() },
      distanceUnit = req("distanceUnit", "km", ::validDistanceUnit),
      temperatureUnit = req("temperatureUnit", "celsius", ::validTemperatureUnit),
      timeFormat = req("timeFormat", "24h", ::validTimeFormat),
      dateFormat = req("dateFormat", "dmy", ::validDateFormat),
      themeMode = req("themeMode", "system", ::validThemeMode),
      mapStyleKey = req("mapStyleKey", "onedark", ::validMapStyleKey),
      satelliteOverlayEnabled = req("satelliteOverlayEnabled", true) { it as? Boolean },
      satelliteImageryOpacity = req("satelliteImageryOpacity", 0.2, ::validSatelliteImageryOpacity),
      satelliteMapImageryOpacity = req("satelliteMapImageryOpacity", 1.0, ::validSatelliteImageryOpacity),
      satelliteImagerySaturation = req("satelliteImagerySaturation", -0.35, ::validSatelliteImagerySaturation),
      hideTelemetryMapDetails = req("hideTelemetryMapDetails", true) { it as? Boolean },
      showHistoryMapMarkers = req("showHistoryMapMarkers", false) { it as? Boolean },
      showPlacesOnMap = req("showPlacesOnMap", true) { it as? Boolean },
      navigationRerouteDistanceMeters = req("navigationRerouteDistanceMeters", DEFAULT_REROUTE_DISTANCE_METERS, ::validRerouteDistanceMeters),
      mapOrientationMode = req("mapOrientationMode", "northUp", ::validMapOrientationMode),
      historyMetricGradientsEnabled = req("historyMetricGradientsEnabled", true) { it as? Boolean },
      historyMetricHotRanges = req("historyMetricHotRanges", DEFAULT_HISTORY_METRIC_HOT_RANGES, ::validHistoryMetricHotRanges),
      socEstimateWindowSeconds = req("socEstimateWindowSeconds", 20, ::validSocEstimateWindowSeconds),
      boardMoveStrengthPercent = req("boardMoveStrengthPercent", 60, ::validBoardMoveStrengthPercent),
      connectionSoundsEnabled = req("connectionSoundsEnabled", true) { it as? Boolean },
      soundPack = req("soundPack", EFFECTS_PACK_FALLBACK) {
        (it as? String)?.also { pack -> MySounds.adoptLegacyPack(context, pack) }
          ?.let { pack -> if (pack in RETIRED_EFFECTS_PACK_IDS) EFFECTS_PACK_FALLBACK else RENAMED_EFFECTS_PACK_IDS[pack] ?: pack }
          ?.takeIf { pack -> pack in EFFECTS_PACK_IDS }
      },
      audioSource = req("audioSource", "alarm") { (it as? String)?.takeIf { source -> source == "alarm" || source == "media" } },
      voice = req("voice", VOICE_MATCHING, ::validVoice),
      voiceLevel = req("voiceLevel", VOICE_LEVEL_DEFAULT) { (it as? String)?.takeIf { level -> level in VOICE_LEVELS } },
      speedScaledVolumeEnabled = req("speedScaledVolumeEnabled", true) { it as? Boolean },
      speedScaledVolumeMinPercent = req("speedScaledVolumeMinPercent", 40, ::validSpeedScaledVolumeMinPercent),
      speedScaledVolumeMinSpeedKmh = req("speedScaledVolumeMinSpeedKmh", 10, ::validSpeedScaledVolumeSpeedKmh),
      speedScaledVolumeMaxSpeedKmh = req("speedScaledVolumeMaxSpeedKmh", 35, ::validSpeedScaledVolumeSpeedKmh),
      weatherRainAlertLevel = req("weatherRainAlertLevel", WEATHER_ALERT_LEVEL_DEFAULT, ::validWeatherAlertLevel),
      weatherWindAlertLevel = req("weatherWindAlertLevel", WEATHER_ALERT_LEVEL_DEFAULT, ::validWeatherAlertLevel),
      telemetryPollRateHz = req("telemetryPollRateHz", 20, ::validTelemetryPollRateHz),
      wearPushRateHz = req("wearPushRateHz", 4, ::validWearPushRateHz),
      wearAutoLaunchOnConnect = req("wearAutoLaunchOnConnect", true) { it as? Boolean },
      wearNavArrowEnabled = req("wearNavArrowEnabled", false) { it as? Boolean },
      wearTelemetryTrailEnabled = req("wearTelemetryTrailEnabled", true) { it as? Boolean },
      wearTelemetryGroupEnabled = req("wearTelemetryGroupEnabled", true) { it as? Boolean },
      wearTelemetryRouteEnabled = req("wearTelemetryRouteEnabled", true) { it as? Boolean },
      wearStreetMapEnabled = req("wearStreetMapEnabled", true) { it as? Boolean },
      wearMapGaugesPercent = req("wearMapGaugesPercent", WatchMapGauges.DEFAULT_PERCENT, WatchMapGauges::percent),
      wearTiltRatePercent = req("wearTiltRatePercent", 20, ::validWearTiltRatePercent),
      companionPresenceEnabled = req("companionPresenceEnabled", false) { it as? Boolean },
      boardWarningsEnabled = req("boardWarningsEnabled", true) { it as? Boolean },
      vescFaultCollectionEnabled = req("vescFaultCollectionEnabled", true) { it as? Boolean },
      companionPresenceCooldownMinutes = req("companionPresenceCooldownMinutes", 60, ::validCompanionCooldownMinutes),
      autoCloseEnabled = req("autoCloseEnabled", false) { it as? Boolean },
      autoCloseDelayMinutes = req("autoCloseDelayMinutes", 15, ::validAutoCloseDelayMinutes),
      syncRidesBannerDismissed = req("syncRidesBannerDismissed", false) { it as? Boolean },
      rideSplitGapMinutes = req(
        "rideSplitGapMinutes",
        DEFAULT_RIDE_SPLIT_GAP_MINUTES,
        ::validRideSplitGapMinutes,
      ),
      legalPolicy = opt("legalPolicy", ::normalizeLegalPolicy),
      dismissedCommunityMessageIds =
        req("dismissedCommunityMessageIds", emptyList(), ::validDismissedCommunityMessageIds),
      pinnedBoardControls =
        req("pinnedBoardControls", emptyList(), ::validPinnedBoardControls),
    )

    if (badKeys.isNotEmpty()) {
      for (key in badKeys) {
        if (key == "soundPack") {
          dao.upsertAppSetting(AppSettingEntity(key, encodeSettingJson(EFFECTS_PACK_FALLBACK), System.currentTimeMillis()))
        } else dao.deleteAppSetting(key)
      }
      DiagnosticReporter.get(context).capture(
        "app_setting_corrupt",
        mapOf("keys" to badKeys.joinToString(",")),
      )
    }

    if (settings.companionPresenceEnabled && !settings.autoConnect) {
      dao.upsertAppSetting(
        AppSettingEntity(
          key = "autoConnect",
          valueJson = encodeSettingJson(true),
          updatedAt = System.currentTimeMillis(),
        ),
      )
      return@withContext settings.copy(autoConnect = true)
    }

    settings
  }

  suspend fun updateSetting(key: String, value: Any?): Unit = withContext(Dispatchers.IO) {
    val coerced: Any? = when (key) {
      "liveHistoryLimit" -> validLiveHistoryLimitMinutes(value) ?: return@withContext
      "autoConnect" -> value as? Boolean ?: return@withContext
      "autoRecording" -> value as? Boolean ?: return@withContext
      "selectedBoardId" -> value as? String
      "lastGpsLocation", "lastGpsLatitude", "lastGpsLongitude" -> return@withContext
      "movingSpeedThresholdKmh", "avgSpeedCutoffKmh", "movingAvgSpeedThresholdKmh" ->
        ((value as? Number)?.toDouble() ?: return@withContext).coerceAtLeast(0.0)
      "distanceUnit" -> requireNotNull(validDistanceUnit(value)) { "Invalid distanceUnit" }
      "temperatureUnit" -> validTemperatureUnit(value) ?: return@withContext
      "timeFormat" -> if (value == null || value == JSONObject.NULL) "24h"
        else requireNotNull(validTimeFormat(value)) { "Invalid timeFormat" }
      "dateFormat" -> if (value == null || value == JSONObject.NULL) "dmy"
        else requireNotNull(validDateFormat(value)) { "Invalid dateFormat" }
      "themeMode" -> validThemeMode(value) ?: return@withContext
      "mapStyleKey" ->
        validMapStyleKey(value) ?: return@withContext
      "satelliteOverlayEnabled" -> value as? Boolean ?: return@withContext
      "satelliteImageryOpacity" ->
        validSatelliteImageryOpacity(value) ?: return@withContext
      "satelliteMapImageryOpacity" ->
        validSatelliteImageryOpacity(value) ?: return@withContext
      "satelliteImagerySaturation" ->
        validSatelliteImagerySaturation(value) ?: return@withContext
      "hideTelemetryMapDetails" -> value as? Boolean ?: return@withContext
      "showHistoryMapMarkers" -> value as? Boolean ?: return@withContext
      "showPlacesOnMap" -> value as? Boolean ?: return@withContext
      "navigationRerouteDistanceMeters" -> requireNotNull(validRerouteDistanceMeters(value)) { "Invalid navigationRerouteDistanceMeters" }
      "mapOrientationMode" ->
        validMapOrientationMode(value) ?: return@withContext
      "historyMetricGradientsEnabled" -> value as? Boolean ?: return@withContext
      "historyMetricHotRanges" ->
        validHistoryMetricHotRanges(value) ?: return@withContext
      "socEstimateWindowSeconds" ->
        validSocEstimateWindowSeconds(value) ?: return@withContext
      "boardMoveStrengthPercent" ->
        validBoardMoveStrengthPercent(value) ?: return@withContext
      "connectionSoundsEnabled" -> value as? Boolean ?: return@withContext
      "soundPack" -> (value as? String)?.takeIf { it in EFFECTS_PACK_IDS } ?: return@withContext
      "audioSource" -> (value as? String)?.takeIf { it == "alarm" || it == "media" } ?: return@withContext
      "voice" -> validVoice(value) ?: return@withContext
      "voiceLevel" -> (value as? String)?.takeIf { it in VOICE_LEVELS } ?: return@withContext
      "speedScaledVolumeEnabled" -> value as? Boolean ?: return@withContext
      "speedScaledVolumeMinPercent" -> validSpeedScaledVolumeMinPercent(value) ?: return@withContext
      "speedScaledVolumeMinSpeedKmh" -> validSpeedScaledVolumeSpeedKmh(value) ?: return@withContext
      "speedScaledVolumeMaxSpeedKmh" -> validSpeedScaledVolumeSpeedKmh(value) ?: return@withContext
      "weatherRainAlertLevel", "weatherWindAlertLevel" -> validWeatherAlertLevel(value) ?: return@withContext
      "telemetryPollRateHz" ->
        validTelemetryPollRateHz(value) ?: return@withContext
      "wearPushRateHz" ->
        validWearPushRateHz(value) ?: return@withContext
      "wearAutoLaunchOnConnect" -> value as? Boolean ?: return@withContext
      "wearNavArrowEnabled" -> value as? Boolean ?: return@withContext
      "wearTelemetryTrailEnabled" -> value as? Boolean ?: return@withContext
      "wearTelemetryGroupEnabled" -> value as? Boolean ?: return@withContext
      "wearTelemetryRouteEnabled" -> value as? Boolean ?: return@withContext
      "wearStreetMapEnabled" -> value as? Boolean ?: return@withContext
      "wearMapGaugesPercent" -> WatchMapGauges.percent(value) ?: return@withContext
      "wearTiltRatePercent" ->
        validWearTiltRatePercent(value) ?: return@withContext
      "companionPresenceEnabled" -> value as? Boolean ?: return@withContext
      "boardWarningsEnabled" -> value as? Boolean ?: return@withContext
      "vescFaultCollectionEnabled" -> value as? Boolean ?: return@withContext
      "companionPresenceCooldownMinutes" ->
        validCompanionCooldownMinutes(value) ?: return@withContext
      "autoCloseEnabled" -> value as? Boolean ?: return@withContext
      "syncRidesBannerDismissed" -> value as? Boolean ?: return@withContext
      "autoCloseDelayMinutes" ->
        validAutoCloseDelayMinutes(value) ?: return@withContext
      "rideSplitGapMinutes" ->
        validRideSplitGapMinutes(value) ?: return@withContext
      "legalPolicy" -> return@withContext
      "dismissedCommunityMessageIds" ->
        if (value == null || value == JSONObject.NULL) emptyList()
        else validDismissedCommunityMessageIds(value) ?: return@withContext
      "pinnedBoardControls" ->
        if (value == null || value == JSONObject.NULL) emptyList()
        else validPinnedBoardControls(value) ?: return@withContext
      else -> return@withContext
    }
    val normalizedKey = when (key) {
      "avgSpeedCutoffKmh", "movingAvgSpeedThresholdKmh" -> "movingSpeedThresholdKmh"
      else -> key
    }
    if (normalizedKey == "autoConnect" && coerced == false && getTypedSettings().companionPresenceEnabled) {
      return@withContext
    }
    val default: Any? = AppSettings().let { d ->
      when (normalizedKey) {
        "liveHistoryLimit" -> d.liveHistoryLimit
        "autoConnect" -> d.autoConnect
        "autoRecording" -> d.autoRecording
        "selectedBoardId" -> d.selectedBoardId
        "movingSpeedThresholdKmh" -> d.movingSpeedThresholdKmh
        "distanceUnit" -> d.distanceUnit
        "temperatureUnit" -> d.temperatureUnit
        "timeFormat" -> d.timeFormat
        "dateFormat" -> d.dateFormat
        "themeMode" -> d.themeMode
        "mapStyleKey" -> d.mapStyleKey
        "satelliteOverlayEnabled" -> d.satelliteOverlayEnabled
        "satelliteImageryOpacity" -> d.satelliteImageryOpacity
        "satelliteMapImageryOpacity" -> d.satelliteMapImageryOpacity
        "satelliteImagerySaturation" -> d.satelliteImagerySaturation
        "hideTelemetryMapDetails" -> d.hideTelemetryMapDetails
        "showHistoryMapMarkers" -> d.showHistoryMapMarkers
        "showPlacesOnMap" -> d.showPlacesOnMap
        "navigationRerouteDistanceMeters" -> d.navigationRerouteDistanceMeters
        "mapOrientationMode" -> d.mapOrientationMode
        "historyMetricGradientsEnabled" -> d.historyMetricGradientsEnabled
        "historyMetricHotRanges" -> d.historyMetricHotRanges
        "socEstimateWindowSeconds" -> d.socEstimateWindowSeconds
        "boardMoveStrengthPercent" -> d.boardMoveStrengthPercent
        "connectionSoundsEnabled" -> d.connectionSoundsEnabled
        "soundPack" -> d.soundPack
        "audioSource" -> d.audioSource
        "voice" -> d.voice
        "voiceLevel" -> d.voiceLevel
        "speedScaledVolumeEnabled" -> d.speedScaledVolumeEnabled
        "speedScaledVolumeMinPercent" -> d.speedScaledVolumeMinPercent
        "speedScaledVolumeMinSpeedKmh" -> d.speedScaledVolumeMinSpeedKmh
        "speedScaledVolumeMaxSpeedKmh" -> d.speedScaledVolumeMaxSpeedKmh
        "weatherRainAlertLevel" -> d.weatherRainAlertLevel
        "weatherWindAlertLevel" -> d.weatherWindAlertLevel
        "telemetryPollRateHz" -> d.telemetryPollRateHz
        "wearPushRateHz" -> d.wearPushRateHz
        "wearAutoLaunchOnConnect" -> d.wearAutoLaunchOnConnect
        "wearNavArrowEnabled" -> d.wearNavArrowEnabled
        "wearTelemetryTrailEnabled" -> d.wearTelemetryTrailEnabled
        "wearTelemetryGroupEnabled" -> d.wearTelemetryGroupEnabled
        "wearTelemetryRouteEnabled" -> d.wearTelemetryRouteEnabled
        "wearStreetMapEnabled" -> d.wearStreetMapEnabled
        "wearMapGaugesPercent" -> d.wearMapGaugesPercent
        "wearTiltRatePercent" -> d.wearTiltRatePercent
        "companionPresenceEnabled" -> d.companionPresenceEnabled
        "boardWarningsEnabled" -> d.boardWarningsEnabled
        "vescFaultCollectionEnabled" -> d.vescFaultCollectionEnabled
        "companionPresenceCooldownMinutes" -> d.companionPresenceCooldownMinutes
        "autoCloseEnabled" -> d.autoCloseEnabled
        "autoCloseDelayMinutes" -> d.autoCloseDelayMinutes
        "syncRidesBannerDismissed" -> d.syncRidesBannerDismissed
        "rideSplitGapMinutes" -> d.rideSplitGapMinutes
        "legalPolicy" -> d.legalPolicy
        "dismissedCommunityMessageIds" -> d.dismissedCommunityMessageIds
        "pinnedBoardControls" -> d.pinnedBoardControls
        else -> null
      }
    }
    if (normalizedKey == "distanceUnit") {
      dao.updateDistanceUnit(coerced as String)
      notifyDataChanged(AppDataScope.ALERTS)
    } else if (coerced == default) {
      dao.deleteAppSetting(normalizedKey)
    } else {
      dao.upsertAppSetting(
        AppSettingEntity(
          key = normalizedKey,
          valueJson = encodeSettingJson(coerced),
          updatedAt = System.currentTimeMillis(),
        ),
      )
    }
    notifyDataChanged(AppDataScope.SETTINGS)
  }

  // @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `updateLastGpsLocation`
  suspend fun updateLastGpsLocation(latitude: Double, longitude: Double, timestamp: Long): Unit = withContext(Dispatchers.IO) {
    val now = System.currentTimeMillis()
    val payload = LastGpsLocation(latitude, longitude, timestamp).toMap()
    dao.upsertAppSetting(AppSettingEntity("lastGpsLocation", encodeSettingJson(payload), now))
    dao.deleteAppSetting("lastGpsLatitude")
    dao.deleteAppSetting("lastGpsLongitude")
    notifyDataChanged(AppDataScope.SETTINGS, triggerSync = false)
  }

  // @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `normalizeLastGpsLocation`
  private fun parseLastGpsLocation(value: Any?): LastGpsLocation? {
    val map = value as? Map<*, *> ?: return null
    val latitude = (map["latitude"] as? Number)?.toDouble()?.takeIf { it.isFinite() } ?: return null
    val longitude = (map["longitude"] as? Number)?.toDouble()?.takeIf { it.isFinite() } ?: return null
    val timestamp = (map["timestamp"] as? Number)?.toLong()?.takeIf { it > 0L } ?: return null
    return LastGpsLocation(latitude, longitude, timestamp)
  }

  // @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `legacyLastGpsLocation`
  private fun legacyLastGpsLocation(rows: Map<String, AppSettingEntity>): LastGpsLocation? {
    val latRow = rows["lastGpsLatitude"] ?: return null
    val lonRow = rows["lastGpsLongitude"] ?: return null
    // intentional-suppression: malformed legacy coordinate JSON falls back to null
    val latitude = (runCatching { decodeSettingJson(latRow.valueJson) }.getOrNull() as? Number)?.toDouble()
      ?.takeIf { it.isFinite() } ?: return null
    // intentional-suppression: malformed legacy coordinate JSON falls back to null
    val longitude = (runCatching { decodeSettingJson(lonRow.valueJson) }.getOrNull() as? Number)?.toDouble()
      ?.takeIf { it.isFinite() } ?: return null
    val timestamp = maxOf(latRow.updatedAt, lonRow.updatedAt).takeIf { it > 0L } ?: return null
    return LastGpsLocation(latitude, longitude, timestamp)
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `updateLegalPolicy`
   */
  suspend fun updateLegalPolicy(jurisdictionCode: String?): Unit = withContext(Dispatchers.IO) {
    val normalized = jurisdictionCode?.trim()?.uppercase()?.takeIf { it.length == 2 }
    if (normalized == null) {
      dao.deleteAppSetting("legalPolicy")
    } else {
      dao.upsertAppSetting(
        AppSettingEntity(
          key = "legalPolicy",
          valueJson = encodeSettingJson(mapOf("jurisdictionCode" to normalized)),
          updatedAt = System.currentTimeMillis(),
        ),
      )
    }
    notifyDataChanged(AppDataScope.SETTINGS)
  }

  suspend fun setSelectedBoardId(id: String?): Unit = updateSetting("selectedBoardId", id)

  suspend fun updateLastBattery(
    boardId: String,
    percent: Double,
    voltage: Double?,
    atMs: Long,
  ): Unit = withContext(Dispatchers.IO) {
    val value = mapOf("percent" to percent, "voltage" to voltage, "at" to atMs)
    dao.upsertBoardSetting(BoardSettingEntity(boardId, "lastBattery", encodeSettingJson(value), atMs))
    notifyDataChanged(AppDataScope.BOARDS, triggerSync = false)
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `updateLastOdometer`
   */
  suspend fun updateLastOdometer(boardId: String, meters: Double, atMs: Long): Unit = withContext(Dispatchers.IO) {
    val value = mapOf("meters" to meters, "at" to atMs)
    dao.upsertBoardSetting(BoardSettingEntity(boardId, "lastOdometer", encodeSettingJson(value), atMs))
    notifyDataChanged(AppDataScope.BOARDS, triggerSync = false)
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `updateLegalMode`
   */
  suspend fun updateLegalMode(boardId: String, enabled: Boolean): Unit = withContext(Dispatchers.IO) {
    dao.upsertBoardSetting(
      BoardSettingEntity(
        boardId = boardId,
        key = "legalMode",
        valueJson = encodeSettingJson(mapOf("enabled" to enabled)),
        updatedAt = System.currentTimeMillis(),
      ),
    )
    notifyDataChanged(AppDataScope.BOARDS)
  }

  // @parity /modules/vescape-core/ios/telemetry/TuneProfileStore.swift `getTuneProfiles`
  suspend fun getTuneProfiles(boardId: String, refloatBaseVersion: String?): List<Map<String, Any?>> = withContext(Dispatchers.IO) {
    val compatibility = validRefloatBaseVersion(refloatBaseVersion) ?: return@withContext emptyList()
    tuneAlerts.profiles(boardId, compatibility).map { it.toMap() }
  }

  // @parity /modules/vescape-core/ios/telemetry/TuneProfileStore.swift `ensureDefaultTuneProfile`
  suspend fun ensureDefaultTuneProfile(boardId: String, refloatBaseVersion: String): Map<String, Any?>? = withContext(Dispatchers.IO) {
    configPersistence().ensureDefaultTuneProfile(boardId, refloatBaseVersion)?.toMap()
  }

  suspend fun getTuneProfile(id: String): Map<String, Any?>? = withContext(Dispatchers.IO) {
    tuneAlerts.profile(id)?.toMap()
  }

  suspend fun createProfile(
    boardId: String,
    name: String,
    icon: String,
    color: String,
    fields: Map<String, Any?>,
    refloatBaseVersion: String,
  ): Map<String, Any?> =
    withContext(Dispatchers.IO) {
      val compatibility = validRefloatBaseVersion(refloatBaseVersion)
        ?: throw IllegalArgumentException("Missing Refloat Tune Compatibility")
      val now = System.currentTimeMillis()
      val fieldsJson = fields.toJsonObject().toString()
      val profile = TuneProfileEntity(
        id = UUID.randomUUID().toString(),
        boardId = boardId,
        refloatBaseVersion = compatibility,
        name = name,
        icon = icon,
        color = color,
        fieldsJson = fieldsJson,
        createdAt = now,
        updatedAt = now,
      )
      tuneAlerts.createProfile(profile).toMap()
    }

  suspend fun renameProfile(
    profileId: String,
    name: String,
    icon: String,
    color: String,
  ): Map<String, Any?> =
    withContext(Dispatchers.IO) {
      dao.updateProfileMetadata(profileId, name, icon, color, System.currentTimeMillis())
      dao.getTuneProfile(profileId)?.toMap()
        ?: throw IllegalArgumentException("Tune Profile not found: $profileId")
    }

  suspend fun deleteProfile(profileId: String): Unit = withContext(Dispatchers.IO) {
    dao.deleteTuneProfileSafe(profileId)
  }

  suspend fun copyProfileToBoard(profileId: String, targetBoardId: String, newName: String): Map<String, Any?> =
    withContext(Dispatchers.IO) {
      val source = dao.getTuneProfile(profileId)
        ?: throw IllegalArgumentException("Source profile not found: $profileId")
      val now = System.currentTimeMillis()
      val copy = TuneProfileEntity(
        id = UUID.randomUUID().toString(),
        boardId = targetBoardId,
        refloatBaseVersion = source.refloatBaseVersion,
        name = newName,
        icon = source.icon,
        color = source.color,
        fieldsJson = source.fieldsJson,
        createdAt = now,
        updatedAt = now,
      )
      tuneAlerts.createProfile(copy).toMap()
    }

  suspend fun saveProfile(profileId: String, fields: Map<String, Any?>): Map<String, Any?> =
    withContext(Dispatchers.IO) {
      tuneAlerts.saveProfile(
        profileId = profileId,
        fieldsJson = fields.toJsonObject().toString(),
        updatedAt = System.currentTimeMillis(),
      ).toMap()
    }

  suspend fun getPlaces(): List<Map<String, Any?>> = withContext(Dispatchers.IO) {
    dao.getPlaces().map { it.toMap() }
  }

  suspend fun getEnabledPrivacyZoneEntities(): List<PlaceEntity> = withContext(Dispatchers.IO) {
    dao.getEnabledPrivacyPlaces()
  }

  suspend fun upsertPlace(place: Map<String, Any?>): Unit = withContext(Dispatchers.IO) {
    dao.upsertPlace(place.toPlaceEntity())
    notifyDataChanged(AppDataScope.PLACES)
  }

  suspend fun deletePlace(id: String): Unit = withContext(Dispatchers.IO) {
    dao.deletePlace(id)
    notifyDataChanged(AppDataScope.PLACES)
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `getDirectionPoint`
   */
  suspend fun getDirectionPoint(): Pair<Double, Double>? = withContext(Dispatchers.IO) {
    val settings = getTypedSettings()
    val latitude = settings.directionPointLatitude
    val longitude = settings.directionPointLongitude
    if (latitude == null || longitude == null) null else latitude to longitude
  }

  suspend fun setDirectionPoint(latitude: Double?, longitude: Double?): Unit =
    withContext(Dispatchers.IO) {
      val now = System.currentTimeMillis()
      dao.replaceAppSettings(
        listOf(
          latitude?.let { AppSettingEntity(DIRECTION_POINT_LATITUDE, encodeSettingJson(it), now) },
          longitude?.let { AppSettingEntity(DIRECTION_POINT_LONGITUDE, encodeSettingJson(it), now) },
        ),
        listOf(DIRECTION_POINT_LATITUDE, DIRECTION_POINT_LONGITUDE),
      )
      notifyDataChanged(AppDataScope.SETTINGS)
    }

  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `navigationPath`
   */
  suspend fun getNavigationPath(): String? = withContext(Dispatchers.IO) {
    dao.getAppSetting(NAVIGATION_PATH)?.valueJson?.let { decodeSettingJson(it) as? String }
  }

  suspend fun setNavigationPath(json: String?): Unit = withContext(Dispatchers.IO) {
    if (json == null) {
      dao.deleteAppSetting(NAVIGATION_PATH)
    } else {
      dao.upsertAppSetting(
        AppSettingEntity(NAVIGATION_PATH, encodeSettingJson(json), System.currentTimeMillis()),
      )
    }
  }

  /**
   * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `navigationProfile`
   */
  suspend fun getNavigationProfile(): String? = withContext(Dispatchers.IO) {
    dao.getAppSetting(NAVIGATION_PROFILE)?.valueJson?.let { decodeSettingJson(it) as? String }
  }

  suspend fun setNavigationProfile(profile: String): Unit = withContext(Dispatchers.IO) {
    dao.upsertAppSetting(
      AppSettingEntity(NAVIGATION_PROFILE, encodeSettingJson(profile), System.currentTimeMillis()),
    )
  }

  suspend fun getAutoConnectBoard(): Map<String, Any?>? = withContext(Dispatchers.IO) {
    val settings = getTypedSettings()
    settings.selectedBoardId
      ?.let { dao.getBoard(it) }
      ?.takeIf { it.deletedAt == null }
      ?.let { it.toMap(dao.getBoardSettings(it.id)) }
      ?: dao.getBoards().firstOrNull()?.let { it.toMap(dao.getBoardSettings(it.id)) }
  }

  companion object {
    @Volatile
    private var instance: AppDataRepository? = null

    internal fun notifyDataChanged(scope: AppDataScope, triggerSync: Boolean = true) {
      BoardSessionHost.emitEvent?.invoke("onAppDataChanged", mapOf("scope" to scope.wire))
      if (triggerSync) {
        instance?.let { SyncCoordinator.get(it.context).notifyDataChanged() }
      }
    }

    fun get(context: Context): AppDataRepository {
      return instance ?: synchronized(this) {
        instance ?: AppDataRepository(context.applicationContext).also { instance = it }
      }
    }

    fun resetForDatabaseSwap() {
      synchronized(this) {
        instance = null
      }
    }
  }
}

private const val BOARD_LINK_VERSION = 4
private val boardLinkStringIdentityKeys = listOf(
  "vescFirmwareVersion",
  "refloatVersion",
  "refloatBaseVersion",
)

// @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `composeBoard` / `upsertBoard`
fun BoardEntity.toMap(settings: List<BoardSettingEntity>): Map<String, Any?> {
  val values = settings.mapNotNull { it.decodeBoardSetting() }.toMap()
  val transport = values["transport"]
  val link = if (bleId != null && transport != null) {
    buildMap<String, Any?> {
      put("bleId", bleId)
      put("transport", transport)
      (values["linkVersion"] as? Int)?.takeIf { it == BOARD_LINK_VERSION }?.let { put("linkVersion", it) }
      (values["hasBms"] as? Boolean)?.let { put("hasBms", it) }
      boardLinkStringIdentityKeys.forEach { key ->
        (values[key] as? String)?.let { put(key, it) }
      }
    }
  } else {
    null
  }
  return mapOf(
    "id" to id,
    "name" to name,
    "description" to values["description"],
    "personalization" to values["personalization"],
    "createdAt" to createdAt,
    "batteryConfig" to values["batteryConfig"],
    "lastBattery" to values["lastBattery"],
    "lastOdometer" to values["lastOdometer"],
    "dismissedWarnings" to values["dismissedWarnings"],
    "ignoredConfigChangeFields" to values[BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY],
    "topSpeedKmh" to (values["topSpeedKmh"] ?: DEFAULT_TOP_SPEED_KMH),
    "alertPresetsOnboarded" to (values["alertPresetsOnboarded"] ?: false),
    "legalMode" to (values["legalMode"] ?: mapOf("enabled" to false)),
    "link" to link,
    "deletedAt" to deletedAt,
  )
}

fun AppSettings.toMap(): Map<String, Any?> = mapOf(
  "liveHistoryLimit" to liveHistoryLimit,
  "autoConnect" to autoConnect,
  "autoRecording" to autoRecording,
  "selectedBoardId" to selectedBoardId,
  "lastGpsLocation" to lastGpsLocation?.toMap(),
  DIRECTION_POINT_LATITUDE to directionPointLatitude,
  DIRECTION_POINT_LONGITUDE to directionPointLongitude,
  "movingSpeedThresholdKmh" to movingSpeedThresholdKmh,
  "distanceUnit" to distanceUnit,
  "temperatureUnit" to temperatureUnit,
  "timeFormat" to timeFormat,
  "dateFormat" to dateFormat,
  "themeMode" to themeMode,
  "mapStyleKey" to mapStyleKey,
  "satelliteOverlayEnabled" to satelliteOverlayEnabled,
  "satelliteImageryOpacity" to satelliteImageryOpacity,
  "satelliteMapImageryOpacity" to satelliteMapImageryOpacity,
  "satelliteImagerySaturation" to satelliteImagerySaturation,
  "hideTelemetryMapDetails" to hideTelemetryMapDetails,
  "showHistoryMapMarkers" to showHistoryMapMarkers,
  "showPlacesOnMap" to showPlacesOnMap,
  "navigationRerouteDistanceMeters" to navigationRerouteDistanceMeters,
  "mapOrientationMode" to mapOrientationMode,
  "historyMetricGradientsEnabled" to historyMetricGradientsEnabled,
  "historyMetricHotRanges" to historyMetricHotRanges,
  "socEstimateWindowSeconds" to socEstimateWindowSeconds,
  "boardMoveStrengthPercent" to boardMoveStrengthPercent,
  "connectionSoundsEnabled" to connectionSoundsEnabled,
  "soundPack" to soundPack,
  "audioSource" to audioSource,
  "voice" to voice,
  "voiceLevel" to voiceLevel,
  "speedScaledVolumeEnabled" to speedScaledVolumeEnabled,
  "speedScaledVolumeMinPercent" to speedScaledVolumeMinPercent,
  "speedScaledVolumeMinSpeedKmh" to speedScaledVolumeMinSpeedKmh,
  "speedScaledVolumeMaxSpeedKmh" to speedScaledVolumeMaxSpeedKmh,
  "weatherRainAlertLevel" to weatherRainAlertLevel,
  "weatherWindAlertLevel" to weatherWindAlertLevel,
  "telemetryPollRateHz" to telemetryPollRateHz,
  "wearPushRateHz" to wearPushRateHz,
  "wearAutoLaunchOnConnect" to wearAutoLaunchOnConnect,
  "wearNavArrowEnabled" to wearNavArrowEnabled,
  "wearTelemetryTrailEnabled" to wearTelemetryTrailEnabled,
  "wearTelemetryGroupEnabled" to wearTelemetryGroupEnabled,
  "wearTelemetryRouteEnabled" to wearTelemetryRouteEnabled,
  "wearStreetMapEnabled" to wearStreetMapEnabled,
  "wearMapGaugesPercent" to wearMapGaugesPercent,
  "wearTiltRatePercent" to wearTiltRatePercent,
  "companionPresenceEnabled" to companionPresenceEnabled,
  "boardWarningsEnabled" to boardWarningsEnabled,
  "vescFaultCollectionEnabled" to vescFaultCollectionEnabled,
  "companionPresenceCooldownMinutes" to companionPresenceCooldownMinutes,
  "autoCloseEnabled" to autoCloseEnabled,
  "autoCloseDelayMinutes" to autoCloseDelayMinutes,
  "syncRidesBannerDismissed" to syncRidesBannerDismissed,
  "rideSplitGapMinutes" to rideSplitGapMinutes,
  "legalPolicy" to legalPolicy,
  "dismissedCommunityMessageIds" to dismissedCommunityMessageIds,
  "pinnedBoardControls" to pinnedBoardControls,
)

private fun validWeatherAlertLevel(value: Any?): String? =
  (value as? String)?.takeIf { it in WEATHER_ALERT_LEVEL_SETTINGS }

private fun normalizeLegalPolicy(raw: Any): Map<String, String>? {
  val code = (raw.asStringKeyMap()?.get("jurisdictionCode") as? String)
    ?.trim()
    ?.uppercase()
    ?.takeIf { it.length == 2 }
    ?: return null
  return mapOf("jurisdictionCode" to code)
}

internal fun encodeSettingJson(value: Any?): String {
  val arr = JSONArray()
  arr.put(jsonCompatibleValue(value))
  val s = arr.toString()
  return s.substring(1, s.length - 1)
}

fun AlertRuleEntity.toMap(): Map<String, Any?> = mapOf(
  "boardId" to boardId,
  "id" to id,
  "controlId" to controlId,
  "threshold" to threshold,
  "thresholdMax" to thresholdMax,
  "thresholdRule" to if (thresholdKind == "config-relative") mapOf(
    "kind" to thresholdKind, "fieldId" to configFieldId,
    "thresholdOffset" to thresholdOffset, "thresholdMaxOffset" to thresholdMaxOffset,
  ) else mapOf("kind" to "fixed"),
  "enabled" to enabled,
  "spec" to spec,
  "createdAt" to createdAt,
  "repeatEverySeconds" to repeatEverySeconds,
)

fun TuneProfileEntity.toMap(): Map<String, Any?> = mapOf(
  "id" to id,
  "boardId" to boardId,
  "refloatBaseVersion" to refloatBaseVersion,
  "name" to name,
  "icon" to icon,
  "color" to color,
  "fields" to fieldsJson.toJsonMap(),
  "createdAt" to createdAt,
  "updatedAt" to updatedAt,
)

internal fun validRefloatBaseVersion(value: String?): String? =
  tuneCompatibilityVersion(value)

private fun Map<String, Any?>.toJsonObject(): JSONObject {
  val json = JSONObject()
  forEach { (key, value) ->
    json.put(key, jsonCompatibleValue(value))
  }
  return json
}

private fun jsonCompatibleValue(value: Any?): Any = when (value) {
  null -> JSONObject.NULL
  is Map<*, *> -> {
    val json = JSONObject()
    value.forEach { (key, item) ->
      if (key is String) json.put(key, jsonCompatibleValue(item))
    }
    json
  }
  is Iterable<*> -> JSONArray().also { arr ->
    value.forEach { arr.put(jsonCompatibleValue(it)) }
  }
  is Array<*> -> JSONArray().also { arr ->
    value.forEach { arr.put(jsonCompatibleValue(it)) }
  }
  else -> value
}

private fun String.toJsonMap(): Map<String, Any?> {
  val json = JSONObject(this)
  val result = mutableMapOf<String, Any?>()
  val keys = json.keys()
  while (keys.hasNext()) {
    val key = keys.next()
    result[key] = jsonValue(json.get(key))
  }
  return result
}

fun PlaceEntity.toMap(): Map<String, Any?> = mapOf(
  "id" to id,
  "preset" to preset,
  "name" to name,
  "icon" to icon,
  "centerLatitude" to centerLatitudeE7 / 10_000_000.0,
  "centerLongitude" to centerLongitudeE7 / 10_000_000.0,
  "privacyZoneEnabled" to privacyZoneEnabled,
  "privacyRadiusMeters" to privacyRadiusMeters,
  "createdAt" to createdAt,
  "updatedAt" to updatedAt,
)

/**
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `directionPointLatitudeKey`
 * @parity /modules/vescape-core/src/index.ts `AppSettings`
 */
internal const val DIRECTION_POINT_LATITUDE = "directionPointLatitude"
internal const val DIRECTION_POINT_LONGITUDE = "directionPointLongitude"

/**
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `navigationPathKey`
 */
internal const val NAVIGATION_PATH = "navigationPath"

/**
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `navigationProfileKey`
 */
internal const val NAVIGATION_PROFILE = "navigationProfile"

internal fun defaultPlaceIcon(preset: String): String = when (preset) {
  "home" -> "home"
  "work" -> "work"
  else -> "pin"
}

private fun Map<String, Any?>.toPlaceEntity(): PlaceEntity {
  val now = System.currentTimeMillis()
  val preset = get("preset") as? String ?: "custom"
  val latitude = getDouble("centerLatitude")
  val longitude = getDouble("centerLongitude")
  val privacyRadiusMeters = (get("privacyRadiusMeters") as? Number)?.toInt() ?: 200
  require(latitude in -90.0..90.0 && longitude in -180.0..180.0) { "Invalid Place center" }
  require(privacyRadiusMeters > 0) { "Invalid Place privacy radius" }
  return PlaceEntity(
    id = getString("id"),
    preset = preset,
    name = getString("name"),
    icon = (get("icon") as? String)?.takeIf { it.isNotBlank() } ?: defaultPlaceIcon(preset),
    centerLatitudeE7 = (latitude * 10_000_000.0).toInt(),
    centerLongitudeE7 = (longitude * 10_000_000.0).toInt(),
    privacyZoneEnabled = getBoolean("privacyZoneEnabled"),
    privacyRadiusMeters = privacyRadiusMeters,
    createdAt = (get("createdAt") as? Number)?.toLong() ?: now,
    updatedAt = (get("updatedAt") as? Number)?.toLong() ?: now,
  )
}

@Suppress("UNCHECKED_CAST")
private fun Map<String, Any?>.boardLink(): Map<String, Any?>? = get("link") as? Map<String, Any?>

private fun Map<String, Any?>.normalizedBoardLink(): Map<String, Any?>? {
  val link = boardLink() ?: return null
  val bleId = (link["bleId"] as? String)?.takeIf { it.isNotBlank() } ?: return null
  val transport = BoardTransport.fromBridge(link["transport"]) ?: return null
  return link + mapOf(
    "bleId" to bleId,
    "transport" to BoardTransport.toBridge(transport),
  )
}

internal fun Map<String, Any?>.toBoardEntity(): BoardEntity = BoardEntity(
  id = getString("id"),
  name = getString("name"),
  bleId = normalizedBoardLink()?.get("bleId") as? String,
  createdAt = getLong("createdAt"),
)

internal fun Map<String, Any?>.toBoardSettingEntities(boardId: String): Pair<List<BoardSettingEntity>, List<String>> {
  val now = System.currentTimeMillis()
  val settings = mutableListOf<BoardSettingEntity>()
  val deletedKeys = mutableListOf<String>()

  fun putOrDelete(key: String, value: Any?) {
    if (value == null) {
      deletedKeys += key
    } else {
      settings += BoardSettingEntity(boardId, key, encodeSettingJson(value), now)
    }
  }

  putOrDelete("description", (get("description") as? String)?.takeIf { it.isNotBlank() })
  putOrDelete("personalization", normalizePersonalization(get("personalization")))
  putOrDelete("batteryConfig", normalizeBatteryConfig(get("batteryConfig")))
  putOrDelete("dismissedWarnings", normalizeStringList(get("dismissedWarnings")))
  putOrDelete(
    BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY,
    normalizeStringList(get(BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY)),
  )
  putOrDelete("topSpeedKmh", validTopSpeedKmh(get("topSpeedKmh")))
  putOrDelete("alertPresetsOnboarded", get("alertPresetsOnboarded") as? Boolean)
  val link = normalizedBoardLink()
  putOrDelete("transport", BoardTransport.encode(BoardTransport.fromBridge(link?.get("transport"))))
  putOrDelete("linkVersion", (link?.get("linkVersion") as? Number)?.toInt()?.takeIf { it == BOARD_LINK_VERSION })
  putOrDelete("hasBms", link?.get("hasBms") as? Boolean)
  boardLinkStringIdentityKeys.forEach { key ->
    putOrDelete(key, (link?.get(key) as? String)?.takeIf { it.isNotBlank() })
  }

  return settings to deletedKeys
}

private fun BoardSettingEntity.decodeBoardSetting(): Pair<String, Any?>? {
  val raw = try {
    decodeSettingJson(valueJson)
  } catch (_: Exception) {
    return null
  }
  return when (key) {
    "description" -> (raw as? String)?.let { key to it }
    "personalization" -> normalizePersonalization(raw)?.let { key to it }
    "batteryConfig" -> normalizeBatteryConfig(raw)?.let { key to it }
    "transport" -> (raw as? String)?.let {
      key to BoardTransport.toBridge(BoardTransport.decode(it))
    }
    "linkVersion" -> (raw as? Number)?.toInt()?.let { key to it }
    "hasBms" -> (raw as? Boolean)?.let { key to it }
    "vescFirmwareVersion", "refloatVersion", "refloatBaseVersion" -> (raw as? String)?.let { key to it }
    "lastBattery" -> decodeLastBattery(raw)?.let { key to it }
    "lastOdometer" -> decodeLastOdometer(raw)?.let { key to it }
    "dismissedWarnings", BoardConfigChangeNotice.IGNORED_FIELDS_SETTING_KEY ->
      normalizeStringList(raw)?.let { key to it }
    "topSpeedKmh" -> validTopSpeedKmh(raw)?.let { key to it }
    "alertPresetsOnboarded" -> (raw as? Boolean)?.let { key to it }
    "legalMode" -> normalizeLegalMode(raw)?.let { key to it }
    else -> null
  }
}

// @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `normalizePersonalization`
// @parity /modules/vescape-core/src/index.ts `Board.personalization`
private fun normalizePersonalization(raw: Any?): Map<String, String>? {
  val map = raw.asStringKeyMap() ?: return null
  val railId = (map["railId"] as? String)?.takeIf { it.isNotBlank() } ?: return null
  val railColorId = (map["railColorId"] as? String)?.takeIf { it.isNotBlank() } ?: return null
  return mapOf("railId" to railId, "railColorId" to railColorId)
}

private fun normalizeLegalMode(raw: Any?): Map<String, Boolean>? =
  (raw.asStringKeyMap()?.get("enabled") as? Boolean)?.let { mapOf("enabled" to it) }

/**
 * @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `normalizeStringList`
 */
private fun normalizeStringList(raw: Any?): List<String>? {
  val list = raw as? List<*> ?: return null
  val items = list.filterIsInstance<String>().filter { it.isNotEmpty() }.distinct()
  return items.ifEmpty { null }
}

private fun decodeLastBattery(raw: Any?): Map<String, Any?>? {
  val map = raw as? Map<*, *> ?: return null
  val percent = (map["percent"] as? Number)?.toDouble() ?: return null
  val at = (map["at"] as? Number)?.toLong() ?: return null
  return mapOf(
    "percent" to percent,
    "voltage" to (map["voltage"] as? Number)?.toDouble(),
    "at" to at,
  )
}

// @parity /modules/vescape-core/ios/telemetry/AppDataRepository.swift `decodeLastOdometer`
// @parity /modules/vescape-core/src/index.ts `LastOdometer`
private fun decodeLastOdometer(raw: Any?): Map<String, Any?>? {
  val map = raw as? Map<*, *> ?: return null
  val meters = (map["meters"] as? Number)?.toDouble()?.takeIf { it.isFinite() && it >= 0.0 } ?: return null
  val at = (map["at"] as? Number)?.toLong() ?: return null
  return mapOf("meters" to meters, "at" to at)
}

internal fun encodeBatteryConfig(value: Any?): String? {
  val config = normalizeBatteryConfig(value) ?: return null
  return config.toJsonObject().toString()
}

internal fun normalizeBatteryConfig(value: Any?): Map<String, Any?>? {
  val config = when (value) {
    is Map<*, *> -> value
    is String -> parseLegacyMapString(value) ?: return null
    else -> return null
  }
  val mode = config["mode"] as? String ?: return null
  return when (mode) {
    "preset" -> {
      val cellPresetId = config["cellPresetId"] as? String ?: return null
      val seriesCount = (config["seriesCount"] as? Number)?.toInt() ?: return null
      val parallelCount = (config["parallelCount"] as? Number)?.toInt() ?: return null
      if (cellPresetId.isBlank() || seriesCount < 1 || parallelCount < 1) return null
      mapOf(
        "mode" to "preset",
        "cellPresetId" to cellPresetId,
        "seriesCount" to seriesCount,
        "parallelCount" to parallelCount,
      )
    }
    "manual" -> {
      val minVoltage = (config["minVoltage"] as? Number)?.toDouble() ?: return null
      val maxVoltage = (config["maxVoltage"] as? Number)?.toDouble() ?: return null
      if (!minVoltage.isFinite() || !maxVoltage.isFinite() || maxVoltage <= minVoltage) return null
      mapOf(
        "mode" to "manual",
        "minVoltage" to minVoltage,
        "maxVoltage" to maxVoltage,
      )
    }
    else -> return null
  }
}

private fun parseLegacyMapString(value: String): Map<String, Any?>? {
  val trimmed = value.trim()
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null
  val body = trimmed.substring(1, trimmed.length - 1)
  if (body.isBlank()) return emptyMap()
  return body.split(", ").mapNotNull { entry ->
    val separator = entry.indexOf('=')
    if (separator <= 0) return@mapNotNull null
    val key = entry.substring(0, separator)
    val raw = entry.substring(separator + 1)
    key to (raw.toIntOrNull() ?: raw.toDoubleOrNull() ?: raw)
  }.toMap()
}

private fun AlertRuleEntity.toAlertRule() = AlertRule(
  boardId = boardId,
  id = id,
  controlId = controlId,
  threshold = threshold,
  thresholdMax = thresholdMax,
  thresholdKind = thresholdKind,
  configFieldId = configFieldId,
  thresholdOffset = thresholdOffset,
  thresholdMaxOffset = thresholdMaxOffset,
  enabled = enabled,
  spec = spec,
  createdAt = createdAt,
  repeatEverySeconds = repeatEverySeconds,
)

private fun Map<String, Any?>.toAlertRuleEntity(): AlertRuleEntity = AlertRuleEntity(
  boardId = getString("boardId"),
  id = getString("id"),
  controlId = getString("controlId"),
  threshold = getDouble("threshold"),
  thresholdMax = getDoubleOrNull("thresholdMax"),
  thresholdKind = ((get("thresholdRule") as? Map<*, *>)?.get("kind") as? String) ?: "fixed",
  configFieldId = (get("thresholdRule") as? Map<*, *>)?.get("fieldId") as? String,
  thresholdOffset = ((get("thresholdRule") as? Map<*, *>)?.get("thresholdOffset") as? Number)?.toDouble(),
  thresholdMaxOffset = ((get("thresholdRule") as? Map<*, *>)?.get("thresholdMaxOffset") as? Number)?.toDouble(),
  enabled = getBoolean("enabled"),
  spec = get("spec") as? String ?: "default",
  createdAt = getLong("createdAt"),
  repeatEverySeconds = normalizedAlertRepeatSeconds(getDoubleOrNull("repeatEverySeconds")),
)

private fun Map<String, Any?>.getString(key: String): String =
  get(key) as? String ?: throw IllegalArgumentException("Missing string field: $key")

private fun Map<String, Any?>.getOptionalString(key: String): String? =
  (get(key) as? String)?.trim()?.takeIf { it.isNotEmpty() }

private fun Map<String, Any?>.getBoolean(key: String): Boolean = when (val value = get(key)) {
  is Boolean -> value
  is Number -> value.toInt() != 0
  else -> false
}

private fun Map<String, Any?>.getLong(key: String): Long =
  (get(key) as? Number)?.toLong() ?: throw IllegalArgumentException("Missing number field: $key")

private fun Map<String, Any?>.getDouble(key: String): Double =
  (get(key) as? Number)?.toDouble() ?: throw IllegalArgumentException("Missing number field: $key")

private fun Map<String, Any?>.getDoubleOrNull(key: String): Double? =
  (get(key) as? Number)?.toDouble()
