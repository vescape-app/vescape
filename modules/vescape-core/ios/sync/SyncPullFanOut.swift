import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPullFanOut.kt
enum SyncPullFanOut {
  private static let rerouteDistanceKey = "navigationRerouteDistanceMeters"

  private static let boardDataTables: Set<SyncTable> = [.boards, .boardSettings, .alerts]

  private static let historyTables: Set<SyncTable> = [
    .telemetryChunks,
    .rideTrackChunks,
    .rideTrackPoints,
    .telemetryMinuteBuckets,
    .telemetryMarkers,
    .favorites,
  ]

  static func scopes(_ tables: Set<SyncTable>) -> Set<AppDataScope> {
    Set(tables.compactMap(scope))
  }

  static func historyChanged(_ tables: Set<SyncTable>) -> Bool {
    !tables.isDisjoint(with: historyTables)
  }

  private static func scope(_ table: SyncTable) -> AppDataScope? {
    switch table {
    case .appSettings: return .settings
    case .boards, .boardSettings: return .boards
    case .alerts: return .alerts
    case .tuneProfiles: return .tuneProfiles
    case .places: return .places
    case .accessories, .accessoryBrakeLight, .accessoryCapabilitySettings, .accessoryGroundClearance: return .accessories
    case .boardWarnings: return .boardWarnings
    case .vescFaultOccurrences, .vescFaultCaptures, .vescFaultCaptureSamples: return .vescFaults
    case .boardConfigSchemas, .boardConfigRevisions: return .boardConfigRevisions
    case .favorites, .telemetryChunks, .rideTrackChunks, .rideTrackPoints, .telemetryMinuteBuckets, .telemetryMarkers,
         .diagnosticEvents, .deleteActions:
      return nil
    }
  }

  static func apply(_ result: SyncPullResult) async {
    let tables = result.mutatedTables
    let settingsChanged = tables.contains(.appSettings)
    let boardDataChanged = !tables.isDisjoint(with: boardDataTables)
    if settingsChanged || boardDataChanged {
      await MainActor.run {
        let session = BoardSessionController.shared
        if settingsChanged {
          session.reloadTelemetrySettings()
          session.reloadWatchSettings()
        }
        session.reloadAlertRules()
        if boardDataChanged {
          session.reloadBoardDataForActiveBoard()
          session.connects.linkedBoardsChanged()
        }
      }
    }
    if settingsChanged {
      if result.mutatedSettingKeys.contains(rerouteDistanceKey) {
        NavigationController.shared.reloadRerouteDistance()
      }
      if result.mutatedSettingKeys.contains(where: { $0.hasPrefix(externalBatteryKeyPrefix) }) {
        ExternalBatterySessionController.shared.load()
      }
      for key in result.mutatedSettingKeys { MaintenanceRunner.shared.onSettingChanged(key) }
    }
    if tables.contains(.places) {
      do { try BoardSessionController.reloadPrivacyZonesIntoRecorder() }
      catch { RecordingStorageFailure.reportRead(operation: "privacy_zones_reload", error: error) }
    }
    if tables.contains(.telemetryChunks) || tables.contains(.rideTrackChunks) {
      do { try MaintenanceRunner.shared.invalidateRideSummaries() }
      catch { RecordingStorageFailure.reportRead(operation: "ride_summaries_invalidate", error: error) }
    }
    if historyChanged(tables) {
      MaintenanceRunner.shared.notifyHistoryChanged()
    }
    for scope in scopes(tables) { AppDataRepository.notifyDataChanged(scope, triggerSync: false) }
  }
}
