#if DEBUG
import VescapeCore
import Foundation

private let defaultUrlKey = "vescape.virtualHub.defaultUrl"
private let overrideUrlKey = "vescape.virtualHub.overrideUrl"
private let hubPort = 7878
private let hubRetryMs: Int64 = 2_000
private let worldMaxRetryMs: Int64 = 10_000
let virtualHubPingIntervalMs: Int64 = 5_000

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualHub.kt `VirtualHubStore`
/// @platform-diff The iOS Simulator shares the Mac's loopback, so a loopback Metro host is used as is;
/// Android maps it to 10.0.2.2 on an emulator.
internal enum VirtualHubStore {
  static var defaults: UserDefaults = .standard

  static func settings() -> VirtualHubSettings {
    let defaultUrl = defaults.string(forKey: defaultUrlKey)
    let overrideUrl = defaults.string(forKey: overrideUrlKey)
    return VirtualHubSettings(available: true, url: overrideUrl ?? defaultUrl, defaultUrl: defaultUrl, overrideUrl: overrideUrl)
  }

  static func setMetroHost(_ host: String?) -> VirtualHubSettings {
    let trimmed = host?.trimmingCharacters(in: .whitespaces) ?? ""
    store(trimmed.isEmpty ? nil : "http://\(trimmed):\(hubPort)", key: defaultUrlKey)
    return settings()
  }

  static func setOverrideUrl(_ url: String?) -> VirtualHubSettings? {
    var trimmed = url?.trimmingCharacters(in: .whitespaces) ?? ""
    while trimmed.hasSuffix("/") { trimmed.removeLast() }
    if trimmed.isEmpty {
      store(nil, key: overrideUrlKey)
    } else {
      guard isHubBaseUrl(trimmed) else { return nil }
      store(trimmed, key: overrideUrlKey)
    }
    return settings()
  }

  static func socketUrl(segment: String, query: [URLQueryItem] = []) -> URL? {
    guard let base = settings().url, var components = URLComponents(string: base) else { return nil }
    switch components.scheme {
    case "http": components.scheme = "ws"
    case "https": components.scheme = "wss"
    default: return nil
    }
    components.path = (components.path.hasSuffix("/") ? components.path : components.path + "/") + segment
    components.queryItems = query.isEmpty ? nil : query
    return components.url
  }

  private static func isHubBaseUrl(_ candidate: String) -> Bool {
    guard let components = URLComponents(string: candidate) else { return false }
    return ["http", "https"].contains(components.scheme?.lowercased())
      && components.host?.isEmpty == false
      && components.query == nil
      && components.fragment == nil
      && components.user == nil
  }

  private static func store(_ value: String?, key: String) {
    if let value { defaults.set(value, forKey: key) } else { defaults.removeObject(forKey: key) }
  }
}

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualHub.kt `VirtualHubDeviceKind`
internal enum VirtualHubDeviceKind {
  case board
  case battery

  var idPrefix: String { self == .board ? virtualBoardIdPrefix : virtualBatteryIdPrefix }
  var item: String { self == .board ? "board" : "battery" }
  var list: String { self == .board ? "boards" : "batteries" }
}

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualHub.kt `VirtualHubClient`
internal final class VirtualHubClient: VirtualHubScan {
  private let scheduler: Scheduler
  private let kind: VirtualHubDeviceKind
  private let onDevice: (VirtualHubDevice) -> Void
  private let onDeviceLost: (String) -> Void
  private let session = URLSession(configuration: .ephemeral)
  private var socket: URLSessionWebSocketTask?
  private var pinger: Cancellable?
  private var awaitingPong = false
  private var active = true
  private var reachable = false
  private var advertised = Set<String>()

  init(
    scheduler: Scheduler,
    kind: VirtualHubDeviceKind,
    onDevice: @escaping (VirtualHubDevice) -> Void,
    onDeviceLost: @escaping (String) -> Void
  ) {
    self.scheduler = scheduler
    self.kind = kind
    self.onDevice = onDevice
    self.onDeviceLost = onDeviceLost
    open()
  }

  func stop() {
    active = false
    closeSocket(with: .normalClosure)
    advertised.removeAll()
  }

  private func open() {
    guard active, socket == nil else { return }
    guard let url = VirtualHubStore.socketUrl(segment: "hub") else {
      retry()
      return
    }
    let task = session.webSocketTask(with: url)
    socket = task
    task.resume()
    receive(task)
    schedulePing(task)
  }

