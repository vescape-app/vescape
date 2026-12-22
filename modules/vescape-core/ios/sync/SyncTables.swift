import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `MAX_SYNC_BATCH_ROWS`
let MAX_SYNC_BATCH_ROWS = 1_000

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `MAX_SYNC_BATCH_BYTES`
let MAX_SYNC_BATCH_BYTES = 1024 * 1024

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `MAX_SYNC_KEY_LENGTH`
let MAX_SYNC_KEY_LENGTH = 128

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `MAX_SYNC_WIRE_MS`
let MAX_SYNC_WIRE_MS: Int64 = 9_007_199_254_740_991

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `SyncTier`
enum SyncTier: Int, CaseIterable, Hashable, Sendable {
  case core = 0
  case rides
  case places

  var wire: String {
    switch self {
    case .core: return "core"
    case .rides: return "rides"
    case .places: return "places"
    }
  }

  var actionCursorName: String {
    switch self {
    case .core: return "sync_actions"
    case .rides: return "sync_actions_rides"
    case .places: return "sync_actions_places"
    }
  }

  static let all: Set<SyncTier> = Set(allCases)
  static let byWire: [String: SyncTier] = Dictionary(uniqueKeysWithValues: allCases.map { ($0.wire, $0) })
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `SyncDeleteScope`
/// @parity /modules/vescape-core/src/index.ts `SyncDeleteScope`
enum SyncDeleteScope: String, Sendable {
  case rides
  case places
  case all

  var tiers: Set<SyncTier> {
    switch self {
    case .rides: return [.rides]
    case .places: return [.places]
    case .all: return SyncTier.all
    }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `RIDES_SYNC_ACTION_TARGETS`
let RIDES_SYNC_ACTION_TARGETS = ["favorite", "telemetryRange"]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `PLACES_SYNC_ACTION_TARGETS`
let PLACES_SYNC_ACTION_TARGETS = ["place"]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `CORE_SYNC_ACTION_TARGETS`
let CORE_SYNC_ACTION_TARGETS = [
  "appSetting", "board", "boardSetting", "boardWarning", "alert", "tuneProfile", "accessory", "accessoryGroundClearance",
]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `SYNC_ACTION_TARGETS`
let SYNC_ACTION_TARGETS = CORE_SYNC_ACTION_TARGETS + RIDES_SYNC_ACTION_TARGETS + PLACES_SYNC_ACTION_TARGETS

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `syncActionTier`
func syncActionTier(_ target: String) -> SyncTier {
  if RIDES_SYNC_ACTION_TARGETS.contains(target) { return .rides }
  if PLACES_SYNC_ACTION_TARGETS.contains(target) { return .places }
  return .core
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `SyncTable`
enum SyncTable: Int, CaseIterable, Hashable, Sendable {
  case appSettings = 0
  case boards
  case boardSettings
  case boardWarnings
  case alerts
  case tuneProfiles
  case places
  case favorites
  case boardConfigSchemas
  case boardConfigRevisions
  case accessories
  case accessoryBrakeLight
  case accessoryCapabilitySettings
  case accessoryGroundClearance
  case telemetryChunks
  case rideTrackChunks
  case rideTrackPoints
  case telemetryMinuteBuckets
  case telemetryMarkers
  case diagnosticEvents
  case vescFaultOccurrences
  case vescFaultCaptures
  case vescFaultCaptureSamples
  case deleteActions

  var wire: String {
    switch self {
    case .appSettings: return "appSettings"
    case .boards: return "boards"
    case .boardSettings: return "boardSettings"
    case .boardWarnings: return "boardWarnings"
    case .alerts: return "alerts"
    case .tuneProfiles: return "tuneProfiles"
    case .places: return "places"
    case .favorites: return "favorites"
    case .boardConfigSchemas: return "boardConfigSchemas"
    case .boardConfigRevisions: return "boardConfigRevisions"
    case .accessories: return "accessories"
    case .accessoryBrakeLight: return "accessoryBrakeLight"
    case .accessoryCapabilitySettings: return "accessoryCapabilitySettings"
    case .accessoryGroundClearance: return "accessoryGroundClearance"
    case .telemetryChunks: return "telemetryChunks"
    case .rideTrackChunks: return "rideTrackChunks"
    case .rideTrackPoints: return "rideTrackPoints"
    case .telemetryMinuteBuckets: return "telemetryMinuteBuckets"
    case .telemetryMarkers: return "telemetryMarkers"
    case .diagnosticEvents: return "diagnosticEvents"
    case .vescFaultOccurrences: return "vescFaultOccurrences"
    case .vescFaultCaptures: return "vescFaultCaptures"
    case .vescFaultCaptureSamples: return "vescFaultCaptureSamples"
    case .deleteActions: return "deleteActions"
    }
  }

  var cursorName: String {
    switch self {
    case .appSettings: return "app_settings"
    case .boards: return "boards"
    case .boardSettings: return "board_settings"
    case .boardWarnings: return "board_warnings"
    case .alerts: return "alerts"
    case .tuneProfiles: return "tune_profiles"
    case .places: return "places"
    case .favorites: return "favorites"
    case .boardConfigSchemas: return "board_config_schemas"
    case .boardConfigRevisions: return "board_config_revisions"
    case .accessories: return "accessories"
    case .accessoryBrakeLight: return "accessory_brake_light"
    case .accessoryCapabilitySettings: return "accessory_capability_settings"
    case .accessoryGroundClearance: return "accessory_ground_clearance"
    case .telemetryChunks: return "telemetry_chunks"
    case .rideTrackChunks: return "ride_track_chunks"
    case .rideTrackPoints: return "ride_track_points"
    case .telemetryMinuteBuckets: return "telemetry_minute_buckets"
    case .telemetryMarkers: return "telemetry_markers"
    case .diagnosticEvents: return "diagnostic_events"
    case .vescFaultOccurrences: return "vesc_fault_occurrences"
    case .vescFaultCaptures: return "vesc_fault_captures"
    case .vescFaultCaptureSamples: return "vesc_fault_capture_samples"
    case .deleteActions: return "sync_actions"
    }
  }

  var tier: SyncTier {
    switch self {
    case .places:
      return .places
    case .favorites, .telemetryChunks, .rideTrackChunks, .rideTrackPoints, .telemetryMinuteBuckets,
      .telemetryMarkers, .diagnosticEvents, .vescFaultOccurrences, .vescFaultCaptures, .vescFaultCaptureSamples:
      return .rides
    case .appSettings, .boards, .boardSettings, .boardWarnings, .alerts, .tuneProfiles, .boardConfigSchemas,
      .boardConfigRevisions, .accessories, .accessoryBrakeLight, .accessoryCapabilitySettings,
      .accessoryGroundClearance, .deleteActions:
      return .core
    }
  }

  static let byWire: [String: SyncTable] = Dictionary(uniqueKeysWithValues: allCases.map { ($0.wire, $0) })
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncTables.kt `SyncProtocolException`
struct SyncProtocolException: Error, Equatable {
  let table: SyncTable
  let field: String
  let detail: String
}
