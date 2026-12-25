package expo.modules.vescapecore.telemetry

import app.vescape.core.location.PrivacyZone
import expo.modules.vescapecore.database.PlaceEntity
import expo.modules.vescapecore.database.VescapeDao

/** @parity /modules/vescape-core/ios/telemetry/PrivacyZonePersistence.swift `enabledPrivacyZones` */
internal suspend fun VescapeDao.enabledPrivacyZones(): List<PrivacyZone> = getEnabledPrivacyPlaces().map { it.toPrivacyZone() }

internal fun PlaceEntity.toPrivacyZone() = PrivacyZone(
  centerLatitudeE7 = centerLatitudeE7,
  centerLongitudeE7 = centerLongitudeE7,
  privacyRadiusMeters = privacyRadiusMeters,
)
