import VescapeCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt
/// @platform-diff Android hosts the socket in its foreground service; iOS has no such process, so
/// the observer lives on `BoardSessionController` and rides the app's BLE/`location` background
/// modes: a backgrounded iPhone with neither active drops the connection until it returns.
internal final class RideTogetherObserver: NSObject {
  private let emit: (String, [String: Any?]) -> Void
  private let online: OnlineCapability
  private let scheduler: Scheduler

  private lazy var session = URLSession(
    configuration: .default,
    delegate: self,
    delegateQueue: nil
  )

  private var webSocket: RideTogetherSocket?
  private var serverUrl: String?
  private var reconnectAttempt = 0
  private var penalizedBackoff = false
  private var openedAtMs: Int64?
  private var stopped = true
  private var signalNotices = RiderSignalNotices()
  private var hazardCues = RideHazardCues()
  private var lookingAround = false
  private var relayFeatures: Set<String> = []
  private var lastSignalAvailability: [String: Bool]?
  private var lastConnection = "idle"
  private var onlineUnsub: (() -> Void)?
  private var networkUnsub: (() -> Void)?
  private var awaitingPong = false
  private var reconnectWork: Cancellable?
  private var heartbeatWork: Cancellable?
  private var pingWork: Cancellable?

  private let onCue: (String) -> Void
  private let ownLocation: () -> (lat: Double, lng: Double)?
  private let signalContext: () -> RiderSignalContext
  private let makeSocket: ((URLRequest) -> RideTogetherSocket)?
  private var socketCredential: DeviceCredential?
  private var missedRetryWork: Cancellable?
  private var ridersFlushWork: Cancellable?
  private let deviceCredential: () -> DeviceCredential?
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `watchNetwork`
  private let watchNetwork: (@escaping () -> Void) -> () -> Void
  private let lastKnownLocation: () -> (lat: Double, lng: Double)?
  private let now: () -> Int64
  private let jitter: () -> Double
  private var expiryWork: Cancellable?

  private var publicRide: PublicRide!

  init(
    emit: @escaping (String, [String: Any?]) -> Void,
    online: OnlineCapability,
    scheduler: Scheduler = MainQueueScheduler(),
    onCue: @escaping (String) -> Void = { _ in },
    ownLocation: @escaping () -> (lat: Double, lng: Double)? = { nil },
    signalContext: @escaping () -> RiderSignalContext = { RiderSignalContext(fix: nil, insidePrivacyZone: true) },
    deviceCredential: @escaping () -> DeviceCredential? = { nil },
    onPublicRideDemandChanged: @escaping () -> Void = {},
    persistPublicRide: @escaping (PublicRideSwitch) -> Void = { _ in },
    lastKnownLocation: @escaping () -> (lat: Double, lng: Double)? = { nil },
    now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
    jitter: @escaping () -> Double = { Double.random(in: 0..<1) },
    watchNetwork: @escaping (@escaping () -> Void) -> () -> Void = { _ in {} },
    makeSocket: ((URLRequest) -> RideTogetherSocket)? = nil
  ) {
    self.deviceCredential = deviceCredential
    self.watchNetwork = watchNetwork
    self.lastKnownLocation = lastKnownLocation
    self.now = now
    self.jitter = jitter
    self.signalContext = signalContext
    self.makeSocket = makeSocket
    self.onCue = onCue
    self.ownLocation = ownLocation
    self.emit = emit
    self.online = online
    self.scheduler = scheduler
    super.init()
    publicRide = PublicRide(
      now: now,
      persist: persistPublicRide,
      scheduleExpiry: { [weak self] delay in
        guard let self else { return }
        self.expiryWork?.cancel()
        self.expiryWork = delay.map { delay in
          scheduler.postDelayed(delay) { [weak self] in self?.publicRide.expire() }
        }
      },
      emit: { [weak self] name, payload in
        emit(name, payload)
        if name == "onPublicRideStatus" { self?.refreshSignalAvailability() }
      },
      send: { [weak self] frame in
        guard let self, self.linkOpen, let ws = self.webSocket else { return false }
        self.send(ws, frame)
        return true
      },
      scheduleMissedRetry: { [weak self] delay in
        guard let self else { return }
        self.missedRetryWork?.cancel()
        self.missedRetryWork = delay.map { delay in
          scheduler.postDelayed(delay) { [weak self] in
            guard let self else { return }
            self.webSocket?.close()
            self.scheduleReconnect()
          }
        }
      },
      scheduleRidersFlush: { [weak self] delay in
        guard let self else { return }
        self.ridersFlushWork?.cancel()
        self.ridersFlushWork = delay.map { delay in
          scheduler.postDelayed(delay) { [weak self] in self?.publicRide.flushRiders() }
        }
      },
      onPublicRideDemandChanged: { [weak self] in
        onPublicRideDemandChanged()
        scheduler.post { [weak self] in
          guard let self, self.publicRide.needsLink else { return }
          self.retryNow(restartPending: false)
        }
      },
      onPins: { [weak self] signals, hazards, relayNow in
        self?.onPublicPins(signals, hazards: hazards, relayNow: relayNow)
      },
      onCue: onCue
    )
  }

