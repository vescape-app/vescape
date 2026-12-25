import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncWire.kt `SyncMinuteChunk`
struct SyncMinuteChunk {
  let boardId: String
  let minuteStartMs: Int64
  let codecVersion: Int
  let sampleCount: Int
  let firstAtMs: Int64
  let lastAtMs: Int64
  let payload: Data
  let updatedAt: Int64
  var baseUpdatedAt: Int64?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncWire.kt `SyncWire`
enum SyncWire {
  struct AppSettingRow {
    let key: String
    let valueJson: String
    let updatedAt: Int64
  }

  struct BoardRow {
    let id: String
    let name: String
    let bleId: String?
    let createdAt: Int64
    let updatedAt: Int64
    let deletedAt: Int64?
  }

  struct BoardSettingRow {
    let boardId: String
    let key: String
    let valueJson: String
    let updatedAt: Int64
  }

  struct BoardWarningRow {
    let boardId: String
    let kind: String
    let severity: String
    let firstDetectedAt: Int64
    let lastDetectedAt: Int64
    let payloadJson: String
    let updatedAt: Int64
  }

  struct AlertRow {
    let boardId: String
    let id: String
    let controlId: String
    let threshold: Double
    let thresholdMax: Double?
    let thresholdKind: String
    let configFieldId: String?
    let thresholdOffset: Double?
    let thresholdMaxOffset: Double?
    let enabled: Bool
    let spec: String
    let repeatEverySeconds: Int64?
    let createdAt: Int64
    let updatedAt: Int64
  }

  struct TuneProfileRow {
    let id: String
    let boardId: String
    let refloatBaseVersion: String
    let name: String
    let icon: String
    let color: String
    let fieldsJson: String
    let createdAt: Int64
    let updatedAt: Int64
  }

  struct PlaceRow {
    let id: String
    let preset: String
    let name: String
    let icon: String
    let centerLatitudeE7: Int
    let centerLongitudeE7: Int
    let privacyZoneEnabled: Bool
    let privacyRadiusMeters: Int
    let createdAt: Int64
    let updatedAt: Int64
  }

  struct FavoriteRow {
    let id: String
    let boardId: String?
    let name: String?
    let startMs: Int64
    let endMs: Int64
    let createdAt: Int64
    let updatedAt: Int64
    let sampleCount: Int
    let gpsPointCount: Int
    let distanceCm: Int64?
    let movingDurationMs: Int64
    let avgSpeedCentiKmh: Int
    let maxSpeedCentiKmh: Int
    let batteryUsedWhMilli: Int64
  }

  struct BoardConfigSchemaRow {
    let schemaHash: String
    let rawXml: String
    let createdAt: Int64
  }

  struct BoardConfigRevisionRow {
    let uuid: String
    let boardId: String
    let refloatVersion: String
    let schemaHash: String
    let packageSignature: Int64
    let rawConfig: Data
    let source: String
    let changesJson: String
    let tuneProfileId: String?
    let createdAt: Int64
  }

  struct AccessoryRow {
    let accessoryId: String
    let name: String
    let firmwareVersion: String
    let protocolVersion: Int?
    let deviceId: String?
    let capabilitiesJson: String
    let enrolledAt: Int64
    let lastConnectedAt: Int64?
    let updatedAt: Int64
  }

  struct AccessoryBrakeLightRow {
    let accessoryId: String
    let capabilityId: String
    let sensitivity: Int
    let parked: String
    let updatedAt: Int64
  }

  struct AccessoryCapabilitySettingsRow {
    let accessoryId: String
    let capabilityId: String
    let enabled: Bool
    let samplingRateHz: Double?
    let updatedAt: Int64
  }

  struct AccessoryGroundClearanceRow {
    let accessoryId: String
    let capabilityId: String
    let nearCm: Double
    let farCm: Double
    let direction: String
    let strengthPercent: Int
    let updatedAt: Int64
  }

  struct RideTrackPointRow {
    let boardId: String
    let fixAtMs: Int64
    let latitudeE7: Int
    let longitudeE7: Int
    let accuracyCm: Int?
    let gpsSpeedCentiMps: Int?
    let bearingCentiDeg: Int?
    let altitudeCm: Int?
  }

