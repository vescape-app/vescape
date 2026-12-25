import VescapeCore

extension AppDataRepository {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `getEnabledPrivacyZones`
  func getEnabledPrivacyZones() throws -> [PrivacyZone] {
    try VescapeDatabase.requirePool().read { try enabledPrivacyZones($0) }
  }
}
