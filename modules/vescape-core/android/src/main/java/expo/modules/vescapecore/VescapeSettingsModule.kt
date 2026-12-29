package expo.modules.vescapecore

import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.breakers.BreakerCoordinator
import expo.modules.vescapecore.connection.BoardSessionLaunch
import expo.modules.vescapecore.location.LegalModeService
import expo.modules.vescapecore.location.LegalPolicyCoordinator
import expo.modules.vescapecore.navigation.NavigationController
import expo.modules.vescapecore.navigation.NavigationTargetService
import expo.modules.vescapecore.runtime.FrontendOwner
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.serviceconfig.ServiceConfigCoordinator
import expo.modules.vescapecore.telemetry.AlertPresetPersistence
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.SettingChangeRouter
import expo.modules.vescapecore.watch.WatchLastBatteryPusher
import expo.modules.vescapecore.weather.WeatherAlertLevel
import expo.modules.vescapecore.weather.WeatherCoordinator

/**
 * @parity /modules/vescape-core/ios/VescapeSettingsModule.swift
 */
class VescapeSettingsModule : VescapeModuleBase() {
  private var appStatusUnsub: (() -> Unit)? = null
  private var breakersUnsub: (() -> Unit)? = null
  private var serviceConfigUnsub: (() -> Unit)? = null
  private var legalPoliciesUnsub: (() -> Unit)? = null
  private var weatherUnsub: (() -> Unit)? = null
  private val legalModeService by lazy { LegalModeService(appCtx) }

  override fun definition() = ModuleDefinition {
    Name("VescapeSettings")

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeSettingsEvents`
    observeEvents(*SETTINGS_EVENTS) { event ->
      when (event) {
        "onAppStatus" -> sendEvent("onAppStatus", mapOf("status" to AppStatusCoordinator.get(context).current?.toMap()))
        "onBreakers" -> sendEvent("onBreakers", BreakerCoordinator.get(context).current.toMap())
        "onServiceConfig" -> sendEvent("onServiceConfig", mapOf("config" to ServiceConfigCoordinator.get(context).current.toMap()))
        "onLegalPolicies" -> sendEvent(
          "onLegalPolicies",
          mapOf("json" to LegalPolicyCoordinator.get(context).current.json),
        )
        "onNavigation" -> sendEvent(
          "onNavigation",
          mapOf(
            "navigation" to NavigationController.get(context).current?.toMap(),
            "computing" to NavigationController.get(context).computing,
            "nearTarget" to NavigationController.get(context).nearTarget,
          ),
        )
        "onRouteProgress" -> sendEvent(
          "onRouteProgress",
          mapOf("progress" to NavigationController.get(context).currentProgress?.toMap()),
        )
        "onWeather" -> sendEvent("onWeather", mapOf("weather" to WeatherCoordinator.get().current?.toMap()))
      }
    }

    OnCreate {
      frontendOwner.attach(this@VescapeSettingsModule, ::attachNavigationCallbacks)
      // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendAppStatus`
      // @parity /modules/vescape-core/src/index.ts `AppStatusEvent`
      appStatusUnsub?.invoke()
      appStatusUnsub = AppStatusCoordinator.get(context).addChangeListener { status ->
        emitIfObserved("onAppStatus", mapOf("status" to status?.toMap()))
      }
      // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendBreakers`
      // @parity /modules/vescape-core/src/index.ts `BreakersEvent`
      breakersUnsub?.invoke()
      breakersUnsub = BreakerCoordinator.get(context).addChangeListener { snapshot ->
        emitIfObserved("onBreakers", snapshot.toMap())
      }
      // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendServiceConfig`
      // @parity /modules/vescape-core/src/index.ts `ServiceConfigEvent`
      serviceConfigUnsub?.invoke()
      serviceConfigUnsub = ServiceConfigCoordinator.get(context).addChangeListener { config ->
        emitIfObserved("onServiceConfig", mapOf("config" to config.toMap()))
      }
      // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendLegalPolicies`
      // @parity /modules/vescape-core/src/index.ts `LegalPoliciesEvent`
      legalPoliciesUnsub?.invoke()
      legalPoliciesUnsub = LegalPolicyCoordinator.get(context).addChangeListener { document ->
        emitIfObserved("onLegalPolicies", mapOf("json" to document.json))
      }
      // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendWeather`
      // @parity /modules/vescape-core/src/index.ts `WeatherEvent`
      weatherUnsub?.invoke()
      weatherUnsub = WeatherCoordinator.get().addChangeListener { weather ->
        emitIfObserved("onWeather", mapOf("weather" to weather?.toMap()))
      }
    }

