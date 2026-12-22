package expo.modules.vescapecore.telemetry

import android.content.Context
import expo.modules.vescapecore.alerts.AlertTestSession
import expo.modules.vescapecore.navigation.NavigationController
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.watch.WATCH_SOURCE_SETTING_KEYS

/**
 * @parity /modules/vescape-core/ios/telemetry/SettingChangeRouter.swift
 */
internal object SettingChangeRouter {
  /**
   * @parity /modules/vescape-core/ios/telemetry/SettingChangeRouter.swift `telemetrySettingKeys`
   * @platform-diff Android also fans out Wear OS auto-launch, watch source keys, audioSource, and foreground service auto-close keys here while routing liveHistoryLimit directly.
   */
  val TELEMETRY_SETTING_KEYS: Set<String> = setOf(
    "movingSpeedThresholdKmh",
    "avgSpeedCutoffKmh",
    "movingAvgSpeedThresholdKmh",
    "socEstimateWindowSeconds",
    "telemetryPollRateHz",
    "wearAutoLaunchOnConnect",
    "boardWarningsEnabled",
    "vescFaultCollectionEnabled",
    "connectionSoundsEnabled",
    "soundPack",
    "audioSource",
    "voice",
    "voiceLevel",
    "speedScaledVolumeEnabled",
    "speedScaledVolumeMinPercent",
    "speedScaledVolumeMinSpeedKmh",
    "speedScaledVolumeMaxSpeedKmh",
    "weatherRainAlertLevel",
    "weatherWindAlertLevel",
    "temperatureUnit",
    "autoCloseEnabled",
    "autoCloseDelayMinutes",
  ) + WATCH_SOURCE_SETTING_KEYS

  suspend fun updateSetting(
    context: Context,
    key: String,
    value: Any?,
    alertTest: AlertTestSession = AlertTestSession.shared,
  ) {
    val appCtx = context.applicationContext
    val repository = AppDataRepository.get(appCtx)
    repository.updateSetting(key, value)

    if (key == "navigationRerouteDistanceMeters") {
      NavigationController.get(appCtx).reloadRerouteDistance()
    }
    if (key == "distanceUnit") {
      BoardSessionHost.reloadAlertRules(appCtx)
      val units = repository.getTypedSettings().distanceUnit
      alertTest.setDistanceUnit(units)
    }
    if (key == "temperatureUnit") {
      val unit = repository.getTypedSettings().temperatureUnit
      alertTest.setTemperatureUnit(unit)
    }
    if (key == "liveHistoryLimit") {
      BoardSessionHost.setLiveHistoryLimit(value as? Number)
    }
    MaintenanceRunner.onSettingChanged(key)
    if (key in TELEMETRY_SETTING_KEYS) {
      BoardSessionHost.reloadTelemetrySettings(appCtx)
    }
  }
}
