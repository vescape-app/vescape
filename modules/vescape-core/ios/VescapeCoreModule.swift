import ExpoModulesCore
import Foundation
import UIKit
import UserNotifications
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt
public class VescapeCoreModule: VescapeModuleBase, AnyModule {
  private static let sessionRouterKey = "core"
  private static let sessionEvents: Set<String> = [
    "onDevice",
    "onDeviceLost",
    "onError",
    "onLiveTick",
    "onLiveSeries",
    "onFocusedSeries",
    "onBms",
    "onBmsSeries",
    "onLocation",
    "onVirtualHeading",
    "onAppDataChanged",
  ]

  private let scheduler = MainQueueScheduler()
  private let coordinator = BoardSessionController.shared
  private let appData = AppDataRepository.shared
  private let alertPresets: [[String: Any]] = alertSoundChoices()

  private lazy var boardLinkFlow = MainActor.assumeIsolated {
    createBoardLinkFlow(controller: self.coordinator, scheduler: self.scheduler) { [weak self] in
      self?.sendEvent("onBoardProbeProgress", $0)
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VescapeCore")

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeCoreEvents`
    Events(
      "onDevice",
      "onDeviceLost",
      "onError",
      "onLiveState",
      "onLiveTick",
      "onLiveSeries",
      "onFocusedSeries",
      "onBms",
      "onBmsSeries",
      "onLocation",
      "onVirtualHeading",
      "onBoardProbeProgress",
      "onAppDataChanged"
    )

    OnCreate {
      FrontendOwner.shared.attach(self) { [weak self] in self?.attachSharedCallbacks() }
      _ = LegalPolicyCoordinator.shared
      _ = BreakerCoordinator.shared
      AppStatusCoordinator.shared.refresh()
      ServiceConfigCoordinator.shared.refresh()
      Task { await RiderStatsSender.shared.foreground() }
      onMain { [coordinator] in coordinator.reapOrphanLiveActivities() }
      MaintenanceRunner.shared.start()
      SyncCoordinator.shared.start()
    }

    OnAppEntersForeground {
      FrontendVisibility.shared.setActive(true)
      AppStatusCoordinator.shared.refresh()
      ServiceConfigCoordinator.shared.refresh()
      SyncCoordinator.shared.requestPull()
      Task { await RiderStatsSender.shared.foreground() }
      RideNotices.shared.expireNow()
      onMain { self.coordinator.resyncRideTogether() }
      ExternalBatterySessionController.shared.setVisible(true)
    }

    OnAppEntersBackground {
      FrontendVisibility.shared.setActive(false)
      ExternalBatterySessionController.shared.setVisible(false)
    }

    OnDestroy {
      FrontendOwner.shared.release(self) {
        SessionEventRouter.shared.unregister(key: Self.sessionRouterKey, owner: self)
        RecordingStorageFailure.observeOutage(nil)
        self.detachFromCoordinator()
        AppDataRepository.onDataChanged = nil
      }
      self.clearObservedEvents()
      DispatchQueue.main.async { self.boardLinkFlow.cancel(probeId: nil, reason: "module_destroyed") }
      onMain { AlertTestSession.shared.releasePreview() }
      AlertTestSession.shared.stop()
    }

    Function("scan") { () -> Void in
      let coordinator = self.coordinator
      DispatchQueue.main.async { coordinator.scan() }
    }

    Function("stopScan") { () -> Void in
      let coordinator = self.coordinator
      DispatchQueue.main.async { coordinator.stopScan() }
    }

    // @parity /modules/vescape-core/src/index.ts `setBoardSetupOpen`
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `setBoardSetupOpen`
    Function("setBoardSetupOpen") { (open: Bool) -> Void in
      let coordinator = self.coordinator
      DispatchQueue.main.async { coordinator.connects.boardSetupChanged(open: open) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `refreshLocationDemand`
    Function("refreshLocationDemand") {
      DispatchQueue.main.async { self.coordinator.refreshGpsDemand() }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `exitApp`
    // @platform-diff iOS cannot terminate its own process; graceful shutdown instead of kill.
    Function("exitApp") {
      onMain {
        self.coordinator.connects.stop(byRider: false)
        self.coordinator.stopLocationUpdates()
        self.coordinator.stopScan()
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `hideLaunchSplash`
    AsyncFunction("hideLaunchSplash") {
      MainActor.assumeIsolated { LaunchSplash.hide() }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `setWatchRouteSpanM`
    Function("setWatchRouteSpanM") { (spanM: Double?) in
      WatchRouteMirror.shared.viewportSpanM = spanM
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `setTelemetryRecordingEnabled`
    Function("setTelemetryRecordingEnabled") { (enabled: Bool) in
      onMainSync { _ = self.coordinator.setTelemetryRecordingEnabled(enabled) }
    }

    Function("reloadAlertRules") {
      onMain { self.coordinator.reloadAlertRules() }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `setBmsSeriesFocused`
    Function("setBmsSeriesFocused") { (focused: Bool) in
      onMain { self.coordinator.setBmsSeriesFocused(focused) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `setFocusedSeriesMetrics`
    Function("setFocusedSeriesMetrics") { (metrics: [String]) in
      onMain { self.coordinator.setFocusedSeriesMetrics(metrics) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `setLiveSeriesMetrics`
    Function("setLiveSeriesMetrics") { (metrics: [String]) in
      onMain { self.coordinator.setLiveSeriesMetrics(metrics) }
    }

    // @platform-diff iOS queries UNUserNotificationCenter for critical ride notification authorization.
    AsyncFunction("getCriticalRideNotificationPermissionStatus") { (promise: Promise) in
      UNUserNotificationCenter.current().getNotificationSettings { settings in
        promise.resolve(Self.notificationPermissionStatus(settings.authorizationStatus))
      }
    }

    AsyncFunction("requestCriticalRideNotificationPermission") { (promise: Promise) in
      UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, error in
        if let error {
          promise.reject("ERR_NOTIFICATION_PERMISSION", error.localizedDescription)
          return
        }
        promise.resolve(granted ? "authorized" : "denied")
      }
    }

    Function("previewAlertSound") { (spec: String) in
      onMain { self.coordinator.previewAlertSound(spec) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `previewWeatherAlert`
    // @parity /modules/vescape-core/src/index.ts `previewWeatherAlert`
    Function("previewWeatherAlert") { (kind: String, leadMinutes: Int, percent: Int?) in
      guard let line = WeatherAlertLine.preview(kind: kind, leadMinutes: leadMinutes, percent: percent) else { return }
      onMain { self.coordinator.previewWeatherAlert(line) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `playPackSound`
    Function("playPackSound") { (pack: String, slot: String) in
      onMain { self.coordinator.playPackSound(pack: pack, slot: slot) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `mySounds`
    AsyncFunction("mySounds") { MySounds.state() }
    AsyncFunction("importMySound") { (uri: String, name: String) in try MySounds.import(uri: uri, name: name) }
    AsyncFunction("renameMySound") { (id: String, name: String) in try MySounds.rename(id, name: name) }
    AsyncFunction("deleteMySound") { (id: String) in try MySounds.delete(id) }
    AsyncFunction("setSoundOverride") { (slot: String, id: String?) in try MySounds.setOverride(slot, id: id) }

    Function("getAlertSounds") { self.alertPresets }

    Function("startGeigerSimulation") { (spec: String, rangeDepth: Double) in
      onMain { AlertTestSession.shared.startGeigerSimulation(spec: spec, rangeDepth: rangeDepth) }
    }

    Function("stopGeigerSimulation") {
      onMain { AlertTestSession.shared.stopGeigerSimulation() }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `startAlertTest`
    // @parity /modules/vescape-core/src/index.ts `startAlertTest`
    Function("startAlertTest") { (ruleMaps: [[String: Any]]) in
      AlertTestSession.shared.start(ruleMaps)
    }

    Function("updateAlertTest") { (value: Double) in
      AlertTestSession.shared.update(value)
    }

    Function("stopAlertTest") {
      AlertTestSession.shared.stop()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `getPhoneBatteryLevel`
    // @parity /modules/vescape-core/src/index.ts `getPhoneBatteryLevel`
    AsyncFunction("getPhoneBatteryLevel") { () -> Double? in
      MainActor.assumeIsolated { self.coordinator.readPhoneBattery() }
    }.runOnQueue(.main)

    Function("getLiveState") {
      LiveStateMapper.buildLiveState(coordinator: self.coordinator, appData: self.appData, includeRecent: true)
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `getGroundClearanceTilt`
    // @parity /modules/vescape-core/src/index.ts `getGroundClearanceTilt`
    AsyncFunction("getGroundClearanceTilt") { () -> [String: Any?] in
      MainActor.assumeIsolated { self.coordinator.groundClearanceTiltState() }
    }.runOnQueue(.main)

    Function("setSelectedBoard") { (boardId: String?) in
      try withStorageWrite(operation: "setting_save", message: "Could not select Board") {
        try self.appData.updateSetting("selectedBoardId", rawValue: boardId)
      }
      LiveStateMapper.setSelectedBoardId(boardId)
      onMain {
        self.coordinator.connects.boardSelected(boardId)
        self.coordinator.pushWatchLastBattery()
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `selectBoard`
    AsyncFunction("selectBoard") { (boardId: String, promise: Promise) in
      MainActor.assumeIsolated {
        self.coordinator.connects.start(BoardStartRequest(
          origin: .rider,
          boardId: boardId,
          load: { done in
            self.boardSelectionQueue.async {
              let result = self.selectedBoardConfig(boardId: boardId)
              onMain {
                self.coordinator.pushWatchLastBattery()
                done(result)
              }
            }
          },
          onBegun: { promise.resolve(nil) },
          onRejected: { code, message in promise.reject(code, message) },
          onError: { _, message in self.coordinator.reportConnectError(message) }
        ))
      }
    }.runOnQueue(.main)

    AsyncFunction("stopBoard") { () async in
      await BoardSessionCommands.stopRide()
    }

    AsyncFunction("powerOffBoard") { (promise: Promise) in
      DispatchQueue.main.async {
        self.coordinator.powerOffBoard { outcome in
          promise.resolve(outcome.rawValue)
        }
      }
    }

    AsyncFunction("probeBoardLink") { (bleId: String, probeId: String, promise: Promise) in
      DispatchQueue.main.async { self.startProbe(bleId: bleId, probeId: probeId, promise: promise) }
    }

    AsyncFunction("finalizeBoardLink") {
      (probeId: String, boardId: String, bleId: String, candidate: [String: Any?], promise: Promise) in
      DispatchQueue.main.async {
        self.boardLinkFlow.finalize(
          probeId: probeId,
          boardId: boardId,
          bleId: bleId,
          rawTransport: candidate["transport"] ?? nil,
          onLinked: { promise.resolve($0) },
          onError: { promise.reject($0, $1) }
        )
      }
    }

    Function("cancelBoardProbe") { (probeId: String) in
      DispatchQueue.main.async { self.boardLinkFlow.cancel(probeId: probeId, reason: "js_cancelled") }
    }

    Function("setDebugRecordingEnabled") { (enabled: Bool) in
      BoardSessionLaunch.requestedDebugRecordingEnabled = enabled
    }

    AsyncFunction("listDebugRecordings") { () throws -> [[String: Any]] in
      do { return try DebugRecordingStore().list() }
      catch {
        UnexpectedNativeError.report(operation: "debug_recording_list", category: "file_metadata_failed", error: error)
        throw codedException("ERR_LIST_DEBUG_RECORDINGS", error.localizedDescription, cause: error)
      }
    }

    AsyncFunction("listBundledDebugFixtures") { () -> [[String: Any]] in
      ReplayRecordings.listBundled()
    }

    AsyncFunction("exportDebugRecording") { (name: String) throws -> [String: Any] in
      do { return try DebugRecordingStore().export(name: name) }
      catch {
        UnexpectedNativeError.report(operation: "debug_recording_export", category: "file_copy_failed", error: error)
        throw codedException("ERR_EXPORT_DEBUG_RECORDING", error.localizedDescription, cause: error)
      }
    }

    AsyncFunction("deleteDebugRecording") { (name: String) throws in
      do { try DebugRecordingStore().delete(name: name) }
      catch {
        UnexpectedNativeError.report(operation: "debug_recording_delete", category: "file_delete_failed", error: error)
        throw codedException("ERR_DELETE_DEBUG_RECORDING", error.localizedDescription, cause: error)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `startDebugReplay`
    // @parity /modules/vescape-core/src/index.ts `DebugReplayOptions`
    AsyncFunction("startDebugReplay") { (name: String, options: [String: Any]?, promise: Promise) in
      MainActor.assumeIsolated {
        self.coordinator.startReplay(
          recordingName: name,
          warmupMs: (options?["warmupMs"] as? NSNumber)?.int64Value ?? 0,
          loop: (options?["loop"] as? Bool) ?? false,
          onSuccess: { promise.resolve(nil) },
          onError: { code, message in promise.reject(code, message) }
        )
      }
    }.runOnQueue(.main)

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `getVirtualHubSettings`
    // @parity /modules/vescape-core/src/index.ts `VirtualHubSettings`
    Function("getVirtualHubSettings") { () -> [String: Any?] in VirtualBoards.settings().bridgeValue }
    Function("setVirtualHubMetroHost") { (host: String?) -> [String: Any?] in
      let previousUrl = VirtualBoards.settings().url
      let updated = VirtualBoards.setMetroHost(host)
      if updated.url != previousUrl {
        DispatchQueue.main.async { self.coordinator.refreshVirtualWorld() }
      }
      return updated.bridgeValue
    }
    Function("setVirtualHubOverrideUrl") { (url: String?) throws -> [String: Any?] in
      let previousUrl = VirtualBoards.settings().url
      guard let settings = VirtualBoards.setOverrideUrl(url) else {
        throw codedException(
          "INVALID_VIRTUAL_HUB_URL",
          "Virtual Hub address must be an http(s) URL with no query"
        )
      }
      if settings.url != previousUrl {
        DispatchQueue.main.async { self.coordinator.refreshVirtualWorld() }
      }
      return settings.bridgeValue
    }
    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `getVirtualHeading`
    // @parity /modules/vescape-core/src/index.ts `getVirtualHeading`
    Function("getVirtualHeading") { () -> Double? in
      onMainSync { self.coordinator.virtualHeadingDeg() }
    }

    AsyncFunction("stopDebugReplay") { () -> Void in
      MainActor.assumeIsolated { self.coordinator.connects.stop(byRider: false) }
    }.runOnQueue(.main)

    Function("getDebugReplayState") { self.debugReplayStateMap { _ in } }
    Function("setDebugReplayPaused") { (paused: Bool) in self.debugReplayStateMap { $0.setPaused(paused) } }
    Function("setDebugReplayLoop") { (loop: Bool) in self.debugReplayStateMap { $0.setLoop(loop) } }
    Function("dropDebugReplayLink") { self.debugReplayStateMap { $0.dropLink() } }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardSelection.kt
  private let boardSelectionQueue = DispatchQueue(label: "app.vescape.board-selection", qos: .userInitiated)

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `selectBoard`
  private func selectedBoardConfig(boardId: String) -> Result<BoardConnectConfig, BoardConnectError> {
    do {
      try withStorageWrite(operation: "setting_save", message: "Could not select Board") {
        try appData.updateSetting("selectedBoardId", rawValue: boardId)
      }
    } catch let error as Exception {
      return .failure(BoardConnectError(code: error.code, message: error.reason))
    } catch {
      return .failure(BoardConnectError(code: "APP_STORAGE_WRITE_FAILED", message: "Could not select Board"))
    }
    LiveStateMapper.setSelectedBoardId(boardId)
    return BoardSessionLaunch.connectConfig(boardId: boardId, appData: appData)
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `debugReplayStateMap`
  private func debugReplayStateMap(_ control: @escaping (SimulatedBoard) -> Void) -> [String: Any]? {
    onMainSync { () -> [String: Any]? in
      guard let board = self.coordinator.replayPlayback else { return nil }
      control(board)
      let state = board.state()
      return [
        "recording": state.recording,
        "positionMs": state.positionMs,
        "durationMs": state.durationMs,
        "paused": state.paused,
        "loop": state.loop,
        "linked": state.linked,
      ]
    }
  }

  private func startProbe(bleId: String, probeId: String, promise: Promise) {
    guard !bleId.isEmpty else {
      promise.reject("INVALID_ARGUMENT", "Board Probe needs a BLE peripheral id")
      return
    }
    guard !probeId.isEmpty else {
      promise.reject("INVALID_ARGUMENT", "Board Probe needs a probe id")
      return
    }
    guard !isVirtualBoardId(bleId) || VirtualBoards.settings().available else {
      promise.reject(VirtualBoardError.unavailable, VirtualBoardError.unavailableMessage)
      return
    }
    onMain {
      self.boardLinkFlow.probe(
        probeId: probeId,
        bleId: bleId,
        onResult: { promise.resolve($0) },
        onError: { promise.reject($0, $1) }
      )
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `attachSharedCallbacks`
  private func attachSharedCallbacks() {
    SessionEventRouter.shared.register(key: Self.sessionRouterKey, owner: self, events: Self.sessionEvents) {
      [weak self] name, body in
      guard let self else { return }
      if name == "onAppDataChanged" {
        DispatchQueue.main.async { self.sendEvent(name, body) }
      } else {
        self.emitIfObserved(name, body)
      }
    }
    attachToCoordinator()
    RecordingStorageFailure.observeOutage { [weak self] in
      guard let self, self.shouldEmitToFrontend("onLiveState") else { return }
      self.sendEvent(
        "onLiveState",
        LiveStateMapper.buildLiveState(coordinator: self.coordinator, appData: self.appData)
      )
    }
    AppDataRepository.onDataChanged = { [weak self] scope in self?.sendAppDataChanged(scope) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `liveStateListener`
  private func attachToCoordinator() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.coordinator.emit = { name, body in
        SessionEventRouter.shared.dispatch(name, body)
      }
      self.coordinator.onStateChanged = { [weak self] in
        guard let self, self.shouldEmitToFrontend("onLiveState") else { return }
        self.sendEvent(
          "onLiveState",
          LiveStateMapper.buildLiveState(coordinator: self.coordinator, appData: self.appData)
        )
      }
    }
  }

  private func detachFromCoordinator() {
    DispatchQueue.main.async { [coordinator] in
      coordinator.emit = nil
      coordinator.onStateChanged = nil
      coordinator.stopScan()
      coordinator.connects.boardSetupChanged(open: false)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/AppDataRepository.kt `notifyDataChanged`
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeCoreModule.kt `attachSharedCallbacks`
  private func sendAppDataChanged(_ scope: String) {
    DispatchQueue.main.async { self.sendEvent("onAppDataChanged", ["scope": scope]) }
  }

  private static func notificationPermissionStatus(_ status: UNAuthorizationStatus) -> String {
    switch status {
    case .notDetermined: return "not-determined"
    case .denied: return "denied"
    case .authorized: return "authorized"
    case .provisional: return "provisional"
    case .ephemeral: return "ephemeral"
    @unknown default: return "unknown"
    }
  }
}
