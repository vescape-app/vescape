import VescapeCore
import Foundation

#if os(iOS)
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/AndroidWatchMirror.kt
/// @platform-diff WCSession lives for the process; stop releases callbacks without deactivating the system session.
private final class IOSWatchMirrorTransport: WatchMirrorTransport {
  private let pusher: WatchTelemetryPusher
  private let onWatchAppAvailable: () -> Void
  private let watchSession: WatchSessionMessages
  private var pushedWeather: WatchWeather?
  var mapTiles: WatchMapTileTransport { pusher.mapTiles }
  init(
    record: @escaping (String, [String: Any?]) -> Void,
    watchSession: WatchSessionMessages,
    onWatchAppAvailable: @escaping () -> Void
  ) {
    pusher = WatchTelemetryPusher(record: record)
    self.watchSession = watchSession
    self.onWatchAppAvailable = onWatchAppAvailable
  }
  var reachable: Bool { pusher.canPush }
  var requiresWakeReport: Bool { false }
  var watchAppInstalled: Bool { pusher.watchAppInstalled }
  func start(command: @escaping (WatchCommand) -> Void) {
    pusher.onCommand = command
    pusher.onWatchAppAvailable = onWatchAppAvailable
    pusher.onColdStateDelivered = { WatchRouteMirror.shared.channelDelivered($0) }
    pusher.onColdStateFailed = { WatchRouteMirror.shared.channelFailed($0) }
    onMain { [pusher, watchSession] in
      watchSession.link = pusher
      pusher.onWatchSession = { payload, live in onMain { watchSession.received(payload, live: live) } }
      pusher.onWatchReachable = { onMain { watchSession.watchReachable() } }
    }
    pusher.start()
  }
  func stop() {
    pusher.onCommand = nil
    pusher.onWatchSession = nil
    pusher.onWatchReachable = nil
    pusher.onWatchAppAvailable = nil
    pusher.onColdStateDelivered = nil
    pusher.onColdStateFailed = nil
  }
  func pushFrame(_ frame: Data) { pusher.pushFrame(frame) }
  func pushGroup(_ frame: Data) { pusher.pushRideTogetherFrame(frame) }
  func pushRouteStatus(_ status: WatchRouteStatus) { pusher.pushRouteStatus(status) }
  func pushSettings(_ settings: WatchSettings) { pusher.pushColdState(channel: watchSettingsChannel, payload: settings.payload) }
  func pushWeather(_ weather: WatchWeather) {
    guard weather != pushedWeather else { return }
    pushedWeather = weather
    pusher.pushColdState(channel: watchWeatherChannel, payload: weather.payload)
  }
  func pushRoute(_ payload: [String: Any]) { pusher.pushColdState(channel: watchRouteChannel, payload: payload) }
  func pushLastBattery(_ battery: WatchLastBattery?) { pusher.pushLastBattery(battery) }
  func pushStandaloneColdState(_ payload: Data) { pusher.pushStandaloneColdState(payload) }
  func pushBoard(_ board: WatchBoardLights) { pusher.pushColdState(channel: watchBoardChannel, payload: board.payload) }
  private var lastRideNoticesSentAtMs: Int64 = 0
  func pushRideNotices(_ notices: [RideNotice]) {
    lastRideNoticesSentAtMs = max(Int64(Date().timeIntervalSince1970 * 1000), lastRideNoticesSentAtMs + 1)
    pusher.pushRideNotices(notices, sentAtMs: lastRideNoticesSentAtMs)
  }
}
#else
private final class IOSWatchMirrorTransport: WatchMirrorTransport {
  let mapTiles: WatchMapTileTransport = UnpairedWatchMapTiles()
  init(
    record: @escaping (String, [String: Any?]) -> Void,
    watchSession: WatchSessionMessages,
    onWatchAppAvailable: @escaping () -> Void
  ) {}
  var reachable: Bool { false }
  var requiresWakeReport: Bool { false }
  var watchAppInstalled: Bool { false }
  func start(command: @escaping (WatchCommand) -> Void) {}
  func stop() {}
  func pushFrame(_ frame: Data) {}
  func pushGroup(_ frame: Data) {}
  func pushRouteStatus(_ status: WatchRouteStatus) {}
  func pushSettings(_ settings: WatchSettings) {}
  func pushWeather(_ weather: WatchWeather) {}
  func pushRoute(_ payload: [String: Any]) {}
  func pushLastBattery(_ battery: WatchLastBattery?) {}
  func pushStandaloneColdState(_ payload: Data) {}
  func pushBoard(_ board: WatchBoardLights) {}
  func pushRideNotices(_ notices: [RideNotice]) {}
}

private final class UnpairedWatchMapTiles: WatchMapTileTransport {
  var onWatchReset: (() -> Void)?
  var onLost: ((WatchMapTile) -> Void)?
  func delivered() -> Set<WatchMapTile>? { nil }
  func hold(wanted: [WatchMapTile], dropped: Set<WatchMapTile>) {}
  func send(_ tile: WatchMapTile, jpeg: URL) async -> Bool { false }
}
#endif

