import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/SettingChangeRouter.kt
enum SettingChangeRouter {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/SettingChangeRouter.kt `TELEMETRY_SETTING_KEYS`
  /// @platform-diff iOS reloads `distanceUnit` and `liveHistoryLimit` through `reloadTelemetrySettings` and omits Android-only audio/watch/auto-close keys.
  static let telemetrySettingKeys: Set<String> = [
    "distanceUnit",
    "temperatureUnit",
    "liveHistoryLimit",
    "movingSpeedThresholdKmh",
    "avgSpeedCutoffKmh",
    "movingAvgSpeedThresholdKmh",
    "socEstimateWindowSeconds",
    "telemetryPollRateHz",
    "boardWarningsEnabled",
    "vescFaultCollectionEnabled",
    "connectionSoundsEnabled",
    "soundPack",
    "voice",
    "voiceLevel",
    "speedScaledVolumeEnabled",
    "speedScaledVolumeMinPercent",
    "speedScaledVolumeMinSpeedKmh",
    "speedScaledVolumeMaxSpeedKmh",
    "weatherRainAlertLevel",
    "weatherWindAlertLevel",
  ]

  static func updateSetting(
    key: String,
    rawValue: Any?,
    appData: AppDataRepository = .shared,
    coordinator: BoardSessionController = .shared,
    alertTest: AlertTestSession = .shared
  ) throws {
    try RecordingStorageFailure.requireAvailable()
    try appData.updateSetting(key, rawValue: rawValue)

    if key == "selectedBoardId" {
      onMain { coordinator.connects.boardSelected(rawValue as? String) }
    }
    if key == "autoConnect", let enabled = rawValue as? Bool {
      onMain { if enabled { coordinator.connects.launch() } else { coordinator.connects.disallow(.launch) } }
    }
    if telemetrySettingKeys.contains(key) {
      onMain { coordinator.reloadTelemetrySettings() }
    }
    if key == "navigationRerouteDistanceMeters" {
      NavigationController.shared.reloadRerouteDistance()
    }
    if key == "distanceUnit" {
      onMain { coordinator.reloadAlertRules() }
      alertTest.setDistanceUnit((try appData.getSettings())["distanceUnit"] as? String ?? "km")
    }
    if key == "temperatureUnit" {
      alertTest.setTemperatureUnit((try appData.getSettings())["temperatureUnit"] as? String ?? "celsius")
    }
    MaintenanceRunner.shared.onSettingChanged(key)
    if watchSourceSettingKeys.contains(key) {
      onMain { coordinator.reloadWatchSettings() }
    }
    if standaloneColdStateSettingKeys.contains(key) {
      onMain { coordinator.pushStandaloneColdState() }
    }
  }
}