  struct TelemetryMinuteBucketRow {
    let boardId: String
    let bucketStartMs: Int64
    let updatedAt: Int64
    let sampleCount: Int
    let firstSampleAtMs: Int64
    let lastSampleAtMs: Int64
    let sumAbsSpeedCentiKmh: Int64
    let movingSpeedSampleCount: Int?
    let sumMovingAbsSpeedCentiKmh: Int64?
    let maxAbsSpeedCentiKmh: Int
    let minBatteryVoltageMv: Int?
    let maxMotorCurrentAbsMa: Int
    let maxBatteryCurrentAbsMa: Int
    let batteryUsedWhMilli: Int64
    let batteryRegenWhMilli: Int64
    let maxDutyAbsPermille: Int
    let firstOdometerCm: Int64?
    let lastOdometerCm: Int64?
    let gpsPointCount: Int
    let preciseGpsPointCount: Int
    let gpsDistanceCm: Int64
    let maxGpsSpeedCentiMps: Int?
    let maxTempMosfetDeciC: Int?
    let maxTempMotorDeciC: Int?
    let firstLatitudeE7: Int?
    let firstLongitudeE7: Int?
    let firstMovingAtMs: Int64?
    let lastMovingAtMs: Int64?
    let routePreview: String?
  }

  struct TelemetryMarkerRow {
    let occurredAtMs: Int64
    let elapsedRealtimeMs: Int64
    let type: String
    let boardId: String?
    let message: String?
    let gapMs: Int64?
  }

  struct DiagnosticEventRow {
    let occurredAtMs: Int64
    let elapsedRealtimeMs: Int64
    let eventName: String
    let operation: String?
    let phase: String?
    let boardId: String?
    let message: String?
    let propertiesJson: String
  }

  struct VescFaultOccurrenceRow {
    let id: String
    let boardId: String
    let code: Int
    let occurredAtMs: Int64
    let lastObservedAtMs: Int64
    let clearedAtMs: Int64?
    let dismissed: Bool
    let updatedAt: Int64
  }

  struct VescFaultCaptureRow {
    let occurrenceId: String
    let boardId: String
    let startedAtMs: Int64
    let openedAtMs: Int64
    let sampleCount: Int
    let updatedAt: Int64
  }

  struct VescFaultCaptureSampleRow {
    let occurrenceId: String
    let capturedAtMs: Int64
    let speed: Double?
    let dutyCycle: Double?
    let erpm: Double?
    let batteryVoltage: Double?
    let batteryCurrent: Double?
    let motorCurrent: Double?
    let tempMosfet: Double?
    let tempMotor: Double?
    let pitch: Double?
    let roll: Double?
    let balancePitch: Double?
    let adc1: Double?
    let adc2: Double?
    let state: Int?
  }

  struct DeleteActionRow {
    let target: String
    let boardId: String?
    let entityId: String?
    let scope: String?
    let startMs: Int64?
    let endMs: Int64?
    let deletedAt: Int64
  }

  static func appSetting(_ row: AppSettingRow) throws -> String {
    try encode(.appSettings) { w in
      w.string("key", try requireKey(.appSettings, "key", row.key))
      w.string("valueJson", row.valueJson)
      w.int64("updatedAt", try requireTimestamp(.appSettings, "updatedAt", row.updatedAt))
    }
  }

  static func board(_ row: BoardRow) throws -> String {
    try encode(.boards) { w in
      w.string("id", try requireKey(.boards, "id", row.id))
      w.string("name", row.name)
      w.nullableString("bleId", row.bleId)
      w.int64("createdAt", try requireTimestamp(.boards, "createdAt", row.createdAt))
      w.int64("updatedAt", try requireTimestamp(.boards, "updatedAt", row.updatedAt))
      w.nullableInt64("deletedAt", try row.deletedAt.map { try requireTimestamp(.boards, "deletedAt", $0) })
    }
  }

  static func boardSetting(_ row: BoardSettingRow) throws -> String {
    try encode(.boardSettings) { w in
      w.string("boardId", try requireKey(.boardSettings, "boardId", row.boardId))
      w.string("key", try requireKey(.boardSettings, "key", row.key))
      w.string("valueJson", row.valueJson)
      w.int64("updatedAt", try requireTimestamp(.boardSettings, "updatedAt", row.updatedAt))
    }
  }

