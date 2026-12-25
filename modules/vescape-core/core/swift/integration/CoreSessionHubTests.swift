import Foundation
import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/integration/CoreSessionHubTest.kt
@MainActor
final class CoreSessionHubTests: XCTestCase {
  private static let casesEnv = "VESCAPE_CORE_INTEGRATION_CASES"
  private static let scenario = "session"
  private static let probeTimeoutS = 30.0
  private static let telemetryTimeoutS = 30.0
  private static let pollIntervalMs: Int64 = 50
  private static let connectTimeoutMs: Int64 = 10_000

  private var detector: BoardTransportDetector?
  private var host: SessionHost?

  func testProbeConnectAndFirstTelemetryAgainstVirtualHub() async throws {
    guard let input = ProcessInfo.processInfo.environment[Self.casesEnv] else {
      throw XCTSkip("Run bun run test:core-integration to start the Virtual Hub")
    }
    let cases = try JSONDecoder().decode([HubCase].self, from: Data(input.utf8))
    XCTAssertFalse(cases.isEmpty, "No boards configured")
    for board in cases {
      let start = ContinuousClock.now
      do {
        try await probeConnectAndStream(board)
        let elapsed = start.duration(to: .now).components
        let seconds = Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
        guard let path = board.results[Self.scenario] else { throw HubFailure("No result path for \(Self.scenario)") }
        try String(seconds).write(toFile: path, atomically: true, encoding: .utf8)
      } catch {
        XCTFail("\(board.label) \(Self.scenario): \(error.localizedDescription)")
      }
    }
  }

  private func probeConnectAndStream(_ board: HubCase) async throws {
    let scheduler = MainQueueScheduler()
    var components = URLComponents(url: board.hubUrl, resolvingAgainstBaseURL: false)
    components?.scheme = board.hubUrl.scheme == "https" ? "wss" : "ws"
    components?.path = "/board"
    components?.queryItems = [URLQueryItem(name: "id", value: board.boardId)]
    guard let socketUrl = components?.url else { throw HubFailure("Invalid Virtual Hub URL \(board.hubUrl)") }

    var detection: TransportDetection.Result?
    var probeError: String?
    let detector = BoardTransportDetector(
      probeId: "core-session",
      bleId: board.boardId,
      openTransport: { listener, scheduler in
        HubSessionTransport(socketUrl: socketUrl, listener: listener, scheduler: scheduler)
      },
      diagnostics: { _, _ in },
      onProgress: { _ in },
      onComplete: { detection = $0 },
      onError: { code, message in probeError = "\(code): \(message)" },
      scheduler: scheduler
    )
    self.detector = detector
    defer { self.detector = nil }
    detector.start()
    try await waitFor("Board Probe", timeoutS: Self.probeTimeoutS) {
      if let probeError { throw HubFailure(probeError) }
      return detection != nil
    }
    guard let result = detection, let transport = result.resolvedTransport else {
      throw HubFailure("Board Probe did not resolve a transport: \(String(describing: detection?.outcome))")
    }
    guard let candidate = result.candidates.first(where: { $0.transport == transport }) else {
      throw HubFailure("Board Probe resolved \(transport) without a candidate")
    }
    guard candidate.vescFirmwareVersion?.contains(board.vesc) == true else {
      throw HubFailure("Board Probe read firmware \(candidate.vescFirmwareVersion ?? "nil"), expected \(board.vesc)")
    }
    guard candidate.refloatBaseVersion == board.refloatBase else {
      throw HubFailure("Board Probe read Refloat \(candidate.refloatBaseVersion ?? "nil"), expected \(board.refloatBase)")
    }

    let spec = BoardSessionSpec(
      transport: transport,
      hasBms: candidate.hasBms,
      linkIdentity: LinkIdentity(
        linkVersion: LinkIdentity.currentLinkVersion,
        hasBms: candidate.hasBms,
        firmware: candidate.vescFirmwareVersion,
        refloatVersion: candidate.refloatVersion,
        refloatBaseVersion: candidate.refloatBaseVersion
      ),
      connectTimeoutMs: Self.connectTimeoutMs
    )
    let host = SessionHost(
      scheduler: scheduler,
      socketUrl: socketUrl,
      boardId: board.boardId,
      spec: spec,
      pollIntervalMs: Self.pollIntervalMs
    )
    self.host = host
    defer {
      host.stop()
      self.host = nil
    }
    try await waitFor("board ready", timeoutS: Self.telemetryTimeoutS) {
      if let failure = host.failure { throw HubFailure(failure) }
      return host.boardReady
    }
    try await waitFor("first telemetry", timeoutS: Self.telemetryTimeoutS) {
      if let failure = host.failure { throw HubFailure(failure) }
      return host.firstTelemetry != nil
    }
    guard let frame = host.firstTelemetry, frame.batteryVoltage > 0 else {
      throw HubFailure("First telemetry frame has no battery voltage")
    }
    try await waitFor("Link Integrity Check", timeoutS: Self.telemetryTimeoutS) {
      if let failure = host.failure { throw HubFailure(failure) }
      return host.trusted
    }
  }

