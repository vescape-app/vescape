import VescapeCore
import Foundation
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationHarness.kt `CoreIntegrationCase`
struct CoreIntegrationCase: Decodable {
  let label: String
  let hubUrl: URL
  let boardId: String
  let spareBoardId: String
  let vesc: String
  let refloat: String
  let refloatBase: String
  let results: [String: String]
}

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationHarness.kt `CallFailure`
struct CallFailure: LocalizedError {
  let code: String
  let message: String

  var errorDescription: String? { "\(code): \(message)" }
}

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationHarness.kt `HubControl`
struct HubControl {
  let hubUrl: URL

  @discardableResult
  func command(_ boardId: String, _ line: String) async throws -> [String: Any] {
    try await call("POST", "/api/boards/\(boardId)/command", body: ["line": line])
  }

  func power(_ boardId: String, on: Bool) async throws {
    _ = try await call("POST", "/api/boards/\(boardId)/power", body: ["on": on])
  }

  func create(vesc: String, refloat: String, name: String) async throws -> String {
    let board = try await call(
      "POST", "/api/boards", body: ["vesc": vesc, "refloat": "refloat-\(refloat)", "name": name]
    )
    guard let id = board["id"] as? String else { throw TestFailure("Hub returned no board id") }
    return id
  }

  func remove(_ boardId: String) async throws {
    _ = try await call("DELETE", "/api/boards/\(boardId)", body: nil)
  }

  func status(_ boardId: String) async throws -> [String: Any] {
    let state = try await call("GET", "/api/boards/\(boardId)/state", body: nil)
    guard let board = state["board"] as? [String: Any] else { throw TestFailure("Hub state has no board") }
    return board
  }

  func socketUrl(_ boardId: String) throws -> URL {
    guard var components = URLComponents(url: hubUrl.appendingPathComponent("board"), resolvingAgainstBaseURL: false)
    else { throw TestFailure("Invalid Virtual Hub URL") }
    components.scheme = components.scheme == "https" ? "wss" : "ws"
    components.queryItems = [URLQueryItem(name: "id", value: boardId)]
    guard let url = components.url else { throw TestFailure("Invalid board socket URL") }
    return url
  }

  func receivedCommands(_ boardId: String, sinceMs: Int64) async throws -> [String] {
    guard var components = URLComponents(url: hubUrl.appendingPathComponent("api/boards/\(boardId)/traffic"), resolvingAgainstBaseURL: false)
    else { throw TestFailure("Invalid traffic URL") }
    components.queryItems = [URLQueryItem(name: "sinceMs", value: String(sinceMs))]
    guard let url = components.url else { throw TestFailure("Invalid traffic URL") }
    let data = try await send(URLRequest(url: url), "GET", "/api/boards/\(boardId)/traffic")
    let traffic = try JSONSerialization.jsonObject(with: data) as? [[String: Any]] ?? []
    return traffic.filter { $0["direction"] as? String == "rx" }.compactMap { $0["command"] as? String }
  }

  private func call(_ method: String, _ path: String, body: [String: Any]?) async throws -> [String: Any] {
    var request = URLRequest(url: hubUrl.appendingPathComponent(path))
    request.httpMethod = method
    request.timeoutInterval = 30
    if let body {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONSerialization.data(withJSONObject: body)
    }
    let data = try await send(request, method, path)
    if data.isEmpty { return [:] }
    return try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
  }

  private func send(_ request: URLRequest, _ method: String, _ path: String) async throws -> Data {
    var request = request
    request.httpMethod = method
    request.timeoutInterval = 30
    let (data, response) = try await URLSession.shared.data(for: request)
    let status = (response as? HTTPURLResponse)?.statusCode ?? 0
    guard (200..<300).contains(status) else {
      throw TestFailure("\(method) \(path) returned \(status): \(String(decoding: data, as: UTF8.self))")
    }
    return data
  }
}

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationHarness.kt `SessionEvents`
@MainActor
final class SessionEvents {
  struct Event {
    let name: String
    let body: [String: Any?]
  }

  private(set) var events: [Event] = []
  private var waiters: [CheckedContinuation<Void, Never>] = []
  private var revision = 0

