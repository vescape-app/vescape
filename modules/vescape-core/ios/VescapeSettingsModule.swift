import ExpoModulesCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt
public class VescapeSettingsModule: VescapeModuleBase, AnyModule {
  private static let frontendOwner = FrontendOwner()

  private let appData = AppDataRepository.shared
  private let coordinator = BoardSessionController.shared
  private var appStatusUnsubscribe: (() -> Void)?
  private var breakersUnsubscribe: (() -> Void)?
  private var serviceConfigUnsubscribe: (() -> Void)?
  private var legalPoliciesUnsubscribe: (() -> Void)?

  public override func onStartObserving(event: String) {
    switch event {
    case "onAppStatus":
      sendEvent("onAppStatus", ["status": AppStatusCoordinator.shared.current?.toMap()])
    case "onBreakers":
      sendEvent("onBreakers", BreakerCoordinator.shared.current.toMap())
    case "onServiceConfig":
      sendEvent("onServiceConfig", ["config": ServiceConfigCoordinator.shared.current.toMap()])
    case "onLegalPolicies":
      sendEvent("onLegalPolicies", ["json": LegalPolicyCoordinator.shared.current.json])
    case "onNavigation":
      sendEvent("onNavigation", [
        "navigation": NavigationController.shared.current?.toMap(),
        "computing": NavigationController.shared.computing,
        "nearTarget": NavigationController.shared.nearTarget,
      ])
    case "onRouteProgress":
      sendEvent("onRouteProgress", ["progress": NavigationController.shared.currentProgress?.toMap()])
    case "onWeather":
      sendEvent("onWeather", ["weather": WeatherCoordinator.shared.current?.map])
    default:
      break
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VescapeSettings")

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeSettingsEvents`
    Events(
      "onAppStatus",
      "onBreakers",
      "onServiceConfig",
      "onLegalPolicies",
      "onNavigation",
      "onRouteProgress",
      "onWeather"
    )

    OnCreate {
      Self.frontendOwner.attach(self) { [weak self] in self?.attachCallbacks() }
      self.appStatusUnsubscribe?()
      self.appStatusUnsubscribe = AppStatusCoordinator.shared.addChangeListener { [weak self] status in
        self?.sendAppStatus(status)
      }
      self.breakersUnsubscribe?()
      self.breakersUnsubscribe = BreakerCoordinator.shared.addChangeListener { [weak self] snapshot in
        self?.sendBreakers(snapshot)
      }
      self.serviceConfigUnsubscribe?()
      self.serviceConfigUnsubscribe = ServiceConfigCoordinator.shared.addChangeListener { [weak self] config in
        self?.sendServiceConfig(config)
      }
      self.legalPoliciesUnsubscribe?()
      self.legalPoliciesUnsubscribe = LegalPolicyCoordinator.shared.addChangeListener { [weak self] document in
        self?.sendLegalPolicies(document)
      }
    }

    OnDestroy {
      Self.frontendOwner.release(self) {
        WeatherCoordinator.shared.onChange = nil
        NavigationController.shared.onChange = nil
        NavigationController.shared.onProgressChange = nil
      }
      self.appStatusUnsubscribe?()
      self.appStatusUnsubscribe = nil
      self.breakersUnsubscribe?()
      self.breakersUnsubscribe = nil
      self.serviceConfigUnsubscribe?()
      self.serviceConfigUnsubscribe = nil
      self.legalPoliciesUnsubscribe?()
      self.legalPoliciesUnsubscribe = nil
      self.clearObservedEvents()
    }

    AsyncFunction("getBoards") { () throws -> [[String: Any?]] in
      try withStorageRead(operation: "boards_read", message: "Could not read Boards") {
        try self.appData.getBoards()
      }
    }

    AsyncFunction("upsertBoard") { (board: [String: Any], initialAlerts: [String: Any]?) throws in
      try withStorageWrite(operation: "board_save", message: "Could not save Board") {
        try self.appData.upsertBoard(board, initialAlerts: initialAlerts)
        onMain {
          self.coordinator.pushWatchLastBattery()
          self.coordinator.reloadAlertRules()
          self.coordinator.reloadBoardDataForActiveBoard()
        }
        let boardId = board["id"] as? String
        BoardSessionLaunch.connectSavedBoardLink(boardId: boardId)
        if let boardId {
          let bleId = (board["link"] as? [String: Any])?["bleId"] as? String
          onMain { self.coordinator.connects.boardChanged(boardId, bleId: bleId) }
        }
      }
    }

    AsyncFunction("deleteBoard") { (id: String) throws in
      try withStorageWrite(operation: "board_delete", message: "Could not delete Board") {
        try self.appData.deleteBoard(id)
        onMain {
          self.coordinator.pushWatchLastBattery()
          self.coordinator.connects.boardChanged(id, bleId: nil)
        }
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `previewAlertPreset`
    // @parity /modules/vescape-core/src/index.ts `previewAlertPreset`
    Function("previewAlertPreset") {
      (metric: String, spec: String, topSpeedKmh: Double, hasBatteryConfig: Bool, distanceUnit: String) throws -> [[String: Any?]] in
      try AlertPresetPersistence.preview(
        metric: metric,
        spec: spec,
        topSpeedKmh: topSpeedKmh,
        hasBatteryConfig: hasBatteryConfig,
        distanceUnit: distanceUnit
      ).map { rule in
        [
          "id": rule.id,
          "controlId": rule.controlId,
          "threshold": rule.threshold,
          "thresholdMax": rule.thresholdMax,
          "spec": rule.spec,
          "repeatEverySeconds": rule.repeatEverySeconds,
        ]
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `applyAlertPreset`
    // @parity /modules/vescape-core/src/index.ts `applyAlertPreset`
    AsyncFunction("applyAlertPreset") {
      (boardId: String, metric: String, level: String?, geiger: String?, match: Bool?) throws in
      try withStorageWrite(operation: "alert_preset_apply", message: "Could not apply Alert Preset") {
        try self.appData.applyAlertPreset(boardId, metric, level, geiger, match)
        onMain { self.coordinator.reloadAlertRules() }
      }
    }

    AsyncFunction("getAlertRules") { (boardId: String) throws -> [[String: Any?]] in
      try withStorageRead(operation: "alert_rules_read", code: "ERR_ALERT_RULES_READ", message: "Could not load Alert Rules") {
        try self.appData.getAlertRules(boardId)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getAlertPresets`
    // @parity /modules/vescape-core/src/index.ts `getAlertPresets`
    AsyncFunction("getAlertPresets") { (boardId: String) throws -> [String: String] in
      try withStorageRead(operation: "alert_rules_read", code: "ERR_ALERT_RULES_READ", message: "Could not load Alert Presets") {
        try self.appData.getAlertPresets(boardId)
      }
    }

    AsyncFunction("upsertAlertRule") { (rule: [String: Any]) throws in
      try withStorageWrite(operation: "alert_rule_save", code: "ERR_ALERT_RULE_WRITE", message: "Alert Rule could not be stored") {
        try self.appData.upsertAlertRule(rule)
        onMain { self.coordinator.reloadAlertRules() }
      }
    }

    AsyncFunction("setAlertRuleEnabled") { (boardId: String, id: String, enabled: Bool) throws in
      try withStorageWrite(operation: "alert_rule_enable", code: "ERR_ALERT_RULE_WRITE", message: "Alert Rule could not be stored") {
        try self.appData.setAlertRuleEnabled(boardId, id, enabled)
        onMain { self.coordinator.reloadAlertRules() }
      }
    }

    AsyncFunction("deleteAlertRule") { (boardId: String, id: String) throws in
      try withStorageWrite(operation: "alert_rule_delete", code: "ERR_ALERT_RULE_WRITE", message: "Alert Rule could not be deleted") {
        try self.appData.deleteAlertRule(boardId, id)
        onMain { self.coordinator.reloadAlertRules() }
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getPlaces`
    // @parity /modules/vescape-core/src/index.ts `getPlaces`
    AsyncFunction("getPlaces") { () throws -> [[String: Any?]] in
      try withStorageRead(operation: "places_read", code: "ERR_PLACE_READ", message: "Could not load Places") {
        try self.appData.getPlaces()
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `upsertPlace`
    // @parity /modules/vescape-core/src/index.ts `upsertPlace`
    AsyncFunction("upsertPlace") { (place: [String: Any]) throws in
      try withStorageWrite(operation: "place_save", code: "ERR_PLACE_WRITE", message: "Place could not be stored") {
        try self.appData.upsertPlace(place)
      }
      Self.reloadPrivacyZones()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `deletePlace`
    // @parity /modules/vescape-core/src/index.ts `deletePlace`
    AsyncFunction("deletePlace") { (id: String) throws in
      try withStorageWrite(operation: "place_delete", code: "ERR_PLACE_WRITE", message: "Place could not be deleted") {
        try self.appData.deletePlace(id)
      }
      Self.reloadPrivacyZones()
    }

    AsyncFunction("setDirectionPoint") { (latitude: Double?, longitude: Double?) throws in
      try withStorageWrite(operation: "direction_point_save", message: "Could not save Direction Point") {
        try NavigationTargetService.shared.setDirectionPoint(latitude: latitude, longitude: longitude)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `recomputeNavigation`
    // @parity /modules/vescape-core/src/index.ts `recomputeNavigation`
    AsyncFunction("recomputeNavigation") { () throws in
      try NavigationTargetService.shared.recomputeNavigation()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `setNavigationProfile`
    // @parity /modules/vescape-core/src/index.ts `setNavigationProfile`
    AsyncFunction("setNavigationProfile") { (profile: String) throws in
      try NavigationTargetService.shared.setNavigationProfile(profile)
    }

    AsyncFunction("getSettings") { () throws -> [String: Any?] in
      try withStorageRead(operation: "settings_read", message: "Could not read settings") {
        try self.appData.getSettings()
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `refreshLegalPolicy`
    // @parity /modules/vescape-core/src/index.ts `refreshLegalPolicy`
    AsyncFunction("refreshLegalPolicy") { () async throws in
      do {
        try await LegalModeService.shared.refreshLegalPolicy()
      } catch let failure as LegalModeFailure {
        throw codedException(failure.code, failure.message, cause: failure.cause)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `setLegalMode`
    // @parity /modules/vescape-core/src/index.ts `setLegalMode`
    AsyncFunction("setLegalMode") { (boardId: String, enabled: Bool) throws in
      do {
        try LegalModeService.shared.setLegalMode(boardId: boardId, enabled: enabled)
      } catch let failure as LegalModeFailure {
        throw codedException(failure.code, failure.message, cause: failure.cause)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `updateSetting`
    AsyncFunction("updateSetting") { (key: String, value: AnyBridgeValue?) throws in
      try withStorageWrite(operation: "setting_save", message: "Could not save setting") {
        try SettingChangeRouter.updateSetting(key: key, rawValue: value?.rawValue)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getAppStatus`
    Function("getAppStatus") { () -> [String: Any?]? in
      AppStatusCoordinator.shared.current?.toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getBreakers`
    Function("getBreakers") { () -> [String: Any] in
      BreakerCoordinator.shared.current.toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `setBreakerOverride`
    Function("setBreakerOverride") { (key: String, enabled: Bool?) in
      BreakerCoordinator.shared.setOverride(key, enabled: enabled)
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getServiceConfig`
    Function("getServiceConfig") { () -> [String: Any?] in
      ServiceConfigCoordinator.shared.current.toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getLegalPolicies`
    Function("getLegalPolicies") { () -> String in
      LegalPolicyCoordinator.shared.current.json
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getWeather`
    Function("getWeather") { () -> [String: Any?]? in
      WeatherCoordinator.shared.current?.map
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `getWeatherAlertThresholds`
    Function("getWeatherAlertThresholds") { () -> [String: [String: Double]] in
      Dictionary(uniqueKeysWithValues: WeatherAlertLevel.allCases.map {
        ($0.rawValue, ["gustKmh": $0.wind.minGustKmh, "rainPercent": Double($0.rain.minProbabilityPercent)])
      })
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `refreshWeather`
    Function("refreshWeather") {
      DispatchQueue.main.async { WeatherCoordinator.shared.refresh() }
    }
  }

  private func attachCallbacks() {
    WeatherCoordinator.shared.onChange = { [weak self] weather in self?.sendWeather(weather) }
    NavigationController.shared.onChange = { [weak self] navigation in self?.sendNavigation(navigation) }
    NavigationController.shared.onProgressChange = { [weak self] progress in self?.sendRouteProgress(progress) }
  }

  private static func reloadPrivacyZones() {
    do { try BoardSessionController.reloadPrivacyZonesIntoRecorder() }
    catch { RecordingStorageFailure.reportRead(operation: "privacy_zones_reload", error: error) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `OnCreate`
  /// @parity /modules/vescape-core/src/index.ts `WeatherEvent`
  private func sendWeather(_ weather: Weather?) {
    emitIfObserved("onWeather", ["weather": weather?.map])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `OnCreate`
  /// @parity /modules/vescape-core/src/index.ts `AppStatusEvent`
  private func sendAppStatus(_ status: AppStatus?) {
    emitIfObserved("onAppStatus", ["status": status?.toMap()])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `OnCreate`
  /// @parity /modules/vescape-core/src/index.ts `BreakersEvent`
  private func sendBreakers(_ snapshot: BreakersSnapshot) {
    emitIfObserved("onBreakers", snapshot.toMap())
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `OnCreate`
  /// @parity /modules/vescape-core/src/index.ts `ServiceConfigEvent`
  private func sendServiceConfig(_ config: ServiceConfig) {
    emitIfObserved("onServiceConfig", ["config": config.toMap()])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `OnCreate`
  /// @parity /modules/vescape-core/src/index.ts `LegalPoliciesEvent`
  private func sendLegalPolicies(_ document: LegalPolicyDocument) {
    emitIfObserved("onLegalPolicies", ["json": document.json])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `attachNavigationCallbacks`
  /// @parity /modules/vescape-core/src/index.ts `NavigationEvent`
  private func sendNavigation(_ navigation: Navigation?) {
    emitIfObserved("onNavigation", [
      "navigation": navigation?.toMap(),
      "computing": NavigationController.shared.computing,
      "nearTarget": NavigationController.shared.nearTarget,
    ])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSettingsModule.kt `attachNavigationCallbacks`
  /// @parity /modules/vescape-core/src/index.ts `RouteProgressEvent`
  private func sendRouteProgress(_ progress: RouteProgress?) {
    emitIfObserved("onRouteProgress", ["progress": progress?.toMap()])
  }
}
