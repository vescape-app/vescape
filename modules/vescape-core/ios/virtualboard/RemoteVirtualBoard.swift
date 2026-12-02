#if DEBUG
import VescapeCore
import Foundation

private let initialReopenDelayMs: Int64 = 1_000
private let maxReopenDelayMs: Int64 = 15_000
private let appReplacedClose = 4409
private let boardRemovedClose = 4404
private let httpNotFound = 404

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualBoards.kt `RemoteVirtualBoard`
internal final class RemoteVirtualBoard: VirtualBoardLink {
  private let deviceId: String
  private weak var listener: SessionTransportListener?
  private let scheduler: Scheduler
  private let onLocation: (ReplayLocation) -> Void
  private let session = URLSession(configuration: .ephemeral)

  private var socket: URLSessionWebSocketTask?
  private var socketOpen = false
  private var socketAnnounced = false
  private var closed = false
  private var wantLink = false
  private var reopenDelayMs = initialReopenDelayMs
  private var scanning = false
  private var linked = false
  private var link = 0
  private var pinger: Cancellable?

  init(
    deviceId: String,
    listener: SessionTransportListener,
    scheduler: Scheduler,
    onLocation: @escaping (ReplayLocation) -> Void
  ) {
    self.deviceId = deviceId
    self.listener = listener
    self.scheduler = scheduler
    self.onLocation = onLocation
    openSocket()
  }

  func connect(deviceId: String) { requestLink() }

  func reconnect() { requestLink() }

  func disconnect() {
    let wasActive = linked || wantLink
    link += 1
    linked = false
    wantLink = false
    if wasActive { sendText("disconnect") }
  }

  func startReconnectScan() {
    scanning = true
    sendText("scan")
  }

  func stopReconnectScan() {
    scanning = false
    sendText("stop-scan")
  }

  @discardableResult
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool {
    guard linked, let socket else { return false }
    socket.send(.data(Data(VescPacketCodec.encode(payload)))) { _ in }
    return true
  }

  @discardableResult
  func sendRemoteInput(_ payload: [UInt8], urgent: Bool) -> Bool { sendPayload(payload) }

  func close() {
    closed = true
    link += 1
    linked = false
    wantLink = false
    scanning = false
    pinger?.cancel()
    pinger = nil
    socket?.cancel(with: .normalClosure, reason: nil)
    socket = nil
    socketOpen = false
  }

  private func requestLink() {
    let wasActive = linked || wantLink
    link += 1
    linked = false
    wantLink = true
    if wasActive { sendText("disconnect") }
    sendText("connect")
  }

  private func openSocket() {
    guard !closed, socket == nil else { return }
    guard let socketUrl = VirtualHubStore.socketUrl(segment: "board", query: [URLQueryItem(name: "id", value: deviceId)]) else {
      scheduleReopen()
      return
    }
    if !socketAnnounced {
      Self.log("virtual board socket open id=\(deviceId) url=\(socketUrl.host ?? "?"):\(socketUrl.port ?? 0)")
    }
    socketAnnounced = true
    let task = session.webSocketTask(with: socketUrl)
    socket = task
    task.resume()
    task.sendPing { [weak self] error in
      self?.scheduler.post { [weak self] in
        guard let self, self.socket === task else { return }
        if let error { self.onSocketLost(error.localizedDescription, task: task) } else { self.onSocketOpen(task) }
      }
    }
  }

  private func onSocketOpen(_ task: URLSessionWebSocketTask) {
    socketOpen = true
    reopenDelayMs = initialReopenDelayMs
    sendText("hello", extra: ["platform": "ios"])
    if wantLink { sendText("connect") }
    if scanning { sendText("scan") }
    receive(task)
    schedulePing(task)
  }

  private func schedulePing(_ task: URLSessionWebSocketTask) {
    pinger = scheduler.postDelayed(virtualHubPingIntervalMs) { [weak self] in
      guard let self, self.socket === task else { return }
      task.sendPing { [weak self] error in
        guard let error else { return }
        self?.scheduler.post { [weak self] in
          guard let self, self.socket === task else { return }
          self.onSocketLost(error.localizedDescription, task: task)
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
          self.onSocketLost(error.localizedDescription, task: task)
        case let .success(.string(text)):
          self.onText(text)
          self.receive(task)
        case let .success(.data(data)):
          self.onBinary([UInt8](data))
          self.receive(task)
        case .success:
          self.receive(task)
        }
      }
    }
  }