  static func boardWarning(_ row: BoardWarningRow) throws -> String {
    try encode(.boardWarnings) { w in
      w.string("boardId", try requireKey(.boardWarnings, "boardId", row.boardId))
      w.string("kind", try requireKey(.boardWarnings, "kind", row.kind))
      w.string("severity", row.severity)
      w.int64("firstDetectedAt", try requireTimestamp(.boardWarnings, "firstDetectedAt", row.firstDetectedAt))
      w.int64("lastDetectedAt", try requireTimestamp(.boardWarnings, "lastDetectedAt", row.lastDetectedAt))
      w.string("payloadJson", row.payloadJson)
      w.int64("updatedAt", try requireTimestamp(.boardWarnings, "updatedAt", row.updatedAt))
    }
  }

  static func alert(_ row: AlertRow) throws -> String {
    try encode(.alerts) { w in
      w.string("boardId", try requireKey(.alerts, "boardId", row.boardId))
      w.string("id", try requireKey(.alerts, "id", row.id))
      w.string("controlId", try requireKey(.alerts, "controlId", row.controlId))
      try w.double("threshold", row.threshold)
      try w.nullableDouble("thresholdMax", row.thresholdMax)
      w.string("thresholdKind", try requireKey(.alerts, "thresholdKind", row.thresholdKind))
      w.nullableString("configFieldId", try row.configFieldId.map { try requireKey(.alerts, "configFieldId", $0) })
      try w.nullableDouble("thresholdOffset", row.thresholdOffset)
      try w.nullableDouble("thresholdMaxOffset", row.thresholdMaxOffset)
      w.bool("enabled", row.enabled)
      w.string("spec", row.spec)
      w.nullableInt64(
        "repeatEverySeconds",
        try row.repeatEverySeconds.map { try requireTimestamp(.alerts, "repeatEverySeconds", $0) }
      )
      w.int64("createdAt", try requireTimestamp(.alerts, "createdAt", row.createdAt))
      w.int64("updatedAt", try requireTimestamp(.alerts, "updatedAt", row.updatedAt))
    }
  }

  static func tuneProfile(_ row: TuneProfileRow) throws -> String {
    try encode(.tuneProfiles) { w in
      w.string("id", try requireKey(.tuneProfiles, "id", row.id))
      w.string("boardId", try requireKey(.tuneProfiles, "boardId", row.boardId))
      w.string("refloatBaseVersion", try requireDerivedKey(.tuneProfiles, "refloatBaseVersion", row.refloatBaseVersion))
      w.string("name", row.name)
      w.string("icon", row.icon)
      w.string("color", row.color)
      w.string("fieldsJson", row.fieldsJson)
      w.int64("createdAt", try requireTimestamp(.tuneProfiles, "createdAt", row.createdAt))
      w.int64("updatedAt", try requireTimestamp(.tuneProfiles, "updatedAt", row.updatedAt))
    }
  }

  static func place(_ row: PlaceRow) throws -> String {
    try encode(.places) { w in
      w.string("id", try requireKey(.places, "id", row.id))
      w.string("preset", row.preset)
      w.string("name", row.name)
      w.string("icon", row.icon)
      w.int("centerLatitudeE7", row.centerLatitudeE7)
      w.int("centerLongitudeE7", row.centerLongitudeE7)
      w.bool("privacyZoneEnabled", row.privacyZoneEnabled)
      w.int("privacyRadiusMeters", row.privacyRadiusMeters)
      w.int64("createdAt", try requireTimestamp(.places, "createdAt", row.createdAt))
      w.int64("updatedAt", try requireTimestamp(.places, "updatedAt", row.updatedAt))
    }
  }

