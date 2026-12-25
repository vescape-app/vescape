package expo.modules.vescapecore.telemetry

import android.content.Context
import app.vescape.core.connection.BoardConnectOrigin
import expo.modules.vescapecore.alerts.AlertTestSession
import expo.modules.vescapecore.navigation.NavigationController
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.watch.STANDALONE_COLD_STATE_SETTING_KEYS
import expo.modules.vescapecore.watch.WATCH_SOURCE_SETTING_KEYS
import expo.modules.vescapecore.watch.WatchStandaloneConfigPusher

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

    when {
      key == "selectedBoardId" -> BoardConnects.get(appCtx).boardSelected(value as? String)
      key == "autoConnect" && value == true -> BoardConnects.get(appCtx).launch()
      key == "autoConnect" && value == false -> BoardConnects.get(appCtx).disallow(BoardConnectOrigin.Launch)
      key == "companionPresenceEnabled" && value == false ->
        BoardConnects.get(appCtx).disallow(BoardConnectOrigin.AutoStart)
    }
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
    if (key in STANDALONE_COLD_STATE_SETTING_KEYS) {
      WatchStandaloneConfigPusher.push(appCtx)
    }
  }
}