  private func waitFor(_ label: String, timeoutS: Double, _ done: () throws -> Bool) async throws {
    let deadline = ContinuousClock.now + .milliseconds(Int(timeoutS * 1000))
    while try !done() {
      guard ContinuousClock.now < deadline else { throw HubFailure("Timed out after \(Int(timeoutS))s waiting for \(label)") }
      try await Task.sleep(for: .milliseconds(20))
    }
  }
}

private struct HubCase: Decodable {
  let label: String
  let hubUrl: URL
  let boardId: String
  let vesc: String
  let refloat: String
  let refloatBase: String
  let results: [String: String]
}

private struct HubFailure: LocalizedError {
  let errorDescription: String?

  init(_ message: String) { errorDescription = message }
}

private final class SessionHost: SessionTransportListener, BoardSessionEngineListener {
  private(set) var firstTelemetry: RefloatTelemetry?
  private(set) var trusted = false
  private(set) var boardReady = false
  private(set) var failure: String?
  private let pollIntervalMs: Int64
  private var engine: BoardSessionEngine?
  private var transport: HubSessionTransport?

  init(scheduler: Scheduler, socketUrl: URL, boardId: String, spec: BoardSessionSpec, pollIntervalMs: Int64) {
    self.pollIntervalMs = pollIntervalMs
    let engine = BoardSessionEngine(scheduler: scheduler, listener: self, diagnostics: { _, _ in }, nowMs: { Int64(Date().timeIntervalSince1970 * 1000) })
    let transport = HubSessionTransport(socketUrl: socketUrl, listener: self, scheduler: scheduler)
    self.engine = engine
    self.transport = transport
    engine.beginSession(spec: spec, transport: transport)
    engine.connect(deviceId: boardId)
  }

  func stop() {
    engine?.endSession()
    transport?.disconnect()
    transport?.close()
  }

  func onTransportConnected() { engine?.onTransportConnected() }
  func onTransportSubscribing() { engine?.onTransportSubscribing() }

  func onTransportReady() {
    guard engine?.onTransportReady() == true else { return }
    if engine?.startPolling(pollIntervalMs: pollIntervalMs) != true { failure = "Polling did not start on transport ready" }
  }

  func onTransportDisconnected(intentional: Bool, status: Int?, message: String?) {
    engine?.onLinkDropped()
    failure = "Link lost (status \(status.map(String.init) ?? "nil")): \(message ?? "")"
  }

  func onTransportFailure(code: String, message: String) { failure = "\(code): \(message)" }

  func onTransportBytes(_ chunk: [UInt8]) { engine?.onTransportBytes(chunk) }

  func onTelemetry(_ frame: RefloatTelemetry, session: BoardSession) {
    if firstTelemetry == nil { firstTelemetry = frame }
  }

  func onLinkIntegrityChanged(_ integrity: LinkIntegrity) {
    switch integrity {
    case .trusted: trusted = true
    case .mismatched, .outdated: failure = "Link Integrity Check reported \(integrity.rawValue)"
    case .unknown, .checking: break
    }
  }