  static func favorite(_ row: FavoriteRow) throws -> String {
    try encode(.favorites) { w in
      w.string("id", try requireKey(.favorites, "id", row.id))
      w.nullableString("boardId", try row.boardId.map { try requireKey(.favorites, "boardId", $0) })
      w.nullableString("name", row.name)
      w.int64("startMs", try requireTimestamp(.favorites, "startMs", row.startMs))
      w.int64("endMs", try requireTimestamp(.favorites, "endMs", row.endMs))
      w.int64("createdAt", try requireTimestamp(.favorites, "createdAt", row.createdAt))
      w.int64("updatedAt", try requireTimestamp(.favorites, "updatedAt", row.updatedAt))
      w.int("sampleCount", try requireCount(.favorites, "sampleCount", row.sampleCount))
      w.int("gpsPointCount", try requireCount(.favorites, "gpsPointCount", row.gpsPointCount))
      w.nullableInt64("distanceCm", try row.distanceCm.map { try requireInt64(.favorites, "distanceCm", $0) })
      w.int64("movingDurationMs", try requireTimestamp(.favorites, "movingDurationMs", row.movingDurationMs))
      w.int("avgSpeedCentiKmh", row.avgSpeedCentiKmh)
      w.int("maxSpeedCentiKmh", row.maxSpeedCentiKmh)
      w.int64("batteryUsedWhMilli", try requireInt64(.favorites, "batteryUsedWhMilli", row.batteryUsedWhMilli))
    }
  }

  static func boardConfigSchema(_ row: BoardConfigSchemaRow) throws -> String {
    try encode(.boardConfigSchemas) { w in
      w.string("schemaHash", try requireKey(.boardConfigSchemas, "schemaHash", row.schemaHash))
      w.string("rawXml", row.rawXml)
      w.int64("createdAt", try requireTimestamp(.boardConfigSchemas, "createdAt", row.createdAt))
    }
  }

  static func boardConfigRevision(_ row: BoardConfigRevisionRow) throws -> String {
    try encode(.boardConfigRevisions) { w in
      w.string("id", try requireKey(.boardConfigRevisions, "id", row.uuid))
      w.string("boardId", try requireKey(.boardConfigRevisions, "boardId", row.boardId))
      w.string("refloatVersion", row.refloatVersion)
      w.string("schemaHash", try requireKey(.boardConfigRevisions, "schemaHash", row.schemaHash))
      w.int64("packageSignature", try requireInt64(.boardConfigRevisions, "packageSignature", row.packageSignature))
      w.base64("rawConfig", row.rawConfig)
      w.string("source", row.source)
      w.string("changesJson", row.changesJson)
      w.nullableString(
        "tuneProfileId",
        try row.tuneProfileId.map { try requireKey(.boardConfigRevisions, "tuneProfileId", $0) }
      )
      w.int64("createdAt", try requireTimestamp(.boardConfigRevisions, "createdAt", row.createdAt))
    }
  }

  static func accessory(_ row: AccessoryRow) throws -> String {
    try encode(.accessories) { w in
      w.string("accessoryId", try requireKey(.accessories, "accessoryId", row.accessoryId))
      w.string("name", row.name)
      w.string("firmwareVersion", row.firmwareVersion)
      w.nullableInt("protocolVersion", row.protocolVersion)
      w.nullableString("deviceId", row.deviceId)
      w.string("capabilitiesJson", row.capabilitiesJson)
      w.int64("enrolledAt", try requireTimestamp(.accessories, "enrolledAt", row.enrolledAt))
      w.nullableInt64(
        "lastConnectedAt",
        try row.lastConnectedAt.map { try requireTimestamp(.accessories, "lastConnectedAt", $0) }
      )
      w.int64("updatedAt", try requireTimestamp(.accessories, "updatedAt", row.updatedAt))
    }
  }

  static func accessoryBrakeLight(_ row: AccessoryBrakeLightRow) throws -> String {
    try encode(.accessoryBrakeLight) { w in
      w.string("accessoryId", try requireKey(.accessoryBrakeLight, "accessoryId", row.accessoryId))
      w.string("capabilityId", try requireKey(.accessoryBrakeLight, "capabilityId", row.capabilityId))
      w.int("sensitivity", row.sensitivity)
      w.string("parked", row.parked)
      w.int64("updatedAt", try requireTimestamp(.accessoryBrakeLight, "updatedAt", row.updatedAt))
    }
  }

  static func accessoryCapabilitySettings(_ row: AccessoryCapabilitySettingsRow) throws -> String {
    try encode(.accessoryCapabilitySettings) { w in
      w.string("accessoryId", try requireKey(.accessoryCapabilitySettings, "accessoryId", row.accessoryId))
      w.string("capabilityId", try requireKey(.accessoryCapabilitySettings, "capabilityId", row.capabilityId))
      w.bool("enabled", row.enabled)
      try w.nullableDouble("samplingRateHz", row.samplingRateHz)
      w.int64("updatedAt", try requireTimestamp(.accessoryCapabilitySettings, "updatedAt", row.updatedAt))
    }
  }

