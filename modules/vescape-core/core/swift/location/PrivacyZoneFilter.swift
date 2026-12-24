import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/location/PrivacyZoneFilter.kt `PrivacyZone`
public struct PrivacyZone: Equatable, Sendable {
  public let centerLatitudeE7: Int
  public let centerLongitudeE7: Int
  public let privacyRadiusMeters: Int

  public init(centerLatitudeE7: Int, centerLongitudeE7: Int, privacyRadiusMeters: Int) {
    self.centerLatitudeE7 = centerLatitudeE7
    self.centerLongitudeE7 = centerLongitudeE7
    self.privacyRadiusMeters = privacyRadiusMeters
  }
}

private let METERS_PER_E7_LATITUDE = 0.0111319

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/location/PrivacyZoneFilter.kt
public func isInsideAnyPrivacyZone(
  latitudeE7: Int,
  longitudeE7: Int,
  zones: [PrivacyZone]
) -> Bool {
  zones.contains { isInsidePrivacyZone(latitudeE7: latitudeE7, longitudeE7: longitudeE7, zone: $0) }
}

public func isInsidePrivacyZone(
  latitudeE7: Int,
  longitudeE7: Int,
  zone: PrivacyZone
) -> Bool {
  let dLatM = (Double(latitudeE7) - Double(zone.centerLatitudeE7)) * METERS_PER_E7_LATITUDE
  let cosLat = cos(Double(latitudeE7) / 1e7 * .pi / 180.0)
  let dLonM = (Double(longitudeE7) - Double(zone.centerLongitudeE7)) * METERS_PER_E7_LATITUDE * cosLat
  let distSq = dLatM * dLatM + dLonM * dLonM
  let radiusSq = Double(zone.privacyRadiusMeters) * Double(zone.privacyRadiusMeters)
  return distSq <= radiusSq
}