  private func retry() {
    guard active else { return }
    scheduler.postDelayed(hubRetryMs) { [weak self] in self?.open() }
  }

  private func schedulePing(_ task: URLSessionWebSocketTask) {
    pinger = scheduler.postDelayed(virtualHubPingIntervalMs) { [weak self] in
      guard let self, self.socket === task else { return }
      guard !self.awaitingPong else {
        self.onLost("ping timed out")
        return
      }
      self.awaitingPong = true
      task.sendPing { [weak self] error in
        self?.scheduler.post { [weak self] in
          guard let self, self.socket === task else { return }
          self.awaitingPong = false
          if let error { self.onLost(error.localizedDescription) }
        }
      }
      self.schedulePing(task)
    }
  }

  private func receive(_ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      self?.scheduler.post { [weak self] in
        guard let self, self.socket === task else { return }
        switch result {
        case let .failure(error):
          self.onLost(error.localizedDescription)
        case let .success(.string(text)):
          self.onOpen()
          self.onText(text)
          self.receive(task)
        case .success:
          self.receive(task)
        }
      }
    }
  }

  private func onOpen() {
    if !reachable { NSLog("[VescapeCore] virtual hub reachable") }
    reachable = true
  }

  private func onLost(_ reason: String) {
    closeSocket(with: .goingAway)
    if reachable { NSLog("[VescapeCore] virtual hub lost reason=%@", reason) }
    reachable = false
    withdrawAll(keeping: [])
    retry()
  }

  private func closeSocket(with code: URLSessionWebSocketTask.CloseCode) {
    pinger?.cancel()
    pinger = nil
    awaitingPong = false
    socket?.cancel(with: code, reason: nil)
    socket = nil
  }

  private func onText(_ text: String) {
    guard
      let data = text.data(using: .utf8),
      // intentional-suppression: an unreadable hub message is skipped
      let message = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { return }
    switch message["type"] as? String {
    case "advertise":
      if let device = message[kind.item] as? [String: Any] { onAdvertise(device) }
    case "withdraw":
      if let id = message["id"] as? String { withdraw(id) }
    case kind.list:
      let devices = message[kind.list] as? [[String: Any]] ?? []
      withdrawAll(keeping: Set(devices.filter { $0["powered"] as? Bool ?? true }.compactMap { $0["id"] as? String }))
    default:
      break
    }
  }

  private func onAdvertise(_ device: [String: Any]) {
    guard let id = device["id"] as? String, id.hasPrefix(kind.idPrefix) else { return }
    guard device["powered"] as? Bool ?? true else {
      withdraw(id)
      return
    }
    advertised.insert(id)
    onDevice(VirtualHubDevice(id: id, name: device["name"] as? String ?? id, rssi: (device["rssi"] as? NSNumber)?.intValue ?? -60))
  }

  private func withdraw(_ id: String) {
    if advertised.remove(id) != nil { onDeviceLost(id) }
  }

  private func withdrawAll(keeping: Set<String>) {
    advertised.subtracting(keeping).forEach(withdraw)
  }
}

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualHub.kt `VirtualWorldClient`
internal final class VirtualWorldClient: VirtualWorldHandle {
  private let scheduler: Scheduler
  private let onState: (VirtualWorldState) -> Void
  private let onLocation: (ReplayLocation) -> Void
  private let onHeading: (Double?) -> Void
  private let session = URLSession(configuration: .ephemeral)
  private var socket: URLSessionWebSocketTask?
  private var pinger: Cancellable?
  private var retryHandle: Cancellable?
  private var awaitingPong = false
  private var active = true
  private var reachable = false
  private var retryDelayMs: Int64 = hubRetryMs
  private var reportedState: VirtualWorldState?

  var isReachable: Bool { reachable }

  init(
    scheduler: Scheduler,
    onState: @escaping (VirtualWorldState) -> Void,
    onLocation: @escaping (ReplayLocation) -> Void,
    onHeading: @escaping (Double?) -> Void
  ) {
    self.scheduler = scheduler
    self.onState = onState
    self.onLocation = onLocation
    self.onHeading = onHeading
    open()
  }

  func reconnect() {
    guard active else { return }
    retryHandle?.cancel()
    retryHandle = nil
    retryDelayMs = hubRetryMs
    closeSocket(with: .normalClosure)
    if reachable {
      reachable = false
      resetReportedState()
    }
    reportedState = nil
    open()
  }