  static func accessoryGroundClearance(_ row: AccessoryGroundClearanceRow) throws -> String {
    try encode(.accessoryGroundClearance) { w in
      w.string("accessoryId", try requireKey(.accessoryGroundClearance, "accessoryId", row.accessoryId))
      w.string("capabilityId", try requireKey(.accessoryGroundClearance, "capabilityId", row.capabilityId))
      try w.double("nearCm", row.nearCm)
      try w.double("farCm", row.farCm)
      w.string("direction", row.direction)
      w.int("strengthPercent", row.strengthPercent)
      w.int64("updatedAt", try requireTimestamp(.accessoryGroundClearance, "updatedAt", row.updatedAt))
    }
  }

  static func minuteChunk(_ table: SyncTable, _ row: SyncMinuteChunk, sendsBase: Bool) throws -> String {
    try encode(table) { w in
      w.string("boardId", try requireKey(table, "boardId", row.boardId))
      w.int64("minuteStartMs", try requireTimestamp(table, "minuteStartMs", row.minuteStartMs))
      w.int("codecVersion", row.codecVersion)
      w.int("sampleCount", try requireCount(table, "sampleCount", row.sampleCount))
      w.int64("firstAtMs", try requireTimestamp(table, "firstAtMs", row.firstAtMs))
      w.int64("lastAtMs", try requireTimestamp(table, "lastAtMs", row.lastAtMs))
      w.base64("payload", row.payload)
      w.int64("updatedAt", try requireTimestamp(table, "updatedAt", row.updatedAt))
      if sendsBase {
        w.nullableInt64("baseUpdatedAt", try row.baseUpdatedAt.map { try requireTimestamp(table, "baseUpdatedAt", $0) })
      }
    }
  }

  static func rideTrackPoint(_ row: RideTrackPointRow) throws -> String {
    try encode(.rideTrackPoints) { w in
      w.string("boardId", try requireKey(.rideTrackPoints, "boardId", row.boardId))
      w.int64("fixAtMs", try requireTimestamp(.rideTrackPoints, "fixAtMs", row.fixAtMs))
      w.int("latitudeE7", row.latitudeE7)
      w.int("longitudeE7", row.longitudeE7)
      w.nullableInt("accuracyCm", row.accuracyCm)
      w.nullableInt("gpsSpeedCentiMps", row.gpsSpeedCentiMps)
      w.nullableInt("bearingCentiDeg", row.bearingCentiDeg)
      w.nullableInt("altitudeCm", row.altitudeCm)
    }
  }