private final class IOSWatchMirrorSources: WatchMirrorSources {
  func routeStatus() -> WatchRouteStatus {
    let navigation = NavigationController.shared
    let current = navigation.current
    let phase: WatchRoutePhase
    if navigation.computing { phase = .computing }
    else if current == nil { phase = .idle }
    else if current?.status != .ready || WatchRouteMirror.shared.failed { phase = .failed }
    else { phase = .ready }
    return WatchRouteStatus(phase: phase, routeId: WatchRouteMirror.shared.desiredRouteId)
  }
  func mapRoute() -> WatchMapRouteProgress? {
    guard let route = WatchRouteMirror.shared.mapRoute, let progress = NavigationController.shared.currentProgress else {
      return nil
    }
    return WatchMapRouteProgress(route: route, remainingM: progress.remainingMeters)
  }
  func subscribe(
    routeChanged: @escaping () -> Void,
    weatherChanged: @escaping (WatchWeather) -> Void,
    routePayload: @escaping ([String: Any]) -> Void
  ) -> () -> Void {
    let removeWeather = WeatherCoordinator.shared.addNativeChangeListener { weatherChanged($0.watchWeather) }
    if let known = WeatherCoordinator.shared.current { weatherChanged(known.watchWeather) }
    NavigationController.shared.onWatchChange = routeChanged
    WatchRouteMirror.shared.attach(to: NavigationController.shared, push: routePayload)
    return {
      removeWeather()
      NavigationController.shared.onWatchChange = nil
      WatchRouteMirror.shared.detach(from: NavigationController.shared)
    }
  }
}

func iosWatchMirror(
  scheduler: Scheduler, snapshot: @escaping () -> WatchSnapshot,
  isStale: @escaping () -> Bool, groupFrame: @escaping () -> RideTogetherFrame?,
  command: @escaping (WatchCommand) -> Void,
  record: @escaping (String, [String: Any?]) -> Void,
  watchSession: WatchSessionMessages,
  onNavigatingChanged: @escaping () -> Void,
  onWatchAppAvailable: @escaping () -> Void = {}
) -> WatchMirrorCoordinator {
  let nowMs = { Int64(ProcessInfo.processInfo.systemUptime * 1000) }
  let transport = IOSWatchMirrorTransport(
    record: record, watchSession: watchSession, onWatchAppAvailable: onWatchAppAvailable
  )
  let mapTiles = WatchMapTileSender(
    scheduler: scheduler, nowMs: nowMs,
    fetch: { await MapTiles.shared.tile(z: $0.z, x: $0.x, y: $0.y) },
    transport: transport.mapTiles
  )
  return WatchMirrorCoordinator(
    scheduler: scheduler, nowMs: nowMs,
    snapshot: snapshot, isStale: isStale, groupFrame: groupFrame,
    transport: transport, sources: IOSWatchMirrorSources(),
    command: command, record: record, onNavigatingChanged: onNavigatingChanged,
    mapTiles: { mapTiles.update($0) }
  )
}

extension WatchMirrorCoordinator {
  func reloadSettings(from appData: AppDataRepository) -> Int? {
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "watch_settings_read", error: error)
      return nil
    }
    let hz = AppDataRepository.wearPushRateHz(settings["wearPushRateHz"] ?? nil)
      ?? AppDataRepository.defaultWearPushRateHz
    let strength = AppDataRepository.boardMoveStrengthPercent(settings["boardMoveStrengthPercent"] ?? nil)
    applySettings(WatchSettings(
      boardMoveStrengthPercent: strength,
      navArrowEnabled: (settings["wearNavArrowEnabled"] ?? nil) as? Bool ?? false,
      telemetryTrailEnabled: (settings["wearTelemetryTrailEnabled"] ?? nil) as? Bool ?? true,
      telemetryGroupEnabled: (settings["wearTelemetryGroupEnabled"] ?? nil) as? Bool ?? true,
      telemetryRouteEnabled: (settings["wearTelemetryRouteEnabled"] ?? nil) as? Bool ?? true,
      streetMapEnabled: (settings["wearStreetMapEnabled"] ?? nil) as? Bool ?? true,
      mapGaugesPercent: WatchMapGauges.percent(settings["wearMapGaugesPercent"] ?? nil) ?? WatchMapGauges.defaultPercent,
      distanceUnit: (settings["distanceUnit"] ?? nil) as? String == "mi" ? "mi" : "km",
      temperatureUnit: (settings["temperatureUnit"] ?? nil) as? String == "fahrenheit" ? "fahrenheit" : "celsius",
      timeFormat: (settings["timeFormat"] ?? nil) as? String == "12h" ? "12h" : "24h",
      tiltRatePercent: AppDataRepository.wearTiltRatePercent(settings["wearTiltRatePercent"] ?? nil) ?? watchDefaultTiltRatePercent
    ), intervalMs: Int64(1000 / hz))
    return strength
  }
}