  var mark: Int { events.count }

  func record(_ name: String, _ body: [String: Any?]) {
    events.append(Event(name: name, body: body))
    wake()
  }

  func wake() {
    revision += 1
    let resumed = waiters
    waiters = []
    resumed.forEach { $0.resume() }
  }

  func since(_ mark: Int, _ name: String) -> [[String: Any?]] {
    events[min(mark, events.count)...].filter { $0.name == name }.map(\.body)
  }

  func until(
    _ label: String,
    within timeout: Duration = .seconds(30),
    _ condition: () async throws -> Bool
  ) async throws {
    let deadline = ContinuousClock.now.advanced(by: timeout)
    let timer = Task { @MainActor [weak self] in
      do {
        try await Task.sleep(until: deadline, clock: .continuous)
      } catch {
        return
      }
      self?.wake()
    }
    defer { timer.cancel() }
    while true {
      let seen = revision
      if try await condition() { return }
      guard ContinuousClock.now < deadline else { throw TestFailure("Timed out waiting for \(label)") }
      if revision == seen { await withCheckedContinuation { waiters.append($0) } }
    }
  }

  func await<T>(
    _ label: String,
    within timeout: Duration = .seconds(30),
    _ produce: () async throws -> T?
  ) async throws -> T {
    var value: T?
    try await until(label, within: timeout) {
      value = try await produce()
      return value != nil
    }
    return value!
  }

  func call<T>(
    _ label: String,
    within timeout: Duration = .seconds(60),
    _ start: (@escaping (T) -> Void, @escaping (String, String) -> Void) -> Void
  ) async throws -> T {
    var outcome: Result<T, CallFailure>?
    start(
      { [weak self] value in
        outcome = .success(value)
        self?.wake()
      },
      { [weak self] code, message in
        outcome = .failure(CallFailure(code: code, message: message))
        self?.wake()
      }
    )
    return try await self.await(label, within: timeout) { try outcome?.get() }
  }
}

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationHarness.kt `CoreSession`
@MainActor
final class CoreSession {
  let controller = BoardSessionController(appData: .shared, makeGatt: { VescGattClient(listener: $0, scanListener: $0, scheduler: $1) })
  let events = SessionEvents()

  init() {
    controller.emit = { [weak self, events] name, body in
      events.record(name, body)
      self?.recordRecording()
    }
    controller.onStateChanged = { [weak self] in
      self?.recordRecording()
      self?.recordPhase()
    }
    BoardConfigStore.onNoticeChanged = { [events] notice in
      events.record("onBoardConfigChangeNotice", ["notice": notice?.toMap()])
    }
    VescFaultCoordinator.shared.onChange = { [events] _, _ in events.wake() }
    BoardWarningRegistry.shared.onChange = { [events] _, _ in events.wake() }
  }

  var phase: BoardPhase { controller.phase }
  private var recordedPhase: BoardPhase?
  private var recordedRecording = false

  private func recordRecording() {
    let enabled = controller.telemetryRecordingEnabled()
    guard enabled != recordedRecording else { return }
    recordedRecording = enabled
    events.record("recording", ["enabled": enabled])
  }

  private func recordPhase() {
    let current = controller.phase
    if current == recordedPhase { return events.wake() }
    recordedPhase = current
    events.record("phase", ["phase": current.rawValue])
  }

  func connect(_ config: BoardConnectConfig) async throws {
    var failure: CallFailure?
    let mark = events.mark
    controller.connect(config: config, onSuccess: {}, onError: { [events] code, message in
      failure = CallFailure(code: code, message: message)
      events.wake()
    })
    try await events.until("\(config.bleId) to connect") {
      if let failure { throw failure }
      return controller.phase == .connected && controller.connectedBoardId == config.appBoardId
        && controller.linkIntegrity == .trusted && !events.since(mark, "onLiveTick").isEmpty
    }
  }

  func liveTick(
    after mark: Int,
    _ label: String,
    within timeout: Duration = .seconds(30),
    _ matches: ([String: Any?]) -> Bool = { _ in true }
  ) async throws -> [String: Any?] {
    try await events.await(label, within: timeout) { events.since(mark, "onLiveTick").last(where: matches) }
  }