  static func telemetryMinuteBucket(_ row: TelemetryMinuteBucketRow) throws -> String {
    try encode(.telemetryMinuteBuckets) { w in
      w.string("boardId", try requireKey(.telemetryMinuteBuckets, "boardId", row.boardId))
      w.int64("bucketStartMs", try requireTimestamp(.telemetryMinuteBuckets, "bucketStartMs", row.bucketStartMs))
      w.int64("updatedAt", try requireTimestamp(.telemetryMinuteBuckets, "updatedAt", row.updatedAt))
      w.int("sampleCount", try requireCount(.telemetryMinuteBuckets, "sampleCount", row.sampleCount))
      w.int64("firstSampleAtMs", try requireTimestamp(.telemetryMinuteBuckets, "firstSampleAtMs", row.firstSampleAtMs))
      w.int64("lastSampleAtMs", try requireTimestamp(.telemetryMinuteBuckets, "lastSampleAtMs", row.lastSampleAtMs))
      w.int64("sumAbsSpeedCentiKmh", try requireInt64(.telemetryMinuteBuckets, "sumAbsSpeedCentiKmh", row.sumAbsSpeedCentiKmh))
      w.nullableInt(
        "movingSpeedSampleCount",
        try row.movingSpeedSampleCount.map { try requireCount(.telemetryMinuteBuckets, "movingSpeedSampleCount", $0) }
      )
      w.nullableInt64(
        "sumMovingAbsSpeedCentiKmh",
        try row.sumMovingAbsSpeedCentiKmh.map { try requireInt64(.telemetryMinuteBuckets, "sumMovingAbsSpeedCentiKmh", $0) }
      )
      w.int("maxAbsSpeedCentiKmh", row.maxAbsSpeedCentiKmh)
      w.nullableInt("minBatteryVoltageMv", row.minBatteryVoltageMv)
      w.int("maxMotorCurrentAbsMa", row.maxMotorCurrentAbsMa)
      w.int("maxBatteryCurrentAbsMa", row.maxBatteryCurrentAbsMa)
      w.int64("batteryUsedWhMilli", try requireInt64(.telemetryMinuteBuckets, "batteryUsedWhMilli", row.batteryUsedWhMilli))
      w.int64("batteryRegenWhMilli", try requireInt64(.telemetryMinuteBuckets, "batteryRegenWhMilli", row.batteryRegenWhMilli))
      w.int("maxDutyAbsPermille", row.maxDutyAbsPermille)
      w.nullableInt64(
        "firstOdometerCm",
        try row.firstOdometerCm.map { try requireInt64(.telemetryMinuteBuckets, "firstOdometerCm", $0) }
      )
      w.nullableInt64(
        "lastOdometerCm",
        try row.lastOdometerCm.map { try requireInt64(.telemetryMinuteBuckets, "lastOdometerCm", $0) }
      )
      w.int("gpsPointCount", try requireCount(.telemetryMinuteBuckets, "gpsPointCount", row.gpsPointCount))
      w.int("preciseGpsPointCount", try requireCount(.telemetryMinuteBuckets, "preciseGpsPointCount", row.preciseGpsPointCount))
      w.int64("gpsDistanceCm", try requireInt64(.telemetryMinuteBuckets, "gpsDistanceCm", row.gpsDistanceCm))
      w.nullableInt("maxGpsSpeedCentiMps", row.maxGpsSpeedCentiMps)
      w.nullableInt("maxTempMosfetDeciC", row.maxTempMosfetDeciC)
      w.nullableInt("maxTempMotorDeciC", row.maxTempMotorDeciC)
      w.nullableInt("firstLatitudeE7", row.firstLatitudeE7)
      w.nullableInt("firstLongitudeE7", row.firstLongitudeE7)
      w.nullableInt64(
        "firstMovingAtMs",
        try row.firstMovingAtMs.map { try requireTimestamp(.telemetryMinuteBuckets, "firstMovingAtMs", $0) }
      )
      w.nullableInt64(
        "lastMovingAtMs",
        try row.lastMovingAtMs.map { try requireTimestamp(.telemetryMinuteBuckets, "lastMovingAtMs", $0) }
      )
      w.nullableString("routePreview", row.routePreview)
    }
  }

  static func telemetryMarker(_ row: TelemetryMarkerRow) throws -> String {
    try encode(.telemetryMarkers) { w in
      w.int64("occurredAtMs", try requireTimestamp(.telemetryMarkers, "occurredAtMs", row.occurredAtMs))
      w.int64("elapsedRealtimeMs", try requireTimestamp(.telemetryMarkers, "elapsedRealtimeMs", row.elapsedRealtimeMs))
      w.string("type", try requireKey(.telemetryMarkers, "type", row.type))
      let boardId: String? = try row.boardId.flatMap { $0.isEmpty ? nil : try requireDerivedKey(.telemetryMarkers, "boardId", $0) }
      w.nullableString("boardId", boardId)
      w.nullableString("message", row.message)
      w.nullableInt64("gapMs", try row.gapMs.map { try requireTimestamp(.telemetryMarkers, "gapMs", $0) })
    }
  }

  static func diagnosticEvent(_ row: DiagnosticEventRow) throws -> String {
    try encode(.diagnosticEvents) { w in
      w.int64("occurredAtMs", try requireTimestamp(.diagnosticEvents, "occurredAtMs", row.occurredAtMs))
      w.int64("elapsedRealtimeMs", try requireTimestamp(.diagnosticEvents, "elapsedRealtimeMs", row.elapsedRealtimeMs))
      w.string("eventName", try requireKey(.diagnosticEvents, "eventName", row.eventName))
      w.nullableString(
        "operation",
        try row.operation.map { try requireDerivedKey(.diagnosticEvents, "operation", $0) }
      )
      w.nullableString(
        "phase",
        try row.phase.map { try requireDerivedKey(.diagnosticEvents, "phase", $0) }
      )
      let boardId: String? = try row.boardId.flatMap { $0.isEmpty ? nil : try requireDerivedKey(.diagnosticEvents, "boardId", $0) }
      w.nullableString("boardId", boardId)
      w.nullableString("message", row.message)
      w.string("propertiesJson", row.propertiesJson)
    }
  }

