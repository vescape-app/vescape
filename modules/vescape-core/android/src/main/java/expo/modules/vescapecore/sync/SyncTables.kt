package expo.modules.vescapecore.sync

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `MAX_SYNC_BATCH_ROWS`
internal const val MAX_SYNC_BATCH_ROWS = 1_000

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `MAX_SYNC_BATCH_BYTES`
internal const val MAX_SYNC_BATCH_BYTES = 1024 * 1024

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `MAX_SYNC_KEY_LENGTH`
internal const val MAX_SYNC_KEY_LENGTH = 128

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `MAX_SYNC_WIRE_MS`
internal const val MAX_SYNC_WIRE_MS = 9_007_199_254_740_991L

/**
 * @parity /modules/vescape-core/ios/sync/SyncTables.swift `SyncTable`
 */
enum class SyncTable(val wire: String, val cursorName: String) {
  APP_SETTINGS("appSettings", "app_settings"),
  BOARDS("boards", "boards"),
  BOARD_SETTINGS("boardSettings", "board_settings"),
  BOARD_WARNINGS("boardWarnings", "board_warnings"),
  ALERTS("alerts", "alerts"),
  TUNE_PROFILES("tuneProfiles", "tune_profiles"),
  PRIVACY_ZONES("privacyZones", "privacy_zones"),
  FAVORITES("favorites", "favorites"),
  BOARD_CONFIG_SCHEMAS("boardConfigSchemas", "board_config_schemas"),
  BOARD_CONFIG_REVISIONS("boardConfigRevisions", "board_config_revisions"),
  ACCESSORIES("accessories", "accessories"),
  ACCESSORY_BRAKE_LIGHT("accessoryBrakeLight", "accessory_brake_light"),
  ACCESSORY_CAPABILITY_SETTINGS("accessoryCapabilitySettings", "accessory_capability_settings"),
  ACCESSORY_GROUND_CLEARANCE("accessoryGroundClearance", "accessory_ground_clearance"),
  TELEMETRY_CHUNKS("telemetryChunks", "telemetry_chunks"),
  RIDE_TRACK_POINTS("rideTrackPoints", "ride_track_points"),
  TELEMETRY_MINUTE_BUCKETS("telemetryMinuteBuckets", "telemetry_minute_buckets"),
  TELEMETRY_MARKERS("telemetryMarkers", "telemetry_markers"),
  DIAGNOSTIC_EVENTS("diagnosticEvents", "diagnostic_events"),
  VESC_FAULT_OCCURRENCES("vescFaultOccurrences", "vesc_fault_occurrences"),
  VESC_FAULT_CAPTURES("vescFaultCaptures", "vesc_fault_captures"),
  VESC_FAULT_CAPTURE_SAMPLES("vescFaultCaptureSamples", "vesc_fault_capture_samples"),
  DELETE_ACTIONS("deleteActions", "sync_actions"),
  ;

  companion object {
    val byWire: Map<String, SyncTable> = entries.associateBy { it.wire }

    val entityTables: List<SyncTable> = listOf(
      APP_SETTINGS,
      BOARDS,
      BOARD_SETTINGS,
      BOARD_WARNINGS,
      ALERTS,
      TUNE_PROFILES,
      PRIVACY_ZONES,
      FAVORITES,
      BOARD_CONFIG_SCHEMAS,
      BOARD_CONFIG_REVISIONS,
      ACCESSORIES,
      ACCESSORY_BRAKE_LIGHT,
      ACCESSORY_CAPABILITY_SETTINGS,
      ACCESSORY_GROUND_CLEARANCE,
      VESC_FAULT_OCCURRENCES,
      VESC_FAULT_CAPTURES,
      VESC_FAULT_CAPTURE_SAMPLES,
      DELETE_ACTIONS,
    )
  }
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncTables.swift `SyncProtocolException`
 */
class SyncProtocolException(
  val table: SyncTable,
  val field: String,
  detail: String,
) : RuntimeException("${table.wire}.$field: $detail")
