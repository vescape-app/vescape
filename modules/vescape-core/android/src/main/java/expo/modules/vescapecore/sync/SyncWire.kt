package expo.modules.vescapecore.sync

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
import expo.modules.vescapecore.database.DiagnosticEventEntity
import expo.modules.vescapecore.database.FavoriteEntity
import expo.modules.vescapecore.database.PlaceEntity
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.SavedAccessoryEntity
import expo.modules.vescapecore.database.SyncActionEntity
import expo.modules.vescapecore.database.TelemetryMarkerEntity
import expo.modules.vescapecore.database.TelemetryMinuteBucketEntity
import expo.modules.vescapecore.database.TuneProfileEntity
import expo.modules.vescapecore.database.VescFaultCaptureEntity
import expo.modules.vescapecore.database.VescFaultCaptureSampleEntity
import expo.modules.vescapecore.database.VescFaultOccurrenceEntity

/** @parity /modules/vescape-core/ios/sync/SyncWire.swift `SyncMinuteChunk` */
internal class SyncMinuteChunk(
  val boardId: String,
  val minuteStartMs: Long,
  val codecVersion: Int,
  val sampleCount: Int,
  val firstAtMs: Long,
  val lastAtMs: Long,
  val payload: ByteArray,
  val updatedAt: Long,
  val baseUpdatedAt: Long? = null,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncWire.swift `SyncWire`
 */
internal object SyncWire {
  fun appSetting(row: AppSettingEntity): String = encode(SyncTable.APP_SETTINGS) {
    string("key", requireKey(SyncTable.APP_SETTINGS, "key", row.key))
    string("valueJson", row.valueJson)
    long("updatedAt", requireTimestamp(SyncTable.APP_SETTINGS, "updatedAt", row.updatedAt))
  }

  fun board(row: BoardEntity): String = encode(SyncTable.BOARDS) {
    string("id", requireKey(SyncTable.BOARDS, "id", row.id))
    string("name", row.name)
    nullableString("bleId", row.bleId)
    long("createdAt", requireTimestamp(SyncTable.BOARDS, "createdAt", row.createdAt))
    long("updatedAt", requireTimestamp(SyncTable.BOARDS, "updatedAt", row.updatedAt))
    nullableLong("deletedAt", row.deletedAt?.let { requireTimestamp(SyncTable.BOARDS, "deletedAt", it) })
  }

  fun boardSetting(row: BoardSettingEntity): String = encode(SyncTable.BOARD_SETTINGS) {
    string("boardId", requireKey(SyncTable.BOARD_SETTINGS, "boardId", row.boardId))
    string("key", requireKey(SyncTable.BOARD_SETTINGS, "key", row.key))
    string("valueJson", row.valueJson)
    long("updatedAt", requireTimestamp(SyncTable.BOARD_SETTINGS, "updatedAt", row.updatedAt))
  }

  fun boardWarning(row: BoardWarningEntity): String = encode(SyncTable.BOARD_WARNINGS) {
    string("boardId", requireKey(SyncTable.BOARD_WARNINGS, "boardId", row.boardId))
    string("kind", requireKey(SyncTable.BOARD_WARNINGS, "kind", row.kind))
    string("severity", row.severity)
    long("firstDetectedAt", requireTimestamp(SyncTable.BOARD_WARNINGS, "firstDetectedAt", row.firstDetectedAt))
    long("lastDetectedAt", requireTimestamp(SyncTable.BOARD_WARNINGS, "lastDetectedAt", row.lastDetectedAt))
    string("payloadJson", row.payloadJson)
    long("updatedAt", requireTimestamp(SyncTable.BOARD_WARNINGS, "updatedAt", row.updatedAt))
  }

  fun alert(row: AlertRuleEntity): String = encode(SyncTable.ALERTS) {
    string("boardId", requireKey(SyncTable.ALERTS, "boardId", row.boardId))
    string("id", requireKey(SyncTable.ALERTS, "id", row.id))
    string("controlId", requireKey(SyncTable.ALERTS, "controlId", row.controlId))
    double("threshold", row.threshold)
    nullableDouble("thresholdMax", row.thresholdMax)
    string("thresholdKind", requireKey(SyncTable.ALERTS, "thresholdKind", row.thresholdKind))
    nullableString("configFieldId", row.configFieldId?.let { requireKey(SyncTable.ALERTS, "configFieldId", it) })
    nullableDouble("thresholdOffset", row.thresholdOffset)
    nullableDouble("thresholdMaxOffset", row.thresholdMaxOffset)
    bool("enabled", row.enabled)
    string("spec", row.spec)
    nullableLong(
      "repeatEverySeconds",
      row.repeatEverySeconds?.let { requireTimestamp(SyncTable.ALERTS, "repeatEverySeconds", it) },
    )
    long("createdAt", requireTimestamp(SyncTable.ALERTS, "createdAt", row.createdAt))
    long("updatedAt", requireTimestamp(SyncTable.ALERTS, "updatedAt", row.updatedAt))
  }

  fun tuneProfile(row: TuneProfileEntity): String = encode(SyncTable.TUNE_PROFILES) {
    string("id", requireKey(SyncTable.TUNE_PROFILES, "id", row.id))
    string("boardId", requireKey(SyncTable.TUNE_PROFILES, "boardId", row.boardId))
    string("refloatBaseVersion", requireDerivedKey(SyncTable.TUNE_PROFILES, "refloatBaseVersion", row.refloatBaseVersion))
    string("name", row.name)
    string("icon", row.icon)
    string("color", row.color)
    string("fieldsJson", row.fieldsJson)
    long("createdAt", requireTimestamp(SyncTable.TUNE_PROFILES, "createdAt", row.createdAt))
    long("updatedAt", requireTimestamp(SyncTable.TUNE_PROFILES, "updatedAt", row.updatedAt))
  }

  fun place(row: PlaceEntity): String = encode(SyncTable.PLACES) {
    string("id", requireKey(SyncTable.PLACES, "id", row.id))
    string("preset", row.preset)
    string("name", row.name)
    string("icon", row.icon)
    int("centerLatitudeE7", row.centerLatitudeE7)
    int("centerLongitudeE7", row.centerLongitudeE7)
    bool("privacyZoneEnabled", row.privacyZoneEnabled)
    int("privacyRadiusMeters", row.privacyRadiusMeters)
    long("createdAt", requireTimestamp(SyncTable.PLACES, "createdAt", row.createdAt))
    long("updatedAt", requireTimestamp(SyncTable.PLACES, "updatedAt", row.updatedAt))
  }

  fun favorite(row: FavoriteEntity): String = encode(SyncTable.FAVORITES) {
    string("id", requireKey(SyncTable.FAVORITES, "id", row.id))
    nullableString("boardId", row.boardId?.let { requireKey(SyncTable.FAVORITES, "boardId", it) })
    nullableString("name", row.name)
    long("startMs", requireTimestamp(SyncTable.FAVORITES, "startMs", row.startMs))
    long("endMs", requireTimestamp(SyncTable.FAVORITES, "endMs", row.endMs))
    long("createdAt", requireTimestamp(SyncTable.FAVORITES, "createdAt", row.createdAt))
    long("updatedAt", requireTimestamp(SyncTable.FAVORITES, "updatedAt", row.updatedAt))
    int("sampleCount", requireCount(SyncTable.FAVORITES, "sampleCount", row.sampleCount))
    int("gpsPointCount", requireCount(SyncTable.FAVORITES, "gpsPointCount", row.gpsPointCount))
    nullableLong("distanceCm", row.distanceCm?.let { requireInt64(SyncTable.FAVORITES, "distanceCm", it) })
    long("movingDurationMs", requireTimestamp(SyncTable.FAVORITES, "movingDurationMs", row.movingDurationMs))
    int("avgSpeedCentiKmh", row.avgSpeedCentiKmh)
    int("maxSpeedCentiKmh", row.maxSpeedCentiKmh)
    long("batteryUsedWhMilli", requireInt64(SyncTable.FAVORITES, "batteryUsedWhMilli", row.batteryUsedWhMilli))
  }

  fun boardConfigSchema(row: BoardConfigSchemaEntity): String = encode(SyncTable.BOARD_CONFIG_SCHEMAS) {
    string("schemaHash", requireKey(SyncTable.BOARD_CONFIG_SCHEMAS, "schemaHash", row.schemaHash))
    string("rawXml", row.rawXml)
    long("createdAt", requireTimestamp(SyncTable.BOARD_CONFIG_SCHEMAS, "createdAt", row.createdAt))
  }

  fun boardConfigRevision(row: BoardConfigRevisionEntity): String = encode(SyncTable.BOARD_CONFIG_REVISIONS) {
    string("id", requireKey(SyncTable.BOARD_CONFIG_REVISIONS, "id", row.uuid))
    string("boardId", requireKey(SyncTable.BOARD_CONFIG_REVISIONS, "boardId", row.boardId))
    string("refloatVersion", row.refloatVersion)
    string("schemaHash", requireKey(SyncTable.BOARD_CONFIG_REVISIONS, "schemaHash", row.schemaHash))
    long("packageSignature", requireInt64(SyncTable.BOARD_CONFIG_REVISIONS, "packageSignature", row.packageSignature))
    base64("rawConfig", row.rawConfig)
    string("source", row.source)
    string("changesJson", row.changesJson)
    nullableString(
      "tuneProfileId",
      row.tuneProfileId?.let { requireKey(SyncTable.BOARD_CONFIG_REVISIONS, "tuneProfileId", it) },
    )
    long("createdAt", requireTimestamp(SyncTable.BOARD_CONFIG_REVISIONS, "createdAt", row.createdAt))
  }

  fun accessory(row: SavedAccessoryEntity): String = encode(SyncTable.ACCESSORIES) {
    string("accessoryId", requireKey(SyncTable.ACCESSORIES, "accessoryId", row.accessoryId))
    string("name", row.name)
    string("firmwareVersion", row.firmwareVersion)
    nullableInt("protocolVersion", row.protocolVersion)
    nullableString("deviceId", row.deviceId)
    string("capabilitiesJson", row.capabilitiesJson)
    long("enrolledAt", requireTimestamp(SyncTable.ACCESSORIES, "enrolledAt", row.enrolledAt))
    nullableLong(
      "lastConnectedAt",
      row.lastConnectedAt?.let { requireTimestamp(SyncTable.ACCESSORIES, "lastConnectedAt", it) },
    )
    long("updatedAt", requireTimestamp(SyncTable.ACCESSORIES, "updatedAt", row.updatedAt))
  }

  fun accessoryBrakeLight(row: AccessoryBrakeLightEntity): String = encode(SyncTable.ACCESSORY_BRAKE_LIGHT) {
    string("accessoryId", requireKey(SyncTable.ACCESSORY_BRAKE_LIGHT, "accessoryId", row.accessoryId))
    string("capabilityId", requireKey(SyncTable.ACCESSORY_BRAKE_LIGHT, "capabilityId", row.capabilityId))
    int("sensitivity", row.sensitivity)
    string("parked", row.parked)
    long("updatedAt", requireTimestamp(SyncTable.ACCESSORY_BRAKE_LIGHT, "updatedAt", row.updatedAt))
  }

  fun accessoryCapabilitySettings(row: AccessoryCapabilitySettingsEntity): String =
    encode(SyncTable.ACCESSORY_CAPABILITY_SETTINGS) {
      string("accessoryId", requireKey(SyncTable.ACCESSORY_CAPABILITY_SETTINGS, "accessoryId", row.accessoryId))
      string("capabilityId", requireKey(SyncTable.ACCESSORY_CAPABILITY_SETTINGS, "capabilityId", row.capabilityId))
      bool("enabled", row.enabled)
      nullableDouble("samplingRateHz", row.samplingRateHz)
      long("updatedAt", requireTimestamp(SyncTable.ACCESSORY_CAPABILITY_SETTINGS, "updatedAt", row.updatedAt))
    }

  fun accessoryGroundClearance(row: AccessoryGroundClearanceEntity): String =
    encode(SyncTable.ACCESSORY_GROUND_CLEARANCE) {
      string("accessoryId", requireKey(SyncTable.ACCESSORY_GROUND_CLEARANCE, "accessoryId", row.accessoryId))
      string("capabilityId", requireKey(SyncTable.ACCESSORY_GROUND_CLEARANCE, "capabilityId", row.capabilityId))
      double("nearCm", row.nearCm)
      double("farCm", row.farCm)
      string("direction", row.direction)
      int("strengthPercent", row.strengthPercent)
      long("updatedAt", requireTimestamp(SyncTable.ACCESSORY_GROUND_CLEARANCE, "updatedAt", row.updatedAt))
    }

  fun minuteChunk(table: SyncTable, row: SyncMinuteChunk, sendsBase: Boolean): String = encode(table) {
    string("boardId", requireKey(table, "boardId", row.boardId))
    long("minuteStartMs", requireTimestamp(table, "minuteStartMs", row.minuteStartMs))
    int("codecVersion", row.codecVersion)
    int("sampleCount", requireCount(table, "sampleCount", row.sampleCount))
    long("firstAtMs", requireTimestamp(table, "firstAtMs", row.firstAtMs))
    long("lastAtMs", requireTimestamp(table, "lastAtMs", row.lastAtMs))
    base64("payload", row.payload)
    long("updatedAt", requireTimestamp(table, "updatedAt", row.updatedAt))
    if (sendsBase) nullableLong("baseUpdatedAt", row.baseUpdatedAt?.let { requireTimestamp(table, "baseUpdatedAt", it) })
  }

  fun rideTrackPoint(row: RideTrackPoint): String = encode(SyncTable.RIDE_TRACK_POINTS) {
    string("boardId", requireKey(SyncTable.RIDE_TRACK_POINTS, "boardId", row.boardId))
    long("fixAtMs", requireTimestamp(SyncTable.RIDE_TRACK_POINTS, "fixAtMs", row.fixAtMs))
    int("latitudeE7", row.latitudeE7)
    int("longitudeE7", row.longitudeE7)
    nullableInt("accuracyCm", row.accuracyCm)
    nullableInt("gpsSpeedCentiMps", row.gpsSpeedCentiMps)
    nullableInt("bearingCentiDeg", row.bearingCentiDeg)
    nullableInt("altitudeCm", row.altitudeCm)
  }

  fun telemetryMinuteBucket(row: TelemetryMinuteBucketEntity): String = encode(SyncTable.TELEMETRY_MINUTE_BUCKETS) {
    string("boardId", requireKey(SyncTable.TELEMETRY_MINUTE_BUCKETS, "boardId", row.boardId))
    long("bucketStartMs", requireTimestamp(SyncTable.TELEMETRY_MINUTE_BUCKETS, "bucketStartMs", row.bucketStartMs))
    long("updatedAt", requireTimestamp(SyncTable.TELEMETRY_MINUTE_BUCKETS, "updatedAt", row.updatedAt))
    int("sampleCount", requireCount(SyncTable.TELEMETRY_MINUTE_BUCKETS, "sampleCount", row.sampleCount))
    long("firstSampleAtMs", requireTimestamp(SyncTable.TELEMETRY_MINUTE_BUCKETS, "firstSampleAtMs", row.firstSampleAtMs))
    long("lastSampleAtMs", requireTimestamp(SyncTable.TELEMETRY_MINUTE_BUCKETS, "lastSampleAtMs", row.lastSampleAtMs))
    long("sumAbsSpeedCentiKmh", requireInt64(SyncTable.TELEMETRY_MINUTE_BUCKETS, "sumAbsSpeedCentiKmh", row.sumAbsSpeedCentiKmh))
    nullableInt(
      "movingSpeedSampleCount",
      row.movingSpeedSampleCount?.let { requireCount(SyncTable.TELEMETRY_MINUTE_BUCKETS, "movingSpeedSampleCount", it) },
    )
    nullableLong(
      "sumMovingAbsSpeedCentiKmh",
      row.sumMovingAbsSpeedCentiKmh?.let { requireInt64(SyncTable.TELEMETRY_MINUTE_BUCKETS, "sumMovingAbsSpeedCentiKmh", it) },
    )
    int("maxAbsSpeedCentiKmh", row.maxAbsSpeedCentiKmh)
    nullableInt("minBatteryVoltageMv", row.minBatteryVoltageMv)
    int("maxMotorCurrentAbsMa", row.maxMotorCurrentAbsMa)
    int("maxBatteryCurrentAbsMa", row.maxBatteryCurrentAbsMa)
    long("batteryUsedWhMilli", requireInt64(SyncTable.TELEMETRY_MINUTE_BUCKETS, "batteryUsedWhMilli", row.batteryUsedWhMilli))
    long("batteryRegenWhMilli", requireInt64(SyncTable.TELEMETRY_MINUTE_BUCKETS, "batteryRegenWhMilli", row.batteryRegenWhMilli))
    int("maxDutyAbsPermille", row.maxDutyAbsPermille)
    nullableLong(
      "firstOdometerCm",
      row.firstOdometerCm?.let { requireInt64(SyncTable.TELEMETRY_MINUTE_BUCKETS, "firstOdometerCm", it) },
    )
    nullableLong(
      "lastOdometerCm",
      row.lastOdometerCm?.let { requireInt64(SyncTable.TELEMETRY_MINUTE_BUCKETS, "lastOdometerCm", it) },
    )
    int("gpsPointCount", requireCount(SyncTable.TELEMETRY_MINUTE_BUCKETS, "gpsPointCount", row.gpsPointCount))
    int("preciseGpsPointCount", requireCount(SyncTable.TELEMETRY_MINUTE_BUCKETS, "preciseGpsPointCount", row.preciseGpsPointCount))
    long("gpsDistanceCm", requireInt64(SyncTable.TELEMETRY_MINUTE_BUCKETS, "gpsDistanceCm", row.gpsDistanceCm))
    nullableInt("maxGpsSpeedCentiMps", row.maxGpsSpeedCentiMps)
    nullableInt("maxTempMosfetDeciC", row.maxTempMosfetDeciC)
    nullableInt("maxTempMotorDeciC", row.maxTempMotorDeciC)
    nullableInt("firstLatitudeE7", row.firstLatitudeE7)
    nullableInt("firstLongitudeE7", row.firstLongitudeE7)
    nullableLong(
      "firstMovingAtMs",
      row.firstMovingAtMs?.let { requireTimestamp(SyncTable.TELEMETRY_MINUTE_BUCKETS, "firstMovingAtMs", it) },
    )
    nullableLong(
      "lastMovingAtMs",
      row.lastMovingAtMs?.let { requireTimestamp(SyncTable.TELEMETRY_MINUTE_BUCKETS, "lastMovingAtMs", it) },
    )
    nullableString("routePreview", row.routePreview)
  }

  fun telemetryMarker(row: TelemetryMarkerEntity): String = encode(SyncTable.TELEMETRY_MARKERS) {
    long("occurredAtMs", requireTimestamp(SyncTable.TELEMETRY_MARKERS, "occurredAtMs", row.occurredAtMs))
    long("elapsedRealtimeMs", requireTimestamp(SyncTable.TELEMETRY_MARKERS, "elapsedRealtimeMs", row.elapsedRealtimeMs))
    string("type", requireKey(SyncTable.TELEMETRY_MARKERS, "type", row.type))
    nullableString(
      "boardId",
      row.boardId?.takeIf { it.isNotEmpty() }?.let { requireDerivedKey(SyncTable.TELEMETRY_MARKERS, "boardId", it) },
    )
    nullableString("message", row.message)
    nullableLong("gapMs", row.gapMs?.let { requireTimestamp(SyncTable.TELEMETRY_MARKERS, "gapMs", it) })
  }

  fun diagnosticEvent(row: DiagnosticEventEntity): String = encode(SyncTable.DIAGNOSTIC_EVENTS) {
    long("occurredAtMs", requireTimestamp(SyncTable.DIAGNOSTIC_EVENTS, "occurredAtMs", row.occurredAtMs))
    long("elapsedRealtimeMs", requireTimestamp(SyncTable.DIAGNOSTIC_EVENTS, "elapsedRealtimeMs", row.elapsedRealtimeMs))
    string("eventName", requireKey(SyncTable.DIAGNOSTIC_EVENTS, "eventName", row.eventName))
    nullableString(
      "operation",
      row.operation?.let { requireDerivedKey(SyncTable.DIAGNOSTIC_EVENTS, "operation", it) },
    )
    nullableString(
      "phase",
      row.phase?.let { requireDerivedKey(SyncTable.DIAGNOSTIC_EVENTS, "phase", it) },
    )
    nullableString(
      "boardId",
      row.boardId?.takeIf { it.isNotEmpty() }?.let { requireDerivedKey(SyncTable.DIAGNOSTIC_EVENTS, "boardId", it) },
    )
    nullableString("message", row.message)
    string("propertiesJson", row.propertiesJson)
  }

  fun vescFaultOccurrence(row: VescFaultOccurrenceEntity): String = encode(SyncTable.VESC_FAULT_OCCURRENCES) {
    string("id", requireKey(SyncTable.VESC_FAULT_OCCURRENCES, "id", row.id))
    string("boardId", requireKey(SyncTable.VESC_FAULT_OCCURRENCES, "boardId", row.boardId))
    int("code", row.code)
    long("occurredAtMs", requireTimestamp(SyncTable.VESC_FAULT_OCCURRENCES, "occurredAtMs", row.occurredAtMs))
    long("lastObservedAtMs", requireTimestamp(SyncTable.VESC_FAULT_OCCURRENCES, "lastObservedAtMs", row.lastObservedAtMs))
    nullableLong(
      "clearedAtMs",
      row.clearedAtMs?.let { requireTimestamp(SyncTable.VESC_FAULT_OCCURRENCES, "clearedAtMs", it) },
    )
    bool("dismissed", row.dismissed)
    long("updatedAt", requireTimestamp(SyncTable.VESC_FAULT_OCCURRENCES, "updatedAt", row.updatedAt))
  }

  fun vescFaultCapture(row: VescFaultCaptureEntity): String = encode(SyncTable.VESC_FAULT_CAPTURES) {
    string("occurrenceId", requireKey(SyncTable.VESC_FAULT_CAPTURES, "occurrenceId", row.occurrenceId))
    string("boardId", requireKey(SyncTable.VESC_FAULT_CAPTURES, "boardId", row.boardId))
    long("startedAtMs", requireTimestamp(SyncTable.VESC_FAULT_CAPTURES, "startedAtMs", row.startedAtMs))
    long("openedAtMs", requireTimestamp(SyncTable.VESC_FAULT_CAPTURES, "openedAtMs", row.openedAtMs))
    int("sampleCount", requireCount(SyncTable.VESC_FAULT_CAPTURES, "sampleCount", row.sampleCount))
    long("updatedAt", requireTimestamp(SyncTable.VESC_FAULT_CAPTURES, "updatedAt", row.updatedAt))
  }

  fun vescFaultCaptureSample(row: VescFaultCaptureSampleEntity): String =
    encode(SyncTable.VESC_FAULT_CAPTURE_SAMPLES) {
      string("occurrenceId", requireKey(SyncTable.VESC_FAULT_CAPTURE_SAMPLES, "occurrenceId", row.occurrenceId))
      long("capturedAtMs", requireTimestamp(SyncTable.VESC_FAULT_CAPTURE_SAMPLES, "capturedAtMs", row.capturedAtMs))
      nullableDouble("speed", row.speed)
      nullableDouble("dutyCycle", row.dutyCycle)
      nullableDouble("erpm", row.erpm)
      nullableDouble("batteryVoltage", row.batteryVoltage)
      nullableDouble("batteryCurrent", row.batteryCurrent)
      nullableDouble("motorCurrent", row.motorCurrent)
      nullableDouble("tempMosfet", row.tempMosfet)
      nullableDouble("tempMotor", row.tempMotor)
      nullableDouble("pitch", row.pitch)
      nullableDouble("roll", row.roll)
      nullableDouble("balancePitch", row.balancePitch)
      nullableDouble("adc1", row.adc1)
      nullableDouble("adc2", row.adc2)
      nullableInt("state", row.state)
    }

  fun deleteAction(row: SyncActionEntity): String = encode(SyncTable.DELETE_ACTIONS) {
    val deletedAt = requireTimestamp(SyncTable.DELETE_ACTIONS, "deletedAt", row.deletedAt)
    when (row.target) {
      "appSetting" -> {
        string("target", "appSetting")
        string("key", requireKey(SyncTable.DELETE_ACTIONS, "key", row.entityId))
        long("deletedAt", deletedAt)
      }
      "board" -> {
        string("target", "board")
        string("id", requireKey(SyncTable.DELETE_ACTIONS, "id", row.boardId))
        long("deletedAt", deletedAt)
      }
      "boardSetting" -> {
        string("target", "boardSetting")
        string("boardId", requireKey(SyncTable.DELETE_ACTIONS, "boardId", row.boardId))
        string("key", requireKey(SyncTable.DELETE_ACTIONS, "key", row.entityId))
        long("deletedAt", deletedAt)
      }
      "boardWarning" -> {
        string("target", "boardWarning")
        string("boardId", requireKey(SyncTable.DELETE_ACTIONS, "boardId", row.boardId))
        string("kind", requireKey(SyncTable.DELETE_ACTIONS, "kind", row.entityId))
        long("deletedAt", deletedAt)
      }
      "alert" -> {
        string("target", "alert")
        string("boardId", requireKey(SyncTable.DELETE_ACTIONS, "boardId", row.boardId))
        string("id", requireKey(SyncTable.DELETE_ACTIONS, "id", row.entityId))
        long("deletedAt", deletedAt)
      }
      "tuneProfile" -> {
        string("target", "tuneProfile")
        string("id", requireKey(SyncTable.DELETE_ACTIONS, "id", row.entityId))
        long("deletedAt", deletedAt)
      }
      "place" -> {
        string("target", "place")
        string("id", requireKey(SyncTable.DELETE_ACTIONS, "id", row.entityId))
        long("deletedAt", deletedAt)
      }
      "favorite" -> {
        string("target", "favorite")
        string("id", requireKey(SyncTable.DELETE_ACTIONS, "id", row.entityId))
        long("deletedAt", deletedAt)
      }
      "accessory" -> {
        string("target", "accessory")
        string("accessoryId", requireKey(SyncTable.DELETE_ACTIONS, "accessoryId", row.entityId))
        long("deletedAt", deletedAt)
      }
      "accessoryGroundClearance" -> {
        string("target", "accessoryGroundClearance")
        string("accessoryId", requireKey(SyncTable.DELETE_ACTIONS, "accessoryId", row.boardId))
        string("capabilityId", requireKey(SyncTable.DELETE_ACTIONS, "capabilityId", row.entityId))
        long("deletedAt", deletedAt)
      }
      "telemetryRange" -> {
        val scope = row.scope ?: throw SyncProtocolException(SyncTable.DELETE_ACTIONS, "scope", "missing")
        val startMs = row.startMs?.let { requireTimestamp(SyncTable.DELETE_ACTIONS, "startMs", it) }
          ?: throw SyncProtocolException(SyncTable.DELETE_ACTIONS, "startMs", "missing")
        val endMs = row.endMs?.let { requireTimestamp(SyncTable.DELETE_ACTIONS, "endMs", it) }
          ?: throw SyncProtocolException(SyncTable.DELETE_ACTIONS, "endMs", "missing")
        if (startMs > endMs) {
          throw SyncProtocolException(SyncTable.DELETE_ACTIONS, "startMs", "startMs > endMs")
        }
        string("target", "telemetryRange")
        when (scope) {
          "board" -> {
            string("scope", "board")
            string("boardId", requireKey(SyncTable.DELETE_ACTIONS, "boardId", row.boardId))
          }
          "unowned", "all" -> {
            string("scope", scope)
          }
          else -> throw SyncProtocolException(SyncTable.DELETE_ACTIONS, "scope", "unknown scope $scope")
        }
        long("startMs", startMs)
        long("endMs", endMs)
        long("deletedAt", deletedAt)
      }
      else -> throw SyncProtocolException(SyncTable.DELETE_ACTIONS, "target", "unknown target ${row.target}")
    }
  }

  private inline fun encode(table: SyncTable, block: SyncJsonWriter.() -> Unit): String =
    SyncJsonWriter(table).apply(block).finish()

  private fun requireKey(table: SyncTable, field: String, value: String?): String {
    if (value == null || value.isEmpty() || value.length > MAX_SYNC_KEY_LENGTH) {
      throw SyncProtocolException(table, field, "invalid key length")
    }
    return value
  }

  private fun requireDerivedKey(table: SyncTable, field: String, value: String): String {
    if (value.length > MAX_SYNC_KEY_LENGTH) {
      throw SyncProtocolException(table, field, "key too long")
    }
    return value
  }

  private fun requireTimestamp(table: SyncTable, field: String, value: Long): Long {
    if (value < 0L || value > MAX_SYNC_WIRE_MS) {
      throw SyncProtocolException(table, field, "timestamp out of range")
    }
    return value
  }

  private fun requireInt64(table: SyncTable, field: String, value: Long): Long {
    if (value < -MAX_SYNC_WIRE_MS || value > MAX_SYNC_WIRE_MS) {
      throw SyncProtocolException(table, field, "int64 out of range")
    }
    return value
  }

  private fun requireCount(table: SyncTable, field: String, value: Int): Int {
    if (value < 0) {
      throw SyncProtocolException(table, field, "negative count")
    }
    return value
  }
}
