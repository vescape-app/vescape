import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/connection/BoardSessionEngineTest.kt
@MainActor
final class BoardSessionEngineTests: XCTestCase {
  private static let deviceId = "board"
  private static let connectTimeoutMs: Int64 = 20_000
  private static let pollIntervalMs: Int64 = 100

  private var scheduler: TestScheduler!
  private var host: RecordingHost!
  private var transport: FakeTransport!
  private var engine: BoardSessionEngine!

  override func setUp() {
    super.setUp()
    let scheduler = TestScheduler()
    self.scheduler = scheduler
    host = RecordingHost()
    transport = FakeTransport()
    let host = host!
    engine = BoardSessionEngine(
      scheduler: scheduler,
      listener: host,
      diagnostics: { name, _ in host.diagnostics.append(name) },
      nowMs: { scheduler.currentTimeMs }
    )
  }

  private func begin() {
    engine.beginSession(
      spec: BoardSessionSpec(
        transport: .direct,
        hasBms: false,
        linkIdentity: LinkIdentity(linkVersion: LinkIdentity.currentLinkVersion, hasBms: false),
        connectTimeoutMs: Self.connectTimeoutMs
      ),
      transport: transport
    )
    engine.connect(deviceId: Self.deviceId)
  }

  private func linkReady() {
    XCTAssertTrue(engine.onTransportConnected())
    XCTAssertTrue(engine.onTransportSubscribing())
    XCTAssertTrue(engine.onTransportReady())
    XCTAssertTrue(engine.startPolling(pollIntervalMs: Self.pollIntervalMs))
  }

  private func receiveTelemetry() {
    var payload = [UInt8](repeating: 0, count: 42)
    payload[0] = UInt8(COMM_CUSTOM_APP_DATA)
    payload[1] = UInt8(REFLOAT_MAGIC)
    payload[2] = UInt8(REFLOAT_GET_ALLDATA)
    payload[3] = 2
    engine.onTransportBytes(VescPacketCodec.encode(payload))
  }

  func testConnectWalksTheHandshakePhasesAndReachesConnectedOnTheFirstFrame() {
    begin()
    linkReady()
    XCTAssertEqual(.waitingForTelemetry, engine.phase)
    receiveTelemetry()

    XCTAssertEqual(.connected, engine.phase)
    XCTAssertEqual([Self.deviceId], transport.connections)
    XCTAssertEqual(["discovering", "subscribing", "waiting_for_telemetry", "ready", "connected", "telemetry"], host.events)
    XCTAssertEqual(
      ["ble_connect_started", "gatt_connected", "gatt_subscribing", "gatt_ready", "telemetry_polling_started", "board_ready"],
      host.diagnostics
    )
  }

  func testInitialConnectTimesOutAfterTheSpecTimeout() {
    begin()
    scheduler.advance(Self.connectTimeoutMs - 1)
    XCTAssertTrue(host.connectTimeouts.isEmpty)
    scheduler.advance(1)
    XCTAssertEqual([TimeoutRecord(stage: .connecting, timeoutMs: Self.connectTimeoutMs)], host.connectTimeouts)
  }

  func testStalledHandshakesWidenTheDeadlineUntilTheBoardIsReady() {
    begin()
    for deadlineMs: Int64 in [2_000, 4_000, 6_000, 6_000] {
      engine.enterReconnecting()
      XCTAssertTrue(engine.onTransportConnected())
      scheduler.advance(deadlineMs - 1)
      let before = host.connectTimeouts.count
      scheduler.advance(1)
      XCTAssertEqual(before + 1, host.connectTimeouts.count)
      XCTAssertEqual(TimeoutRecord(stage: .discovering, timeoutMs: deadlineMs), host.connectTimeouts.last)
    }
    engine.enterReconnecting()
    linkReady()
    receiveTelemetry()
    engine.enterReconnecting()
    engine.onTransportConnected()
    scheduler.advance(2_000)
    XCTAssertEqual(TimeoutRecord(stage: .discovering, timeoutMs: 2_000), host.connectTimeouts.last)
  }

  func testBoardReadyTimeoutScalesWithReconnectAttemptsAndResetsOnTelemetry() {
    begin()
    linkReady()
    scheduler.advance(3_999)
    XCTAssertTrue(host.readyTimeouts.isEmpty)
    scheduler.advance(1)
    XCTAssertEqual([4_000], host.readyTimeouts)

    engine.enterReconnecting()
    linkReady()
    scheduler.advance(6_000)
    XCTAssertEqual([4_000, 6_000], host.readyTimeouts)

    receiveTelemetry()
    engine.enterReconnecting()
    linkReady()
    scheduler.advance(6_000)
    XCTAssertEqual([4_000, 6_000, 6_000], host.readyTimeouts)
  }

  func testTelemetryLossMovesConnectedToStaleAndFreshFramesRecover() {
    begin()
    linkReady()
    receiveTelemetry()
    scheduler.advance(BoardSessionEngine.telemetryStaleMs - 1)
    receiveTelemetry()
    scheduler.advance(BoardSessionEngine.telemetryStaleMs - 1)
    XCTAssertEqual(.connected, engine.phase)
    scheduler.advance(1)
    XCTAssertEqual(.stale, engine.phase)
    XCTAssertEqual(1, host.staleCount)

    receiveTelemetry()
    XCTAssertEqual(.connected, engine.phase)
  }