  private func onSocketLost(_ reason: String, task: URLSessionWebSocketTask) {
    let closeCode = task.closeCode.rawValue
    let httpStatus = (task.response as? HTTPURLResponse)?.statusCode
    if socketOpen { Self.log("virtual board socket lost id=\(deviceId) reason=\(reason)") }
    socketOpen = false
    pinger?.cancel()
    pinger = nil
    socket?.cancel(with: .goingAway, reason: nil)
    socket = nil
    switch closeCode {
    case appReplacedClose:
      goneFor("Virtual Board taken over by another app")
    case boardRemovedClose:
      goneFor("Virtual Board removed from the Virtual Hub")
    case _ where httpStatus == httpNotFound:
      goneFor("Virtual Board removed from the Virtual Hub")
    default:
      if linked || wantLink { loseLink(message: "Virtual Hub unreachable") }
      scheduleReopen()
    }
  }

  private func goneFor(_ message: String) {
    Self.log("virtual board \(deviceId) gone: \(message)")
    closed = true
    scanning = false
    link += 1
    linked = false
    wantLink = false
    dispatch(link) { $0.onTransportFailure(code: VirtualBoardError.gone, message: message) }
  }

  private func scheduleReopen() {
    guard !closed else { return }
    scheduler.postDelayed(reopenDelayMs) { [weak self] in self?.openSocket() }
    reopenDelayMs = min(reopenDelayMs * 2, maxReopenDelayMs)
  }

  private func loseLink(message: String) {
    link += 1
    linked = false
    wantLink = false
    dispatch(link) { $0.onTransportDisconnected(intentional: false, status: nil, message: message) }
  }

  private func onText(_ text: String) {
    guard
      let data = text.data(using: .utf8),
      // intentional-suppression: an unreadable server message is logged and skipped
      let message = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else {
      Self.log("virtual board message unreadable")
      return
    }
    switch message["type"] as? String {
    case "ready":
      guard wantLink else { return }
      linked = true
      let current = link
      dispatch(current) { $0.onTransportConnected() }
      dispatch(current) { $0.onTransportSubscribing() }
      dispatch(current) { $0.onTransportReady() }
    case "lost":
      guard linked || wantLink else { return }
      loseLink(message: message["message"] as? String ?? "Virtual Board link lost")
    case "found":
      guard scanning else { return }
      scanning = false
      if !linked { requestLink() }
    case "fix":
      (message["fix"] as? [String: Any]).flatMap(Self.location).map(onLocation)
    default:
      break
    }
  }

  private func onBinary(_ bytes: [UInt8]) {
    guard linked else { return }
    dispatch(link) { $0.onTransportBytes(bytes) }
  }

  private func sendText(_ type: String, extra: [String: Any] = [:]) {
    guard socketOpen, let socket else { return }
    var body = extra
    body["type"] = type
    guard
      // intentional-suppression: the body holds only strings, so encoding cannot fail
      let data = try? JSONSerialization.data(withJSONObject: body),
      let text = String(data: data, encoding: .utf8)
    else { return }
    socket.send(.string(text)) { _ in }
  }

  private func dispatch(_ queuedOn: Int, _ call: @escaping (SessionTransportListener) -> Void) {
    scheduler.post { [weak self] in
      guard let self, self.link == queuedOn, let listener = self.listener else { return }
      call(listener)
    }
  }

  private static func location(_ fix: [String: Any]) -> ReplayLocation? {
    guard let latitude = fix["latitude"] as? Double, let longitude = fix["longitude"] as? Double else { return nil }
    return ReplayLocation(
      t: 0,
      latitude: latitude,
      longitude: longitude,
      speedMps: fix["speedMps"] as? Double,
      bearingDeg: fix["bearingDeg"] as? Double,
      accuracyM: fix["accuracyM"] as? Double,
      altitudeM: fix["altitudeM"] as? Double
    )
  }

  private static func log(_ message: String) { NSLog("[VescapeCore] %@", message) }
}
#endif