  static func vescFaultOccurrence(_ row: VescFaultOccurrenceRow) throws -> String {
    try encode(.vescFaultOccurrences) { w in
      w.string("id", try requireKey(.vescFaultOccurrences, "id", row.id))
      w.string("boardId", try requireKey(.vescFaultOccurrences, "boardId", row.boardId))
      w.int("code", row.code)
      w.int64("occurredAtMs", try requireTimestamp(.vescFaultOccurrences, "occurredAtMs", row.occurredAtMs))
      w.int64("lastObservedAtMs", try requireTimestamp(.vescFaultOccurrences, "lastObservedAtMs", row.lastObservedAtMs))
      w.nullableInt64(
        "clearedAtMs",
        try row.clearedAtMs.map { try requireTimestamp(.vescFaultOccurrences, "clearedAtMs", $0) }
      )
      w.bool("dismissed", row.dismissed)
      w.int64("updatedAt", try requireTimestamp(.vescFaultOccurrences, "updatedAt", row.updatedAt))
    }
  }

  static func vescFaultCapture(_ row: VescFaultCaptureRow) throws -> String {
    try encode(.vescFaultCaptures) { w in
      w.string("occurrenceId", try requireKey(.vescFaultCaptures, "occurrenceId", row.occurrenceId))
      w.string("boardId", try requireKey(.vescFaultCaptures, "boardId", row.boardId))
      w.int64("startedAtMs", try requireTimestamp(.vescFaultCaptures, "startedAtMs", row.startedAtMs))
      w.int64("openedAtMs", try requireTimestamp(.vescFaultCaptures, "openedAtMs", row.openedAtMs))
      w.int("sampleCount", try requireCount(.vescFaultCaptures, "sampleCount", row.sampleCount))
      w.int64("updatedAt", try requireTimestamp(.vescFaultCaptures, "updatedAt", row.updatedAt))
    }
  }

  static func vescFaultCaptureSample(_ row: VescFaultCaptureSampleRow) throws -> String {
    try encode(.vescFaultCaptureSamples) { w in
      w.string("occurrenceId", try requireKey(.vescFaultCaptureSamples, "occurrenceId", row.occurrenceId))
      w.int64("capturedAtMs", try requireTimestamp(.vescFaultCaptureSamples, "capturedAtMs", row.capturedAtMs))
      try w.nullableDouble("speed", row.speed)
      try w.nullableDouble("dutyCycle", row.dutyCycle)
      try w.nullableDouble("erpm", row.erpm)
      try w.nullableDouble("batteryVoltage", row.batteryVoltage)
      try w.nullableDouble("batteryCurrent", row.batteryCurrent)
      try w.nullableDouble("motorCurrent", row.motorCurrent)
      try w.nullableDouble("tempMosfet", row.tempMosfet)
      try w.nullableDouble("tempMotor", row.tempMotor)
      try w.nullableDouble("pitch", row.pitch)
      try w.nullableDouble("roll", row.roll)
      try w.nullableDouble("balancePitch", row.balancePitch)
      try w.nullableDouble("adc1", row.adc1)
      try w.nullableDouble("adc2", row.adc2)
      w.nullableInt("state", row.state)
    }
  }

