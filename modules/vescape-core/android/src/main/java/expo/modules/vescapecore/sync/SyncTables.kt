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
 * @parity /modules/vescape-core/ios/sync/SyncTables.swift `SyncTier`
 */
enum class SyncTier(val wire: String, val actionCursorName: String) {
  CORE("core", "sync_actions"),
  RIDES("rides", "sync_actions_rides"),
  PLACES("places", "sync_actions_places"),
  ;

  companion object {
    val ALL: Set<SyncTier> = entries.toSet()
    val byWire: Map<String, SyncTier> = entries.associateBy { it.wire }
  }
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncTables.swift `SyncDeleteScope`
 * @parity /modules/vescape-core/src/index.ts `SyncDeleteScope`
 */
enum class SyncDeleteScope(val wire: String, val tiers: Set<SyncTier>) {
  RIDES("rides", setOf(SyncTier.RIDES)),
  PLACES("places", setOf(SyncTier.PLACES)),
  ALL("all", SyncTier.ALL),
  ;

  companion object {
    val byWire: Map<String, SyncDeleteScope> = entries.associateBy { it.wire }
  }
}

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `RIDES_SYNC_ACTION_TARGETS`
internal val RIDES_SYNC_ACTION_TARGETS = listOf("favorite", "telemetryRange")

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `PLACES_SYNC_ACTION_TARGETS`
internal val PLACES_SYNC_ACTION_TARGETS = listOf("place")

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `CORE_SYNC_ACTION_TARGETS`
internal val CORE_SYNC_ACTION_TARGETS = listOf(
  "appSetting", "board", "boardSetting", "boardWarning", "alert", "tuneProfile", "accessory", "accessoryGroundClearance",
)

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `SYNC_ACTION_TARGETS`
internal val SYNC_ACTION_TARGETS = CORE_SYNC_ACTION_TARGETS + RIDES_SYNC_ACTION_TARGETS + PLACES_SYNC_ACTION_TARGETS

// @parity /modules/vescape-core/ios/sync/SyncTables.swift `syncActionTier`
internal fun syncActionTier(target: String): SyncTier = when (target) {
  in RIDES_SYNC_ACTION_TARGETS -> SyncTier.RIDES
  in PLACES_SYNC_ACTION_TARGETS -> SyncTier.PLACES
  else -> SyncTier.CORE
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncTables.swift `SyncTable`
 */
enum class SyncTable(val wire: String, val cursorName: String, val tier: SyncTier) {
  APP_SETTINGS("appSettings", "app_settings", SyncTier.CORE),
  BOARDS("boards", "boards", SyncTier.CORE),
  BOARD_SETTINGS("boardSettings", "board_settings", SyncTier.CORE),
  BOARD_WARNINGS("boardWarnings", "board_warnings", SyncTier.CORE),
  ALERTS("alerts", "alerts", SyncTier.CORE),
  TUNE_PROFILES("tuneProfiles", "tune_profiles", SyncTier.CORE),
  PLACES("places", "places", SyncTier.PLACES),
  FAVORITES("favorites", "favorites", SyncTier.RIDES),
  BOARD_CONFIG_SCHEMAS("boardConfigSchemas", "board_config_schemas", SyncTier.CORE),
  BOARD_CONFIG_REVISIONS("boardConfigRevisions", "board_config_revisions", SyncTier.CORE),
  ACCESSORIES("accessories", "accessories", SyncTier.CORE),
  ACCESSORY_BRAKE_LIGHT("accessoryBrakeLight", "accessory_brake_light", SyncTier.CORE),
  ACCESSORY_CAPABILITY_SETTINGS("accessoryCapabilitySettings", "accessory_capability_settings", SyncTier.CORE),
  ACCESSORY_GROUND_CLEARANCE("accessoryGroundClearance", "accessory_ground_clearance", SyncTier.CORE),
  TELEMETRY_CHUNKS("telemetryChunks", "telemetry_chunks", SyncTier.RIDES),
  RIDE_TRACK_CHUNKS("rideTrackChunks", "ride_track_chunks", SyncTier.RIDES),
  RIDE_TRACK_POINTS("rideTrackPoints", "ride_track_points", SyncTier.RIDES),
  TELEMETRY_MINUTE_BUCKETS("telemetryMinuteBuckets", "telemetry_minute_buckets", SyncTier.RIDES),
  TELEMETRY_MARKERS("telemetryMarkers", "telemetry_markers", SyncTier.RIDES),
  DIAGNOSTIC_EVENTS("diagnosticEvents", "diagnostic_events", SyncTier.RIDES),
  VESC_FAULT_OCCURRENCES("vescFaultOccurrences", "vesc_fault_occurrences", SyncTier.RIDES),
  VESC_FAULT_CAPTURES("vescFaultCaptures", "vesc_fault_captures", SyncTier.RIDES),
  VESC_FAULT_CAPTURE_SAMPLES("vescFaultCaptureSamples", "vesc_fault_capture_samples", SyncTier.RIDES),
  DELETE_ACTIONS("deleteActions", "sync_actions", SyncTier.CORE),
  ;

  companion object {
    val byWire: Map<String, SyncTable> = entries.associateBy { it.wire }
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
