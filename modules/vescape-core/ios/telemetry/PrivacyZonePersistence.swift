import GRDB
import VescapeCore

struct PersistedPlace: Codable, FetchableRecord, PersistableRecord {
  static let databaseTableName = "places"
  let id: String
  let preset: String
  let name: String
  let icon: String
  let centerLatitudeE7: Int64
  let centerLongitudeE7: Int64
  let privacyZoneEnabled: Bool
  let privacyRadiusMeters: Int64
  let createdAt: Int64
  let updatedAt: Int64

  enum CodingKeys: String, CodingKey {
    case id, preset, name, icon
    case centerLatitudeE7 = "center_latitude_e7"
    case centerLongitudeE7 = "center_longitude_e7"
    case privacyZoneEnabled = "privacy_zone_enabled"
    case privacyRadiusMeters = "privacy_radius_meters"
    case createdAt = "created_at"
    case updatedAt = "updated_at"
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/PrivacyZonePersistence.kt `enabledPrivacyZones`
func enabledPrivacyZones(_ db: Database) throws -> [PrivacyZone] {
  try PersistedPlace.filter(Column("privacy_zone_enabled") == true).fetchAll(db).map {
    PrivacyZone(
      centerLatitudeE7: Int($0.centerLatitudeE7), centerLongitudeE7: Int($0.centerLongitudeE7),
      privacyRadiusMeters: Int($0.privacyRadiusMeters))
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt
struct PrivacyZonePersistence {
  let writer: any DatabaseWriter

  func places(privacyEnabledOnly: Bool = false) throws -> [PersistedPlace] {
    try writer.read { db in
      var request = PersistedPlace.order(Column("created_at").asc)
      if privacyEnabledOnly { request = request.filter(Column("privacy_zone_enabled") == true) }
      return try request.fetchAll(db)
    }
  }

  func save(_ place: PersistedPlace) throws {
    try writer.write { db in try place.save(db) }
  }

  func delete(id: String) throws {
    try writer.write { db in
      if try PersistedPlace.deleteOne(db, key: id) { try SyncActionLog.record(db, .place(id: id)) }
    }
  }
}
