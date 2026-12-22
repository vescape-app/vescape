#if DEBUG
import VescapeCore
import Foundation

private let defaultUrlKey = "vescape.virtualHub.defaultUrl"
private let overrideUrlKey = "vescape.virtualHub.overrideUrl"
private let hubPort = 7878
private let hubRetryMs: Int64 = 2_000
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
#endif