    OnDestroy {
      frontendOwner.release(this@VescapeSettingsModule) {
        NavigationController.get(appCtx).onChange = null
        NavigationController.get(appCtx).onProgressChange = null
      }
      appStatusUnsub?.invoke()
      appStatusUnsub = null
      breakersUnsub?.invoke()
      breakersUnsub = null
      serviceConfigUnsub?.invoke()
      serviceConfigUnsub = null
      legalPoliciesUnsub?.invoke()
      legalPoliciesUnsub = null
      weatherUnsub?.invoke()
      weatherUnsub = null
      teardownBase()
    }

    AsyncFunction("getBoards") Coroutine { ->
      withStorageRead("boards_read", message = "Could not read Boards") {
        AppDataRepository.get(appCtx).getBoards()
      }
    }

    AsyncFunction("upsertBoard") Coroutine { board: Map<String, Any?>, initialAlerts: Map<String, Any?>? ->
      withStorageWrite("board_save", message = "Could not save Board") {
        AppDataRepository.get(appCtx).upsertBoard(board, initialAlerts)
        WatchLastBatteryPusher.push(context)
        BoardSessionHost.reloadAlertRules(appCtx)
        BoardSessionHost.reloadBoardData()
        val boardId = board["id"] as? String
        BoardSessionLaunch.connectSavedBoardLink(appCtx, boardId)
        if (boardId != null) {
          BoardConnects.get(appCtx).boardChanged(boardId, (board["link"] as? Map<*, *>)?.get("bleId") as? String)
        }
      }
    }