  func testPausedPollingNeverTripsTheStaleWatchdog() {
    begin()
    linkReady()
    receiveTelemetry()
    engine.stopPolling()
    receiveTelemetry()
    scheduler.advance(BoardSessionEngine.telemetryStaleMs * 3)
    XCTAssertEqual(.connected, engine.phase)
    XCTAssertEqual(0, host.staleCount)
  }

  func testStaleIsAnnouncedBeforeTheHostReconnects() {
    host.onStale = { [unowned self] in self.engine.enterReconnecting() }
    begin()
    linkReady()
    receiveTelemetry()
    scheduler.advance(BoardSessionEngine.telemetryStaleMs)

    XCTAssertEqual(.reconnecting, engine.phase)
    XCTAssertTrue(host.events.contains("stale"))
    XCTAssertNil(engine.lastTelemetryAtMs)
  }

  func testFramesOutsideTheTelemetryPhasesAreIgnored() {
    begin()
    XCTAssertTrue(engine.onTransportConnected())
    XCTAssertTrue(engine.onTransportSubscribing())
    receiveTelemetry()
    XCTAssertTrue(engine.onTransportReady())
    XCTAssertTrue(engine.startPolling(pollIntervalMs: Self.pollIntervalMs))
    receiveTelemetry()
    XCTAssertEqual(.connected, engine.phase)

    engine.enterReconnecting()
    receiveTelemetry()
    XCTAssertEqual(.reconnecting, engine.phase)
    XCTAssertNil(engine.lastTelemetryAtMs)
    XCTAssertEqual(1, host.telemetryCount)
  }

  func testEndingTheSessionCancelsPendingLinkTimers() {
    begin()
    linkReady()
    engine.endSession()
    scheduler.advance(60_000)
    XCTAssertTrue(host.readyTimeouts.isEmpty)
    XCTAssertTrue(host.connectTimeouts.isEmpty)
    XCTAssertEqual(.idle, engine.phase)
  }

  func testFirmwareRepliesEmitValidControllerIdsAndSkipAllZeroIds() {
    begin()
    let uuid: [UInt8] = [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 1, 2, 3, 4]
    let direct: [UInt8] = [UInt8(COMM_FW_VERSION), 6, 5, UInt8(ascii: "6"), UInt8(ascii: "0"), 0] + uuid + [0, 0, 0]
    let zero: [UInt8] = [UInt8(COMM_FW_VERSION), 6, 5, UInt8(ascii: "6"), UInt8(ascii: "0"), 0] + Array(repeating: 0, count: 15)
    let canForwarded: [UInt8] = [UInt8(COMM_FORWARD_CAN), 84] + direct

    engine.onTransportBytes(VescPacketCodec.encode(zero))
    engine.onTransportBytes(VescPacketCodec.encode(direct))
    engine.onTransportBytes(VescPacketCodec.encode(canForwarded))

    XCTAssertEqual(["0123456789abcdef01020304", "0123456789abcdef01020304"], host.controllerIds)
  }
}

private struct TimeoutRecord: Equatable {
  let stage: BoardPhase
  let timeoutMs: Int64
}

private final class FakeTransport: SessionTransport {
  private(set) var connections: [String] = []

  func connect(deviceId: String) { connections.append(deviceId) }
  func disconnect() {}
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool { true }
  func sendRemoteInput(_ payload: [UInt8], urgent: Bool) -> Bool { true }
}

private final class RecordingHost: BoardSessionEngineListener {
  private(set) var events: [String] = []
  var diagnostics: [String] = []
  private(set) var connectTimeouts: [TimeoutRecord] = []
  private(set) var readyTimeouts: [Int64] = []
  private(set) var controllerIds: [String] = []
  private(set) var staleCount = 0
  private(set) var telemetryCount = 0
  var onStale: () -> Void = {}

  func onPhaseChanged(_ phase: BoardPhase) { events.append(phase.rawValue) }

  func onConnectTimeout(stage: BoardPhase, elapsedMs: Int64, timeoutMs: Int64) {
    connectTimeouts.append(TimeoutRecord(stage: stage, timeoutMs: timeoutMs))
  }

  func onBoardReadyTimeout(timeoutMs: Int64) { readyTimeouts.append(timeoutMs) }
  func onBoardReady() { events.append("ready") }

  func onTelemetryStale(lastTelemetryAtMs: Int64?) {
    staleCount += 1
    onStale()
  }

  func onTelemetry(_ frame: RefloatTelemetry, session: BoardSession) {
    telemetryCount += 1
    if events.last != "telemetry" { events.append("telemetry") }
  }

  func onRxChunk(_ chunk: [UInt8]) {}
  func onFaultFrame(_ frame: RefloatTelemetry, session: BoardSession) {}
  func onTelemetryParseFailed(_ payload: [UInt8]) {}
  func onBms(_ bms: BmsTelemetry) {}
  func onFirmwareVersion(_ version: String) {}
  func onControllerId(_ controllerId: String) { controllerIds.append(controllerId) }
  func onOdometer(_ meters: Double) {}
  func onLinkIntegrityChanged(_ integrity: LinkIntegrity) {}
  func onLightsEcho(_ lights: BoardLightsState) {}
  func onConfigPayload(_ payload: [UInt8]) {}
  func onMcconfPayload(_ body: [UInt8]) {}
  func onPrintPayload(_ body: [UInt8]) {}
}