  func stop(notify: Bool) {
    active = false
    retryHandle?.cancel()
    retryHandle = nil
    closeSocket(with: .normalClosure)
    reachable = false
    if notify { resetReportedState() } else { reportedState = nil }
  }

  private func open() {
    guard active, socket == nil else { return }
    guard let url = VirtualHubStore.socketUrl(segment: "world") else {
      resetReportedState()
      scheduleRetry()
      return
    }
    let task = session.webSocketTask(with: url)
    socket = task
    task.resume()
    receive(task)
    schedulePing(task)
  }

  private func scheduleRetry() {
    guard active else { return }
    retryHandle?.cancel()
    let delay = retryDelayMs
    retryDelayMs = min(retryDelayMs * 2, worldMaxRetryMs)
    retryHandle = scheduler.postDelayed(delay) { [weak self] in
      guard let self else { return }
      self.retryHandle = nil
      self.open()
    }
  }

  private func schedulePing(_ task: URLSessionWebSocketTask) {
    pinger = scheduler.postDelayed(virtualHubPingIntervalMs) { [weak self] in
      guard let self, self.socket === task else { return }
      guard !self.awaitingPong else {
        self.onLost("ping timed out")
        return
      }
      self.awaitingPong = true
      task.sendPing { [weak self] error in
        self?.scheduler.post { [weak self] in
          guard let self, self.socket === task else { return }
          self.awaitingPong = false
          if let error { self.onLost(error.localizedDescription) }
        }
      }
      self.schedulePing(task)
    }
  }

  private func receive(_ task: URLSessionWebSocketTask) {
    task.receive { [weak self] result in
      self?.scheduler.post { [weak self] in
        guard let self, self.socket === task else { return }
        switch result {
        case let .failure(error):
          self.onLost(error.localizedDescription)
        case let .success(.string(text)):
          self.onOpen()
          self.onText(text)
          self.receive(task)
        case .success:
          self.receive(task)
        }
      }
    }
  }

  private func onOpen() {
    retryDelayMs = hubRetryMs
    if !reachable { NSLog("[VescapeCore] virtual world reachable") }
    reachable = true
  }

  private func onLost(_ reason: String) {
    closeSocket(with: .goingAway)
    if reachable { NSLog("[VescapeCore] virtual world lost reason=%@", reason) }
    reachable = false
    resetReportedState()
    scheduleRetry()
  }

  private func closeSocket(with code: URLSessionWebSocketTask.CloseCode) {
    pinger?.cancel()
    pinger = nil
    awaitingPong = false
    socket?.cancel(with: code, reason: nil)
    socket = nil
  }

  private func resetReportedState() {
    if reportedState == nil || reportedState?.gpsActive == true || reportedState?.headingDeg != nil {
      let cleared = VirtualWorldState(gpsActive: false, headingDeg: nil)
      reportedState = cleared
      onState(cleared)
    }
  }

  private func onText(_ text: String) {
    guard
      let data = text.data(using: .utf8),
      // intentional-suppression: an unreadable world message is skipped
      let message = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else { return }
    switch message["type"] as? String {
    case "world":
      let next = VirtualWorldState(
        gpsActive: message["gpsActive"] as? Bool ?? false,
        headingDeg: Self.finiteDouble(message["headingDeg"])
      )
      reportedState = next
      onState(next)
    case "fix":
      if let fix = (message["fix"] as? [String: Any]).flatMap(Self.location) {
        onLocation(fix)
      }
    case "heading":
      let headingDeg = Self.finiteDouble(message["headingDeg"])
      reportedState = VirtualWorldState(gpsActive: reportedState?.gpsActive ?? false, headingDeg: headingDeg)
      onHeading(headingDeg)
    default:
      break
    }
  }

  private static func finiteDouble(_ value: Any?) -> Double? {
    guard let number = (value as? NSNumber)?.doubleValue, number.isFinite else { return nil }
    return number
  }

  private static func location(_ fix: [String: Any]) -> ReplayLocation? {
    guard let latitude = finiteDouble(fix["latitude"]), let longitude = finiteDouble(fix["longitude"]) else {
      return nil
    }
    return ReplayLocation(
      t: 0,
      latitude: latitude,
      longitude: longitude,
      speedMps: finiteDouble(fix["speedMps"]),
      bearingDeg: finiteDouble(fix["bearingDeg"]),
      accuracyM: finiteDouble(fix["accuracyM"]),
      altitudeM: finiteDouble(fix["altitudeM"])
    )
  }
}
#endif