  func onTelemetryParseFailed(_ payload: [UInt8]) { failure = "Telemetry payload of \(payload.count) bytes did not parse" }

  func onBoardReady() { boardReady = true }

  func onConnectTimeout(stage: BoardPhase, elapsedMs: Int64, timeoutMs: Int64) {
    failure = "Connect timed out in \(stage.rawValue) after \(elapsedMs)ms"
  }

  func onBoardReadyTimeout(timeoutMs: Int64) { failure = "No telemetry within \(timeoutMs)ms of the link being ready" }
  func onTelemetryStale(lastTelemetryAtMs: Int64?) { failure = "Telemetry went stale" }

  func onPhaseChanged(_ phase: BoardPhase) {}
  func onRxChunk(_ chunk: [UInt8]) {}
  func onFaultFrame(_ frame: RefloatTelemetry, session: BoardSession) {}
  func onBms(_ bms: BmsTelemetry) {}
  func onFirmwareVersion(_ version: String) {}
  func onControllerId(_ controllerId: String) {}
  func onOdometer(_ meters: Double) {}
  func onLightsEcho(_ lights: BoardLightsState) {}
  func onConfigPayload(_ payload: [UInt8]) {}
  func onMcconfPayload(_ body: [UInt8]) {}
  func onPrintPayload(_ body: [UInt8]) {}
}

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/integration/HubSessionTransport.kt `HubSessionTransport`
private final class HubSessionTransport: SessionTransport {
  private weak var listener: SessionTransportListener?
  private let scheduler: Scheduler
  private let socket: URLSessionWebSocketTask
  private var wantLink = false
  private var linked = false
  private var link = 0
  private var closed = false

  init(socketUrl: URL, listener: SessionTransportListener, scheduler: Scheduler) {
    self.listener = listener
    self.scheduler = scheduler
    socket = URLSession.shared.webSocketTask(with: socketUrl)
    socket.resume()
    sendText("hello", extra: ["platform": "swift"])
    receive()
  }

  func connect(deviceId: String) {
    link += 1
    linked = false
    wantLink = true
    sendText("connect")
  }

  func disconnect() {
    let wasActive = linked || wantLink
    link += 1
    linked = false
    wantLink = false
    if wasActive { sendText("disconnect") }
  }

  func close() {
    guard !closed else { return }
    closed = true
    link += 1
    linked = false
    wantLink = false
    socket.cancel(with: .normalClosure, reason: nil)
  }

  @discardableResult
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool {
    guard linked else { return false }
    socket.send(.data(Data(VescPacketCodec.encode(payload)))) { _ in }
    return true
  }

  @discardableResult
  func sendRemoteInput(_ payload: [UInt8], urgent: Bool) -> Bool { sendPayload(payload) }

  private func receive() {
    socket.receive { [weak self] result in
      self?.scheduler.post { [weak self] in
        guard let self, !self.closed else { return }
        switch result {
        case let .failure(error):
          self.onSocketLost(error.localizedDescription)
        case let .success(.string(text)):
          self.onText(text)
          self.receive()
        case let .success(.data(data)):
          self.onBinary([UInt8](data))
          self.receive()
        case .success:
          self.receive()
        }
      }
    }
  }

  private func onText(_ text: String) {
    guard
      let object = try? JSONSerialization.jsonObject(with: Data(text.utf8)),
      let message = object as? [String: Any]
    else { return }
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
      link += 1
      linked = false
      wantLink = false
      listener?.onTransportDisconnected(
        intentional: false,
        status: message["status"] as? Int,
        message: message["message"] as? String ?? "Virtual Board link lost"
      )
    default:
      break
    }
  }

  private func onBinary(_ bytes: [UInt8]) {
    guard linked else { return }
    dispatch(link) { $0.onTransportBytes(bytes) }
  }

  private func onSocketLost(_ reason: String) {
    closed = true
    guard linked || wantLink else { return }
    link += 1
    linked = false
    wantLink = false
    listener?.onTransportFailure(code: "virtual_hub_unreachable", message: reason)
  }

  private func sendText(_ type: String, extra: [String: String] = [:]) {
    var body = extra
    body["type"] = type
    guard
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
}