    AsyncFunction("deleteBoard") Coroutine { id: String ->
      withStorageWrite("board_delete", message = "Could not delete Board") {
        AppDataRepository.get(appCtx).deleteBoard(id)
        BoardConnects.get(appCtx).boardChanged(id, bleId = null)
        WatchLastBatteryPusher.push(context)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `previewAlertPreset`
    // @parity /modules/vescape-core/src/index.ts `previewAlertPreset`
    Function("previewAlertPreset") {
      metric: String, spec: String, topSpeedKmh: Double, hasBatteryConfig: Boolean, distanceUnit: String ->
      AlertPresetPersistence.preview(metric, spec, topSpeedKmh, hasBatteryConfig, distanceUnit).map { rule ->
        mapOf(
          "id" to rule.id,
          "controlId" to rule.controlId,
          "threshold" to rule.threshold,
          "thresholdMax" to rule.thresholdMax,
          "spec" to rule.spec,
          "repeatEverySeconds" to rule.repeatEverySeconds,
        )
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `applyAlertPreset`
    // @parity /modules/vescape-core/src/index.ts `applyAlertPreset`
    AsyncFunction("applyAlertPreset") Coroutine {
      boardId: String, metric: String, level: String?, geiger: String?, match: Boolean? ->
      withStorageWrite("alert_preset_apply", message = "Could not apply Alert Preset") {
        AppDataRepository.get(appCtx).applyAlertPreset(boardId, metric, level, geiger, match)
        BoardSessionHost.reloadAlertRules(appCtx)
      }
    }

    AsyncFunction("getAlertRules") Coroutine { boardId: String ->
      withStorageRead("alert_rules_read", "ERR_ALERT_RULES_READ", "Could not load Alert Rules") {
        AppDataRepository.get(appCtx).getAlertRules(boardId)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getAlertPresets`
    // @parity /modules/vescape-core/src/index.ts `getAlertPresets`
    AsyncFunction("getAlertPresets") Coroutine { boardId: String ->
      withStorageRead("alert_rules_read", "ERR_ALERT_RULES_READ", "Could not load Alert Presets") {
        AppDataRepository.get(appCtx).getAlertPresets(boardId)
      }
    }

    AsyncFunction("upsertAlertRule") Coroutine { rule: Map<String, Any?> ->
      withStorageWrite("alert_rule_save", "ERR_ALERT_RULE_WRITE", "Alert Rule could not be stored") {
        AppDataRepository.get(appCtx).upsertAlertRule(rule)
        BoardSessionHost.reloadAlertRules(appCtx)
      }
    }

    AsyncFunction("setAlertRuleEnabled") Coroutine { boardId: String, id: String, enabled: Boolean ->
      withStorageWrite("alert_rule_enable", "ERR_ALERT_RULE_WRITE", "Alert Rule could not be stored") {
        AppDataRepository.get(appCtx).setAlertRuleEnabled(boardId, id, enabled)
        BoardSessionHost.reloadAlertRules(appCtx)
      }
    }

    AsyncFunction("deleteAlertRule") Coroutine { boardId: String, id: String ->
      withStorageWrite("alert_rule_delete", "ERR_ALERT_RULE_WRITE", "Alert Rule could not be deleted") {
        AppDataRepository.get(appCtx).deleteAlertRule(boardId, id)
        BoardSessionHost.reloadAlertRules(appCtx)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getPlaces`
    // @parity /modules/vescape-core/src/index.ts `getPlaces`
    AsyncFunction("getPlaces") Coroutine { ->
      withStorageRead("places_read", "ERR_PLACE_READ", "Could not load Places") {
        AppDataRepository.get(appCtx).getPlaces()
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `upsertPlace`
    // @parity /modules/vescape-core/src/index.ts `upsertPlace`
    AsyncFunction("upsertPlace") Coroutine { place: Map<String, Any?> ->
      withStorageWrite("place_save", "ERR_PLACE_WRITE", "Place could not be stored") {
        AppDataRepository.get(appCtx).upsertPlace(place)
      }
      BoardSessionHost.reloadPrivacyZonesIntoRecorder(appCtx)
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `deletePlace`
    // @parity /modules/vescape-core/src/index.ts `deletePlace`
    AsyncFunction("deletePlace") Coroutine { id: String ->
      withStorageWrite("place_delete", "ERR_PLACE_WRITE", "Place could not be deleted") {
        AppDataRepository.get(appCtx).deletePlace(id)
      }
      BoardSessionHost.reloadPrivacyZonesIntoRecorder(appCtx)
    }

    AsyncFunction("setDirectionPoint") Coroutine { latitude: Double?, longitude: Double? ->
      withStorageWrite("direction_point_save", message = "Could not save Direction Point") {
        NavigationTargetService.setDirectionPoint(appCtx, latitude, longitude)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `recomputeNavigation`
    // @parity /modules/vescape-core/src/index.ts `recomputeNavigation`
    AsyncFunction("recomputeNavigation") Coroutine { ->
      NavigationTargetService.recomputeNavigation(appCtx)
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `setNavigationProfile`
    // @parity /modules/vescape-core/src/index.ts `setNavigationProfile`
    AsyncFunction("setNavigationProfile") Coroutine { profile: String ->
      NavigationTargetService.setNavigationProfile(appCtx, profile)
    }

    AsyncFunction("getSettings") Coroutine { ->
      withStorageRead("settings_read", message = "Could not read settings") {
        AppDataRepository.get(appCtx).getSettings()
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `refreshLegalPolicy`
    // @parity /modules/vescape-core/src/index.ts `refreshLegalPolicy`
    AsyncFunction("refreshLegalPolicy") Coroutine { ->
      legalModeService.refreshLegalPolicy()
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `setLegalMode`
    // @parity /modules/vescape-core/src/index.ts `setLegalMode`
    AsyncFunction("setLegalMode") Coroutine { boardId: String, enabled: Boolean ->
      legalModeService.setLegalMode(boardId, enabled)
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `updateSetting`
    AsyncFunction("updateSetting") Coroutine { key: String, value: Any? ->
      withStorageWrite("setting_save", message = "Could not save setting") {
        SettingChangeRouter.updateSetting(appCtx, key, value)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getAppStatus`
    Function("getAppStatus") { AppStatusCoordinator.get(context).current?.toMap() }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getBreakers`
    Function("getBreakers") { BreakerCoordinator.get(context).current.toMap() }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `setBreakerOverride`
    Function("setBreakerOverride") { key: String, enabled: Boolean? ->
      BreakerCoordinator.get(context).setOverride(key, enabled)
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getServiceConfig`
    Function("getServiceConfig") { ServiceConfigCoordinator.get(context).current.toMap() }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getLegalPolicies`
    Function("getLegalPolicies") { LegalPolicyCoordinator.get(context).current.json }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getWeather`
    Function("getWeather") { WeatherCoordinator.get().current?.toMap() }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `getWeatherAlertThresholds`
    Function("getWeatherAlertThresholds") {
      WeatherAlertLevel.entries.associate {
        it.key to mapOf("gustKmh" to it.wind.minGustKmh, "rainPercent" to it.rain.minProbabilityPercent)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `refreshWeather`
    Function("refreshWeather") {
      mainHandler.post { WeatherCoordinator.get().refresh() }
    }
  }

  private fun attachNavigationCallbacks() {
    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendNavigation`
    // @parity /modules/vescape-core/src/index.ts `NavigationEvent`
    NavigationController.get(appCtx).onChange = { navigation ->
      emitIfObserved(
        "onNavigation",
        mapOf(
          "navigation" to navigation?.toMap(),
          "computing" to NavigationController.get(appCtx).computing,
          "nearTarget" to NavigationController.get(appCtx).nearTarget,
        ),
      )
    }
    // @parity /modules/vescape-core/ios/VescapeSettingsModule.swift `sendRouteProgress`
    // @parity /modules/vescape-core/src/index.ts `RouteProgressEvent`
    NavigationController.get(appCtx).onProgressChange = { progress ->
      emitIfObserved("onRouteProgress", mapOf("progress" to progress?.toMap()))
    }
  }

  private companion object {
    val frontendOwner = FrontendOwner()
    val SETTINGS_EVENTS = arrayOf(
      "onAppStatus",
      "onBreakers",
      "onServiceConfig",
      "onLegalPolicies",
      "onNavigation",
      "onRouteProgress",
      "onWeather",
    )
  }
}
