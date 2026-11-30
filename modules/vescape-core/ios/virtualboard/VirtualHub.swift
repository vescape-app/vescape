#if DEBUG
import Foundation

private let defaultUrlKey = "vescape.virtualHub.defaultUrl"
private let overrideUrlKey = "vescape.virtualHub.overrideUrl"
private let hubPort = 7878
private let hubRetryMs: Int64 = 2_000

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualHub.kt `VirtualHubStore`
/// @platform-diff The iOS Simulator shares the Mac's loopback, so a loopback Metro host is used as is;
/// Android maps it to 10.0.2.2 on an emulator.
internal enum VirtualHubStore {
  static func settings() -> VirtualHubSettings {
    let defaults = UserDefaults.standard
    let defaultUrl = defaults.string(forKey: defaultUrlKey)
    let overrideUrl = defaults.string(forKey: overrideUrlKey)
    return VirtualHubSettings(available: true, url: overrideUrl ?? defaultUrl, defaultUrl: defaultUrl, overrideUrl: overrideUrl)
  }

  static func setMetroHost(_ host: String?) -> VirtualHubSettings {
    let trimmed = host?.trimmingCharacters(in: .whitespaces) ?? ""
    store(trimmed.isEmpty ? nil : "http://\(trimmed):\(hubPort)", key: defaultUrlKey)
    return settings()
  }

  static func setOverrideUrl(_ url: String?) -> VirtualHubSettings {
    var trimmed = url?.trimmingCharacters(in: .whitespaces) ?? ""
    while trimmed.hasSuffix("/") { trimmed.removeLast() }
    store(trimmed.isEmpty ? nil : trimmed, key: overrideUrlKey)
    return settings()
  }

  static func socketUrl(path: String, query: [URLQueryItem] = []) -> URL? {
    guard let base = settings().url, var components = URLComponents(string: base + path) else { return nil }
    switch components.scheme {
    case "http": components.scheme = "ws"
    case "https": components.scheme = "wss"
    default: return nil
    }
    if !query.isEmpty { components.queryItems = query }
    return components.url
  }

  private static func store(_ value: String?, key: String) {
    if let value { UserDefaults.standard.set(value, forKey: key) } else { UserDefaults.standard.removeObject(forKey: key) }
  }
}

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualHub.kt `VirtualHubClient`
internal final class VirtualHubClient: VirtualHubScan {
  private let scheduler: Scheduler
  private let onDevice: (VirtualHubDevice) -> Void
  private let session = URLSession(configuration: .ephemeral)
  private var socket: URLSessionWebSocketTask?
  private var active = true
  private var reachable = false

  init(scheduler: Scheduler, onDevice: @escaping (VirtualHubDevice) -> Void) {
    self.scheduler = scheduler
    self.onDevice = onDevice
    open()
  }

  func stop() {
    active = false
    socket?.cancel(with: .normalClosure, reason: nil)
    socket = nil
  }

  private func open() {
    guard active, socket == nil else { return }
    guard let url = VirtualHubStore.socketUrl(path: "/hub") else {
      retry()
      return
    }
    let task = session.webSocketTask(with: url)
    socket = task
    task.resume()
    receive(task)
  }

  private func retry() {
    guard active else { return }
    scheduler.postDelayed(hubRetryMs) { [weak self] in self?.open() }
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
    socket?.cancel(with: .goingAway, reason: nil)
    socket = nil
    if reachable { NSLog("[VescapeCore] virtual hub lost reason=%@", reason) }
    reachable = false
    retry()
  }

  private func onText(_ text: String) {
    guard
      let data = text.data(using: .utf8),
      // intentional-suppression: an unreadable hub message is skipped
      let message = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
      message["type"] as? String == "advertise",
      let board = message["board"] as? [String: Any],
      let id = board["id"] as? String,
      isVirtualBoardId(id),
      board["powered"] as? Bool ?? true
    else { return }
    onDevice(VirtualHubDevice(id: id, name: board["name"] as? String ?? id, rssi: (board["rssi"] as? NSNumber)?.intValue ?? -60))
  }
}
#endif