  static func deleteAction(_ row: DeleteActionRow) throws -> String {
    try encode(.deleteActions) { w in
      let deletedAt = try requireTimestamp(.deleteActions, "deletedAt", row.deletedAt)
      switch row.target {
      case "appSetting":
        w.string("target", "appSetting")
        w.string("key", try requireKey(.deleteActions, "key", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "board":
        w.string("target", "board")
        w.string("id", try requireKey(.deleteActions, "id", row.boardId))
        w.int64("deletedAt", deletedAt)
      case "boardSetting":
        w.string("target", "boardSetting")
        w.string("boardId", try requireKey(.deleteActions, "boardId", row.boardId))
        w.string("key", try requireKey(.deleteActions, "key", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "boardWarning":
        w.string("target", "boardWarning")
        w.string("boardId", try requireKey(.deleteActions, "boardId", row.boardId))
        w.string("kind", try requireKey(.deleteActions, "kind", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "alert":
        w.string("target", "alert")
        w.string("boardId", try requireKey(.deleteActions, "boardId", row.boardId))
        w.string("id", try requireKey(.deleteActions, "id", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "tuneProfile":
        w.string("target", "tuneProfile")
        w.string("id", try requireKey(.deleteActions, "id", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "place":
        w.string("target", "place")
        w.string("id", try requireKey(.deleteActions, "id", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "favorite":
        w.string("target", "favorite")
        w.string("id", try requireKey(.deleteActions, "id", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "accessory":
        w.string("target", "accessory")
        w.string("accessoryId", try requireKey(.deleteActions, "accessoryId", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "accessoryGroundClearance":
        w.string("target", "accessoryGroundClearance")
        w.string("accessoryId", try requireKey(.deleteActions, "accessoryId", row.boardId))
        w.string("capabilityId", try requireKey(.deleteActions, "capabilityId", row.entityId))
        w.int64("deletedAt", deletedAt)
      case "telemetryRange":
        guard let scope = row.scope else {
          throw SyncProtocolException(table: .deleteActions, field: "scope", detail: "missing")
        }
        guard let rawStart = row.startMs else {
          throw SyncProtocolException(table: .deleteActions, field: "startMs", detail: "missing")
        }
        guard let rawEnd = row.endMs else {
          throw SyncProtocolException(table: .deleteActions, field: "endMs", detail: "missing")
        }
        let startMs = try requireTimestamp(.deleteActions, "startMs", rawStart)
        let endMs = try requireTimestamp(.deleteActions, "endMs", rawEnd)
        guard startMs <= endMs else {
          throw SyncProtocolException(table: .deleteActions, field: "startMs", detail: "startMs > endMs")
        }
        w.string("target", "telemetryRange")
        switch scope {
        case "board":
          w.string("scope", "board")
          w.string("boardId", try requireKey(.deleteActions, "boardId", row.boardId))
        case "unowned", "all":
          w.string("scope", scope)
        default:
          throw SyncProtocolException(table: .deleteActions, field: "scope", detail: "unknown scope \(scope)")
        }
        w.int64("startMs", startMs)
        w.int64("endMs", endMs)
        w.int64("deletedAt", deletedAt)
      default:
        throw SyncProtocolException(table: .deleteActions, field: "target", detail: "unknown target \(row.target)")
      }
    }
  }

  private static func encode(_ table: SyncTable, _ block: (SyncJsonWriter) throws -> Void) throws -> String {
    let writer = SyncJsonWriter(table: table)
    try block(writer)
    return writer.finish()
  }

  private static func requireKey(_ table: SyncTable, _ field: String, _ value: String?) throws -> String {
    guard let value, !value.isEmpty, value.utf16.count <= MAX_SYNC_KEY_LENGTH else {
      throw SyncProtocolException(table: table, field: field, detail: "invalid key length")
    }
    return value
  }

  private static func requireDerivedKey(_ table: SyncTable, _ field: String, _ value: String) throws -> String {
    guard value.utf16.count <= MAX_SYNC_KEY_LENGTH else {
      throw SyncProtocolException(table: table, field: field, detail: "key too long")
    }
    return value
  }

  private static func requireTimestamp(_ table: SyncTable, _ field: String, _ value: Int64) throws -> Int64 {
    guard value >= 0 && value <= MAX_SYNC_WIRE_MS else {
      throw SyncProtocolException(table: table, field: field, detail: "timestamp out of range")
    }
    return value
  }

  private static func requireInt64(_ table: SyncTable, _ field: String, _ value: Int64) throws -> Int64 {
    guard value >= -MAX_SYNC_WIRE_MS && value <= MAX_SYNC_WIRE_MS else {
      throw SyncProtocolException(table: table, field: field, detail: "int64 out of range")
    }
    return value
  }

  private static func requireCount(_ table: SyncTable, _ field: String, _ value: Int) throws -> Int {
    guard value >= 0 else {
      throw SyncProtocolException(table: table, field: field, detail: "negative count")
    }
    return value
  }
}