  var active: Bool { !stopped }

  var publicRideNeedsLink: Bool { publicRide.needsLink }
  var publicRideNeedsGps: Bool { publicRide.needsGps }

  var watchRoster: RideTogetherRoster? { stopped ? nil : publicRide.nearbyRoster }

  func start(_ url: String) {
    if !stopped && url == serverUrl {
      resyncNow()
      retryNow(restartPending: false)
      return
    }
    if serverUrl != nil && serverUrl != url { publicRide.discardMissed() }
    stopped = false
    serverUrl = url
    reconnectAttempt = 0
    penalizedBackoff = false
    onlineUnsub?()
    onlineUnsub = online.addListener { [weak self] in self?.onOnlineChanged() }
    networkUnsub?()
    networkUnsub = watchNetwork { [weak self] in
      self?.onMain { [weak self] in self?.retryNow(restartPending: true) }
    }
    connect()
    publicRide.resync()
  }

  func stop() {
    stopped = true
    openedAtMs = nil
    penalizedBackoff = false
    cancelReconnect()
    onlineUnsub?()
    onlineUnsub = nil
    networkUnsub?()
    networkUnsub = nil
    webSocket?.close()
    webSocket = nil
    relayFeatures = []
    lastSignalAvailability = nil
    stopHeartbeat()
    stopPing()
    publicRide.linkLost()
    emitConnection("idle")
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `resync`
  func resync() {
    onMain { [self] in
      guard !stopped else { return }
      resyncNow()
      retryNow(restartPending: false)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `replayEvent`
  func replayEvent(_ name: String) {
    onMain { [self] in
      guard !stopped else { return }
      switch name {
      case "onRideTogetherConnection":
        emitConnection(lastConnection)
      case "onRideTogetherSignalAvailability":
        lastSignalAvailability = nil
        refreshSignalAvailability()
      case "onPublicRideStatus":
        publicRide.emitCurrentStatus()
      case "onPublicRiders":
        publicRide.emitCurrentRiders()
      case "onPublicPins":
        publicRide.emitCurrentPins()
      case "onRecentRiders":
        publicRide.emitCurrentRecentRiders()
      default:
        break
      }
    }
  }

  private func resyncNow() {
    emitConnection(lastConnection)
    lastSignalAvailability = nil
    refreshSignalAvailability()
    publicRide.resync()
  }

  private func retryNow(restartPending: Bool) {
    guard !stopped, !online.onlineBlocked, lastConnection != "blocked", !linkOpen else { return }
    if webSocket != nil && !restartPending { return }
    reconnectAttempt = 0
    penalizedBackoff = false
    connect()
  }

  private func dropSocket() {
    cancelReconnect()
    stopPing()
    openedAtMs = nil
    guard let previous = webSocket else { return }
    webSocket = nil
    previous.close()
    stopHeartbeat()
    publicRide.linkLost()
  }

  private func onOnlineChanged() {
    if stopped { return }
    if online.onlineBlocked {
      tearDownForBlock()
    } else if webSocket == nil {
      connect()
    }
  }

  private func tearDownForBlock() {
    cancelReconnect()
    openedAtMs = nil
    webSocket?.close()
    webSocket = nil
    reconnectAttempt = 0
    penalizedBackoff = false
    stopHeartbeat()
    stopPing()
    publicRide.linkLost()
    publicRide.clearRecentRiders()
    emitConnection("blocked")
  }

  private var linkOpen: Bool { webSocket != nil && lastConnection == "connected" }

  private func isCurrentSocket(_ task: RideTogetherSocket) -> Bool {
    !stopped && !online.onlineBlocked && webSocket === task
  }

  func sendSignal(_ kind: String) {
    sendPin(kind, RiderSignalKind(rawValue: kind))
  }

  func sendHazard(_ kind: String) {
    sendPin(kind, RideHazardKind(rawValue: kind))
  }

  private func sendPin<Kind: PinKind>(_ wire: String, _ kind: Kind?) {
    onMain { [self] in
      guard let kind, let intent = RiderSignals.sendIntent(kind, signalContext()) else {
        NSLog("[RideTogether] pin rejected: kind=\(wire), unknown kind or no recent fix")
        return
      }
      submitPin(intent)
    }
  }

  func clearSignal() {
    onMain { [self] in submitPin(.clear(.signal)) }
  }

  func clearHazard() {
    onMain { [self] in submitPin(.clear(.hazard)) }
  }

  func refreshSignalAvailability() {
    onMain { [self] in
      guard !stopped else { return }
      let context = signalContext()
      let isPublic = publicRide.canPin
      let availability = [
        "supported": isPublic,
        "hazardsSupported": isPublic,
        "insidePrivacyZone": context.insidePrivacyZone,
        "hasRecentFix": context.fix != nil,
      ]
      guard availability != lastSignalAvailability else { return }
      lastSignalAvailability = availability
      emit("onRideTogetherSignalAvailability", availability)
    }
  }

  func onFix(lat: Double, lng: Double) {
    onMain { [self] in
      guard !stopped else { return }
      if let cue = hazardCues.fix(lat: lat, lng: lng, relayNow: publicRide.relayNow()) { onCue(cue) }
      if lookingAround { publicRide.followNearby((lat: lat, lng: lng)) }
    }
  }

  private func submitPin(_ intent: RiderPinIntent) {
    guard !stopped else { return }
    _ = publicRide.submitPin(intent)
  }

  func pushPresence(_ presence: RiderPresence) {
    onMain { [self] in
      guard !stopped else { return }
      if let atMs = presence.atMs { publicRide.position(presence, atMs: atMs) }
    }
  }

  func loadPublicRide(_ stored: PublicRideSwitch, accountId: String?) {
    onMain { [self] in publicRide.load(stored, accountId: accountId) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `setPublicRide`
  func setPublicRide(on: Bool, until: Int64?) {
    onMain { [self] in
      if !publicRide.setActive(on: on, until: until) { publicRide.resync() }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `setPublicRideVisibility`
  func setPublicRideVisibility(_ visibility: PublicRideVisibility) {
    onMain { [self] in
      if !publicRide.setVisibility(visibility) { publicRide.resync() }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `setManualPublicRideSharing`
  func setManualPublicRideSharing(_ enabled: Bool) {
    onMain { [self] in publicRide.setManualSharing(enabled) }
  }

  func setBoardConnected(_ connected: Bool) {
    onMain { [self] in publicRide.setBoardConnected(connected) }
  }

  func setAccount(_ accountId: String?) {
    onMain { [self] in
      let changed = publicRide.setAccount(accountId)
      let credential = deviceCredential()
      guard !stopped, changed || credential?.token != socketCredential?.token || credential?.serverUrl != socketCredential?.serverUrl else { return }
      reconnectAttempt = 0
      penalizedBackoff = false
      if let ws = webSocket {
        webSocket = nil
        ws.close()
        scheduleReconnect()
      } else if !online.onlineBlocked && lastConnection != "blocked" {
        connect()
      }
    }
  }

  func watchPublicRiders() {
    onMain { [self] in
      lookingAround = true
      guard let point = ownLocation() ?? lastKnownLocation() else {
        NSLog("[RideTogether] look-around waits for a fix: no known position")
        return
      }
      publicRide.watchNearby(point)
    }
  }

  func stopWatchingPublicRiders() {
    onMain { [self] in
      lookingAround = false
      publicRide.stopWatchingNearby()
    }
  }

  private func connect() {
    guard let url = serverUrl, !stopped else { return }
    dropSocket()
    if online.onlineBlocked {
      emitConnection("blocked")
      return
    }
    let credential = deviceCredential()
    socketCredential = credential.flatMap {
      !$0.token.isEmpty && RideTogetherOnlineGate.webSocketUrl(serverBaseUrl: $0.serverUrl) == url ? $0 : nil
    }
    guard let request = RideTogetherOnlineGate.buildObserveRequest(
      url: url, appVersion: online.appVersion, deviceToken: socketCredential?.token
    ) else {
      NSLog("[RideTogether] observe URL is not usable: \(url)")
      return
    }
    emitConnection("connecting")
    let task = makeSocket?(request) ?? session.webSocketTask(with: request)
    webSocket = task
    task.open()
    receive(on: task)
    pingWork = scheduler.postDelayed(Int64(Self.connectTimeoutSeconds * 1000)) { [weak self] in
      guard let self, self.isCurrentSocket(task), self.lastConnection != "connected" else { return }
      NSLog("[RideTogether] relay handshake timed out; reconnecting")
      self.dropDeadLink(task)
    }
  }

  private func receive(on task: RideTogetherSocket) {
    task.receiveText { [weak self] result in
      guard let self else { return }
      switch result {
      case .success(let text):
        self.onMain {
          guard self.isCurrentSocket(task) else { return }
          if let text { self.handleMessage(text) }
        }
        self.receive(on: task)
      case .failure:
        break
      }
    }
  }

  func onOpen(_ task: RideTogetherSocket) {
    onMain { [self] in
      guard isCurrentSocket(task) else { return }
      openedAtMs = now()
      stopPing()
      schedulePing()
      emitConnection("connected")
    }
  }

  func onClosed(_ task: RideTogetherSocket, responseCode: Int?, closeCode: Int? = nil) {
    onMain { [self] in
      guard isCurrentSocket(task) else { return }
      if responseCode == RideTogetherOnlineGate.versionRejectionCode {
        online.refresh()
        tearDownForBlock()
        return
      }
      let serverPenalized =
        responseCode == Self.rateLimitStatusCode ||
        closeCode == Self.closeCodeReplaced ||
        closeCode == Self.closeCodeRevoked
      if let closeCode, closeCode == Self.closeCodeReplaced || closeCode == Self.closeCodeRevoked {
        NSLog("[RideTogether] relay closed socket: code=\(closeCode)")
      }
      scheduleReconnect(penalize: serverPenalized)
    }
  }

  private func scheduleReconnect(penalize: Bool = false) {
    let stable = !penalize && openedAtMs.map { now() - $0 >= Self.stableConnectionMs } == true
    openedAtMs = nil
    webSocket = nil
    stopPing()
    if stopped { return }
    stopHeartbeat()
    publicRide.linkLost()
    emitConnection("disconnected")
    if penalize {
      if !penalizedBackoff { reconnectAttempt = 0 }
      penalizedBackoff = true
    } else if stable {
      reconnectAttempt = 0
      penalizedBackoff = false
    }
    let delays: [TimeInterval]
    if penalizedBackoff {
      delays = Self.penalizedReconnectDelaysSeconds
    } else if publicRide.needsLink {
      delays = Self.sharingReconnectDelaysSeconds
    } else {
      delays = Self.idleReconnectDelaysSeconds
    }
    let base = delays[min(reconnectAttempt, delays.count - 1)]
    let clampedJitter = min(max(jitter(), 0), 1)
    let factor = 1.0 - Self.jitterFraction + 2.0 * Self.jitterFraction * clampedJitter
    let delayMs = max(Int64((base * factor * 1000).rounded()), 1)
    reconnectAttempt += 1
    cancelReconnect()
    reconnectWork = scheduler.postDelayed(delayMs) { [weak self] in self?.connect() }
  }

  private func cancelReconnect() {
    reconnectWork?.cancel()
    reconnectWork = nil
  }

  private func handleMessage(_ text: String) {
    guard let data = text.data(using: .utf8),
          // intentional-suppression: malformed inbound frames are logged and discarded
          let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    else {
      NSLog("[RideTogether] Discarding malformed Ride Together frame")
      return
    }
    switch json["type"] as? String {
    case "snapshot":
      relayFeatures = Set((json["features"] as? [Any] ?? []).compactMap { $0 as? String })
      refreshSignalAvailability()
      publicRide.linkReady(features: relayFeatures, authenticatedAccount: socketCredential?.accountId)
    case "error":
      if let message = json["message"] as? String, !message.isEmpty {
        publicRide.handleError(message)
        emit("onRideTogetherError", ["message": message])
      }
    case let type?:
      if publicRide.handle(type: type, json: json) && publicRide.riding { startHeartbeat() }
    default:
      break
    }
  }

  private func send(_ task: RideTogetherSocket, _ frame: [String: Any], onFailure: (() -> Void)? = nil) {
    let text: String
    do {
      let data = try JSONSerialization.data(withJSONObject: frame)
      guard let encoded = String(data: data, encoding: .utf8) else {
        throw CocoaError(.fileReadInapplicableStringEncoding)
      }
      text = encoded
    } catch {
      UnexpectedNativeError.report(operation: "ride_together_frame_encode", category: "encode_failed", error: error)
      return
    }
    task.sendText(text) { [weak self] error in
      guard let error, let self else { return }
      self.onMain {
        onFailure?()
        guard self.isCurrentSocket(task) else { return }
        NSLog("[RideTogether] send failed: \(error.localizedDescription)")
        self.scheduleReconnect()
      }
    }
  }

  private func riderView(_ obj: [String: Any]?, signal: RiderSignal?, hazard: RideHazard?) -> [String: Any?]? {
    guard let obj, let id = obj["id"] as? String, !id.isEmpty else { return nil }
    return [
      "id": id,
      "name": obj["name"] as? String ?? "",
      "presence": Self.presenceMap(obj["presence"] as? [String: Any]),
      "trail": Self.trailList(obj["trail"] as? [Any]),
      "stale": obj["stale"] as? Bool ?? false,
      "away": obj["away"] as? Bool ?? false,
      "lastSeen": (obj["lastSeen"] as? NSNumber)?.int64Value ?? 0,
      "signal": signal?.toMap(),
      "hazard": hazard?.toMap(),
    ]
  }

  static func trailList(_ arr: [Any]?) -> [[String: Any?]]? {
    guard let arr else { return nil }
    return arr.compactMap { entry in
      guard let point = entry as? [String: Any] else { return nil }
      return ["lat": point.double("lat") ?? 0, "lng": point.double("lng") ?? 0]
    }
  }

  static func presenceMap(_ obj: [String: Any]?) -> [String: Any?]? {
    guard let obj,
      let lat = obj.double("lat"), lat.isFinite,
      let lng = obj.double("lng"), lng.isFinite
    else { return nil }
    return [
      "lat": lat,
      "lng": lng,
      "heading": obj.double("heading"),
      "speed": obj.double("speed"),
      "soc": obj.double("soc"),
      "motorTemp": obj.double("motorTemp"),
      "ctrlTemp": obj.double("ctrlTemp"),
      "phoneBattery": obj.double("phoneBattery"),
      "boardName": (obj["boardName"] as? String).flatMap { $0.isEmpty ? nil : $0 },
      "target": (obj["target"] as? [String: Any]).map {
        ["lat": $0.double("lat") ?? 0, "lng": $0.double("lng") ?? 0]
      },
    ]
  }

  static func rosterRider(_ view: [String: Any?]) -> RideTogetherRosterRider? {
    guard let id = view["id"] as? String else { return nil }
    let presence = view["presence"] as? [String: Any?]
    let lat = presence?["lat"] as? Double
    let lng = presence?["lng"] as? Double
    return RideTogetherRosterRider(
      id: id,
      name: view["name"] as? String ?? "",
      position: lat.flatMap { lat in lng.map { WatchGeoPoint(latitude: lat, longitude: $0) } },
      stale: view["stale"] as? Bool ?? false,
      away: view["away"] as? Bool ?? false,
      lastSeenMs: view["lastSeen"] as? Int64 ?? 0,
      soc: presence?["soc"] as? Double,
      motorTempC: presence?["motorTemp"] as? Double,
      ctrlTempC: presence?["ctrlTemp"] as? Double
    )
  }

  // @parity /modules/vescape-core/src/index.ts `RideTogetherConnectionState`
  private func emitConnection(_ state: String) {
    lastConnection = state
    emit("onRideTogetherConnection", ["state": state])
  }

  private func onPublicPins(_ signals: [SignalRider], hazards: [String: RideHazard], relayNow: Int64?) {
    hazardCues.roster(hazards)
    let localNow = Int64(Date().timeIntervalSince1970 * 1000)
    let update = signalNotices.roster(signals, ownRiderId: nil, relayNow: relayNow, localNow: localNow)
    update.clears.forEach { RideNotices.shared.clear(key: $0) }
    update.posts.forEach { RideNotices.shared.post(key: $0.key, content: $0.content, revision: $0.revision) }
  }

  private func startHeartbeat() {
    stopHeartbeat()
    scheduleHeartbeat()
  }

  private func scheduleHeartbeat() {
    heartbeatWork = scheduler.postDelayed(Int64(Self.heartbeatIntervalSeconds * 1000)) { [weak self] in
      guard let self, !self.stopped, let ws = self.webSocket,
            self.publicRide.riding
      else { return }
      self.refreshSignalAvailability()
      self.send(ws, ["type": "heartbeat"])
      self.scheduleHeartbeat()
    }
  }

  private func stopHeartbeat() {
    heartbeatWork?.cancel()
    heartbeatWork = nil
  }

  private func schedulePing() {
    pingWork = scheduler.postDelayed(Int64(Self.pingIntervalSeconds * 1000)) { [weak self] in
      guard let self, let ws = self.webSocket, self.isCurrentSocket(ws) else { return }
      if self.awaitingPong {
        NSLog("[RideTogether] relay missed a pong; reconnecting")
        self.dropDeadLink(ws)
        return
      }
      self.awaitingPong = true
      self.schedulePing()
      ws.ping { [weak self] error in
        self?.onMain { [weak self] in
          guard let self, self.isCurrentSocket(ws) else { return }
          if error == nil {
            self.awaitingPong = false
          } else {
            self.dropDeadLink(ws)
          }
        }
      }
    }
  }

  private func dropDeadLink(_ ws: RideTogetherSocket) {
    webSocket = nil
    ws.close()
    scheduleReconnect()
  }

  private func stopPing() {
    pingWork?.cancel()
    pingWork = nil
    awaitingPong = false
  }

  private func onMain(_ block: @escaping () -> Void) {
    if Thread.isMainThread { block() } else { DispatchQueue.main.async(execute: block) }
  }

  private static let closeCodeReplaced = 4001
  private static let closeCodeRevoked = 4002
  private static let rateLimitStatusCode = 429
  private static let pingIntervalSeconds: TimeInterval = 5
  private static let connectTimeoutSeconds: TimeInterval = 5
  private static let heartbeatIntervalSeconds: TimeInterval = 3
  private static let stableConnectionMs: Int64 = 15_000
  private static let jitterFraction = 0.25
  private static let sharingReconnectDelaysSeconds: [TimeInterval] = [0.5, 1, 2, 3]
  private static let idleReconnectDelaysSeconds: [TimeInterval] = [1, 2, 5, 10, 30, 60]
  private static let penalizedReconnectDelaysSeconds: [TimeInterval] = [5, 10, 30, 60]
}

extension RideTogetherObserver: URLSessionWebSocketDelegate {
  func urlSession(
    _ session: URLSession,
    webSocketTask: URLSessionWebSocketTask,
    didOpenWithProtocol protocol: String?
  ) {
    onOpen(webSocketTask)
  }

  func urlSession(
    _ session: URLSession,
    webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
    reason: Data?
  ) {
    onClosed(webSocketTask, responseCode: nil, closeCode: closeCode.rawValue)
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let webSocketTask = task as? URLSessionWebSocketTask else { return }
    if let error { NSLog("[RideTogether] observe WS failure: \(error.localizedDescription)") }
    onClosed(webSocketTask, responseCode: (task.response as? HTTPURLResponse)?.statusCode, closeCode: nil)
  }
}

protocol RideTogetherSocket: AnyObject {
  func open()
  func sendText(_ text: String, completion: @escaping (Error?) -> Void)
  func receiveText(_ completion: @escaping (Result<String?, Error>) -> Void)
  func ping(_ completion: @escaping (Error?) -> Void)
  func close()
}

extension URLSessionWebSocketTask: RideTogetherSocket {
  func open() { resume() }

  func sendText(_ text: String, completion: @escaping (Error?) -> Void) {
    send(.string(text), completionHandler: completion)
  }

  func receiveText(_ completion: @escaping (Result<String?, Error>) -> Void) {
    receive { result in
      completion(result.map { message in
        if case .string(let text) = message { return text }
        return nil
      })
    }
  }

  func ping(_ completion: @escaping (Error?) -> Void) { sendPing(pongReceiveHandler: completion) }

  func close() { cancel(with: .normalClosure, reason: nil) }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `TargetPoint`
internal struct TargetPoint {
  let lat: Double
  let lng: Double
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/RideTogetherObserver.kt `RiderPresence`
internal struct RiderPresence {
  let lat: Double
  let lng: Double
  var heading: Double?
  var speed: Double?
  var soc: Double?
  var motorTemp: Double?
  var ctrlTemp: Double?
  var phoneBattery: Double?
  var boardName: String?
  var target: TargetPoint?
  var atMs: Int64?

  func toJson() -> [String: Any] {
    var json: [String: Any] = ["lat": lat, "lng": lng]
    if let heading { json["heading"] = heading }
    if let speed { json["speed"] = speed }
    if let soc { json["soc"] = soc }
    if let motorTemp { json["motorTemp"] = motorTemp }
    if let ctrlTemp { json["ctrlTemp"] = ctrlTemp }
    if let phoneBattery { json["phoneBattery"] = phoneBattery }
    if let boardName { json["boardName"] = boardName }
    if let target { json["target"] = ["lat": target.lat, "lng": target.lng] }
    return json
  }
}

private extension [String: Any] {
  func double(_ key: String) -> Double? { (self[key] as? NSNumber)?.doubleValue }
}
