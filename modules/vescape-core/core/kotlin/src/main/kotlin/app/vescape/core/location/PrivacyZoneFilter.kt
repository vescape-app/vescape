package app.vescape.core.location

import kotlin.math.cos

private const val METERS_PER_E7_LATITUDE = 0.0111319

// @parity /modules/vescape-core/core/swift/location/PrivacyZoneFilter.swift `PrivacyZone`
data class PrivacyZone(
  val centerLatitudeE7: Int,
  val centerLongitudeE7: Int,
  val privacyRadiusMeters: Int,
)

// @parity /modules/vescape-core/core/swift/location/PrivacyZoneFilter.swift
fun isInsideAnyPrivacyZone(
  latitudeE7: Int,
  longitudeE7: Int,
  zones: List<PrivacyZone>,
): Boolean = zones.any { isInsidePrivacyZone(latitudeE7, longitudeE7, it) }

fun isInsidePrivacyZone(
  latitudeE7: Int,
  longitudeE7: Int,
  zone: PrivacyZone,
): Boolean {
  val dLatM = (latitudeE7 - zone.centerLatitudeE7).toDouble() * METERS_PER_E7_LATITUDE
  val cosLat = cos(Math.toRadians(latitudeE7 / 1e7))
  val dLonM = (longitudeE7 - zone.centerLongitudeE7).toDouble() * METERS_PER_E7_LATITUDE * cosLat
  val distSq = dLatM * dLatM + dLonM * dLonM
  val radiusSq = zone.privacyRadiusMeters.toDouble() * zone.privacyRadiusMeters.toDouble()
  return distSq <= radiusSq
}
