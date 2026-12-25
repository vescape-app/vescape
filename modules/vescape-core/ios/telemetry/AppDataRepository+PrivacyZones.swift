import Foundation
import GRDB
import VescapeCore

extension AppDataRepository {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `getEnabledPrivacyZones`
  func getEnabledPrivacyZones() throws -> [PrivacyZone] {
    let pool = try VescapeDatabase.requirePool()
    return try pool.read { db in
      try Row.fetchAll(
        db,
        sql: """
          SELECT center_latitude_e7, center_longitude_e7, privacy_radius_meters
          FROM places WHERE privacy_zone_enabled = 1
          """
      ).map { row in
        PrivacyZone(
          centerLatitudeE7: Int(row["center_latitude_e7"] as Int64),
          centerLongitudeE7: Int(row["center_longitude_e7"] as Int64),
          privacyRadiusMeters: Int(row["privacy_radius_meters"] as Int64)
        )
      }
    }
  }
}