  func waitForPhase(_ label: String, within timeout: Duration = .seconds(30), _ matches: (BoardPhase) -> Bool) async throws {
    try await events.until(label, within: timeout) { matches(controller.phase) }
  }

  func reconnected(after mark: Int, _ label: String, within timeout: Duration = .seconds(30)) async throws {
    try await events.until(label, within: timeout) {
      let phases = events.since(mark, "phase").compactMap { $0["phase"] as? String }
      guard let lost = phases.firstIndex(where: { $0 != BoardPhase.connected.rawValue }) else { return false }
      return phases[lost...].contains(BoardPhase.connected.rawValue) && controller.phase == .connected
    }
    _ = try await liveTick(after: events.mark, "telemetry after \(label)")
  }

  func disconnect() async throws {
    controller.stopBoard()
    try await waitForPhase("the session to stop") { $0 == .idle }
  }

  func stop() {
    controller.stopBoard()
    controller.stopScan()
    controller.emit = nil
    controller.onStateChanged = nil
    BoardConfigStore.onNoticeChanged = nil
    VescFaultCoordinator.shared.onChange = nil
    BoardWarningRegistry.shared.onChange = nil
  }
}

enum CoreIntegration {
  /// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationHarness.kt `registerBoard`
  static func registerBoard(name: String, bleId: String, probed: TransportDetection.Candidate) throws -> String {
    let id = "core-it-\(UUID().uuidString.lowercased())"
    let board: [String: Any?] = [
      "id": id,
      "name": name,
      "createdAt": nowMs(),
      "link": [
        "bleId": bleId,
        "transport": probed.transport.bridgeValue,
        "linkVersion": LinkIdentity.currentLinkVersion,
        "hasBms": probed.hasBms,
        "vescFirmwareVersion": probed.vescFirmwareVersion,
        "refloatVersion": probed.refloatVersion,
        "refloatBaseVersion": probed.refloatBaseVersion,
      ] as [String: Any?],
    ]
    try AppDataRepository.shared.upsertBoard(board)
    return id
  }

  /// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationHarness.kt `pair`
  @MainActor
  static func pair(name: String, bleId: String, events: SessionEvents) async throws -> String {
    try registerBoard(name: name, bleId: bleId, probed: try await probe(bleId, events: events))
  }

  static func connectConfig(appBoardId: String) throws -> BoardConnectConfig {
    guard let config = BoardConnectConfig.resolve(boardId: appBoardId, appData: .shared) else {
      throw TestFailure("Could not resolve connect config for \(appBoardId)")
    }
    return config
  }

  /// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/integration/CoreIntegrationHarness.kt `probe`
  @MainActor
  static func probe(_ bleId: String, events: SessionEvents) async throws -> TransportDetection.Candidate {
    var outcome: Result<TransportDetection.Result, CallFailure>?
    let detector = BoardTransportDetector(
      probeId: "core-it-probe-\(UUID().uuidString.lowercased())",
      bleId: bleId,
      openTransport: { listener, scheduler in
        if let transport = VirtualBoards.create(
          deviceId: bleId, listener: listener, scheduler: scheduler, onLocation: { _ in }
        ) {
          return transport
        }
        return VescGattClient(listener: listener, scheduler: scheduler)
      },
      diagnostics: { _, _ in },
      onProgress: { _ in },
      onComplete: { [events] result in
        outcome = .success(result)
        events.wake()
      },
      onError: { [events] code, message in
        outcome = .failure(CallFailure(code: code, message: message))
        events.wake()
      }
    )
    detector.start()
    let result: TransportDetection.Result
    do {
      result = try await events.await("the Board Probe of \(bleId)") { try outcome?.get() }
    } catch {
      detector.cancel()
      throw error
    }
    guard let candidate = result.candidates.first(where: { $0.transport == .direct }) else {
      throw TestFailure("Board Probe found no direct link: \(result.candidates)")
    }
    return candidate
  }

  static func number(_ body: [String: Any?], _ key: String) -> Double? {
    (body[key] ?? nil).flatMap { ($0 as? NSNumber)?.doubleValue }
  }

  static func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
}
