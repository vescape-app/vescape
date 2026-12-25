import VescapeCore
import GRDB
import XCTest
@testable import VescapeNative

@MainActor
final class BoardSessionRecoveryTests: XCTestCase {
  private var repository: AppDataRepository!
  private var scheduler: TestScheduler!
  private var radio: RecoveryTestTransport!
  private var controller: BoardSessionController!
  private var config: BoardConnectConfig!
  private let boardId = "recovery-test-board"
  private let bleId = "2AA724EF-104A-479A-A36F-004910FBD290"

  override func setUpWithError() throws {
    let queue = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(queue)
    let repository = AppDataRepository.forTesting(dbWriter: queue)
    self.repository = repository
    for key in ["connectionSoundsEnabled", "boardWarningsEnabled", "autoRecording", "vescFaultCollectionEnabled"] {
      try repository.updateSetting(key, rawValue: false)
    }
    try repository.upsertBoard([
      "id": boardId, "name": "Recovery test", "createdAt": Int64(1),
      "link": ["bleId": bleId, "transport": "direct"] as [String: Any?],
    ])
    scheduler = TestScheduler()
    radio = RecoveryTestTransport()
    controller = BoardSessionController(appData: repository, scheduler: scheduler, transport: radio)
    config = try XCTUnwrap(BoardConnectConfig.resolve(boardId: boardId, appData: repository))
    controller.connect(config: config)
    XCTAssertEqual(controller.phase, .connecting)
    XCTAssertEqual(radio.connections, [bleId])
  }

  override func tearDown() {
    controller?.connects.stop(byRider: false)
    controller = nil
    radio = nil
    scheduler = nil
    super.tearDown()
  }

  func testDropThenStalledDiscoveryStartsFreshConnection() {
    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")
    controller.onTransportConnected()
    scheduler.advance(1_999)
    XCTAssertEqual(radio.connections.count, 1)
    scheduler.advance(1)
    XCTAssertEqual(radio.connections, [bleId, bleId])
  }

  func testDropThenStalledSubscriptionStartsFreshConnection() {
    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")
    controller.onTransportConnected()
    controller.onTransportSubscribing()
    scheduler.advance(2_000)
    XCTAssertEqual(radio.connections, [bleId, bleId])
  }

  func testMissingFirstTelemetryResetsTheStillConnectedRadio() {
    ready()
    scheduler.advance(3_999)
    XCTAssertEqual(radio.connections.count, 1)
    scheduler.advance(1)
    XCTAssertEqual(radio.connections, [bleId, bleId])
  }

  func testTelemetryLossResetsTheStillConnectedRadio() throws {
    ready()
    try receiveTelemetry()
    XCTAssertEqual(controller.phase, .connected)
    scheduler.advance(4_000)
    XCTAssertEqual(radio.connections, [bleId, bleId])
  }

  func testGattFailureRetriesAndCanReachTelemetryAgain() throws {
    ready()
    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")
    controller.onTransportConnected()
    controller.onTransportFailure(code: "DISCOVERY_FAILED", message: "discovery interrupted")
    XCTAssertNotEqual(controller.phase, .error)
    XCTAssertEqual(radio.connections.count, 1)
    scheduler.advance(500)
    XCTAssertEqual(radio.connections, [bleId, bleId])
    ready()
    try receiveTelemetry()
    XCTAssertEqual(controller.phase, .connected)
  }

  func testConnectFailureRetries() {
    controller.onTransportFailure(code: "CONNECT_FAILED", message: "temporary radio error")
    XCTAssertNotEqual(controller.phase, .error)
    scheduler.advance(499)
    XCTAssertEqual(radio.connections.count, 1)
    scheduler.advance(1)
    XCTAssertEqual(radio.connections, [bleId, bleId])
  }

  func testRepeatedGattFailuresBackOffUntilTelemetryAndThenReset() throws {
    for (index, delay) in [500, 1_000, 1_500, 2_000, 2_500, 3_000, 3_500, 4_000, 4_500, 5_000, 5_000].enumerated() {
      controller.onTransportConnected()
      controller.onTransportFailure(code: "NO_CHAR", message: "missing characteristic")
      controller.onTransportFailure(code: "DISCOVERY_FAILED", message: "duplicate callback")
      scheduler.advance(Int64(delay - 1))
      XCTAssertEqual(radio.connections.count, index + 1)
      scheduler.advance(1)
      XCTAssertEqual(radio.connections.count, index + 2)
    }
    ready()
    try receiveTelemetry()
    let attempts = radio.connections.count
    controller.onTransportFailure(code: "CONNECT_FAILED", message: "new failure after recovery")
    scheduler.advance(499)
    XCTAssertEqual(radio.connections.count, attempts)
    scheduler.advance(1)
    XCTAssertEqual(radio.connections.count, attempts + 1)
  }

  func testManualStopCancelsDelayedFailureRetry() {
    controller.onTransportFailure(code: "CONNECT_FAILED", message: "temporary radio error")
    XCTAssertEqual(radio.connections.count, 1)
    controller.connects.stop(byRider: true)
    scheduler.advance(30_000)
    XCTAssertEqual(radio.connections.count, 1)
    XCTAssertEqual(controller.phase, .idle)
  }

  func testRepeatedHandshakeTimeoutsCanStillRecover() throws {
    for (index, deadlineMs) in [2_000, 4_000, 6_000, 6_000].enumerated() {
      controller.onTransportConnected()
      controller.onTransportSubscribing()
      scheduler.advance(Int64(deadlineMs - 1))
      XCTAssertEqual(radio.connections.count, index + 1)
      scheduler.advance(1)
      XCTAssertEqual(radio.connections.count, index + 2)
    }
    ready()
    try receiveTelemetry()
    XCTAssertEqual(controller.phase, .connected)
  }

  func testSlowerFallbackSucceedsOnRetryAndTelemetryResetsDeadline() throws {
    controller.onTransportConnected()
    scheduler.advance(2_000)
    XCTAssertEqual(radio.connections.count, 2)
    controller.onTransportConnected()
    scheduler.advance(1_200)
    controller.onTransportSubscribing()
    scheduler.advance(1_000)
    XCTAssertEqual(radio.connections.count, 2, "The second deadline must allow the 2.2s fallback")
    controller.onTransportReady()
    try receiveTelemetry()
    XCTAssertEqual(controller.phase, .connected)
    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")
    controller.onTransportConnected()
    scheduler.advance(1_999)
    XCTAssertEqual(radio.connections.count, 2)
    scheduler.advance(1)
    XCTAssertEqual(radio.connections.count, 3, "A successful recovery resets the deadline to 2s")
  }

  func testNewSessionResetsLongerHandshakeDeadline() {
    controller.onTransportConnected()
    scheduler.advance(2_000)
    controller.connect(config: config)
    let attempts = radio.connections.count
    controller.onTransportConnected()
    scheduler.advance(1_999)
    XCTAssertEqual(radio.connections.count, attempts)
    scheduler.advance(1)
    XCTAssertEqual(radio.connections.count, attempts + 1)
  }

  func testBluetoothOffSchedulesRecoverableRetry() {
    ready()
    controller.onTransportFailure(code: "BLE_OFF", message: "Bluetooth is off")
    XCTAssertNotEqual(controller.phase, .error)
    scheduler.advance(500)
    XCTAssertEqual(radio.connections, [bleId, bleId])
    XCTAssertNotEqual(controller.phase, .connected, "A retry request alone cannot restore telemetry")
  }

  func testManualStopCancelsRecoveryAndLateCallbacks() {
    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")
    controller.onTransportConnected()
    controller.onTransportSubscribing()
    controller.connects.stop(byRider: true)
    let attempts = radio.connections.count
    controller.onTransportReady()
    controller.onTransportFailure(code: "CONNECT_FAILED", message: "late failure")
    scheduler.advance(30_000)
    XCTAssertEqual(controller.phase, .idle)
    XCTAssertEqual(radio.connections.count, attempts)
  }

  func testInvalidIdentifierRemainsTerminal() {
    controller.onTransportFailure(code: "INVALID_DEVICE", message: "invalid identifier")
    scheduler.advance(30_000)
    XCTAssertEqual(controller.phase, .error)
    XCTAssertEqual(radio.connections.count, 1)
  }

  func testReplacingPendingConnectRejectsPreviousConnectPromise() {
    var firstErrors: [(String, String)] = []
    var secondErrors: [(String, String)] = []
    controller.connect(config: config, onError: { firstErrors.append(($0, $1)) })
    controller.connect(config: config, onError: { secondErrors.append(($0, $1)) })

    XCTAssertEqual(firstErrors.count, 1)
    XCTAssertEqual(firstErrors.first?.0, "ERROR")
    XCTAssertEqual(firstErrors.first?.1, "Board session ended")
    XCTAssertTrue(secondErrors.isEmpty)
  }

  func testLinkSessionWithoutTelemetryFailsTerminallyOnBoardReadyTimeout() {
    var linkConfig = config!
    linkConfig.autoReconnect = false
    linkConfig.linkAttemptId = 7
    var ended: [(Int64, String, String)] = []
    controller.onLinkSessionEnded = { ended.append(($0, $1, $2)) }
    controller.connect(config: linkConfig)
    let attempts = radio.connections.count
    ready()

    scheduler.advance(4_000)

    XCTAssertEqual(controller.phase, .error)
    XCTAssertEqual(radio.connections.count, attempts)
    XCTAssertEqual(ended.count, 1)
    XCTAssertEqual(ended.first?.0, 7)
    XCTAssertEqual(ended.first?.1, "BOARD_READY_TIMEOUT")
    XCTAssertEqual(ended.first?.2, "Board telemetry unavailable")
  }

  func testRecordingIsRefusedDuringFirstConnectButNotDuringReconnect() throws {
    var errors: [String] = []
    controller.emit = { name, body in
      if name == "onError", let message = body["message"] as? String { errors.append(message) }
    }

    XCTAssertFalse(controller.setTelemetryRecordingEnabled(true))
    XCTAssertEqual(errors, ["Recording requires a connected board"])

    ready()
    try receiveTelemetry()
    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")
    XCTAssertTrue([.reconnecting, .rescanning].contains(controller.phase))
    _ = controller.setTelemetryRecordingEnabled(true)
    XCTAssertEqual(errors, ["Recording requires a connected board"])
    _ = controller.setTelemetryRecordingEnabled(false)
  }

  func testRecordingIsRefusedWithNoBoardSessionAndNotQueuedForNextConnect() throws {
    controller.connects.stop(byRider: false)
    XCTAssertEqual(controller.phase, .idle)

    var errors: [String] = []
    controller.emit = { name, body in
      if name == "onError", let message = body["message"] as? String { errors.append(message) }
    }

    XCTAssertFalse(controller.setTelemetryRecordingEnabled(true))
    XCTAssertEqual(errors, ["Recording requires a connected board"])
    XCTAssertFalse(controller.telemetryRecordingEnabled())

    controller.connect(config: config)
    ready()
    try receiveTelemetry()
    XCTAssertFalse(controller.telemetryRecordingEnabled())
  }

  func testTemporaryLinkSessionNeverStartsAutoRecording() throws {
    try repository.updateSetting("autoRecording", rawValue: true)
    let draftBoardId = "draft-board-\(UUID().uuidString)"
    let linkConfig = BoardConnectConfig(
      appBoardId: draftBoardId,
      bleId: bleId,
      name: "Board Probe",
      transport: .direct,
      linkVersion: LinkIdentity.currentLinkVersion,
      hasBms: true,
      vescFirmwareVersion: nil,
      refloatVersion: nil,
      refloatBaseVersion: nil,
      pollIntervalMs: 250,
      batteryConfig: nil,
      liveHistoryLimitMinutes: 5,
      autoReconnect: false,
      linkAttemptId: 42
    )
    controller.connect(config: linkConfig)
    ready()
    try receiveTelemetry()

    XCTAssertFalse(controller.telemetryRecordingEnabled())
    XCTAssertNil(controller.recordingActiveBoardId())
    XCTAssertNil(try repository.getBoard(draftBoardId))
  }

  func testStaleTelemetryDisconnectsBeforeRestartingTransport() throws {
    ready()
    try receiveTelemetry()
    let disconnectsBefore = radio.disconnects
    let connectionsBefore = radio.connections.count

    scheduler.advance(4_000)

    XCTAssertTrue([.reconnecting, .rescanning].contains(controller.phase))
    XCTAssertEqual(radio.disconnects, disconnectsBefore + 1)
    XCTAssertEqual(radio.connections.count, connectionsBefore + 1)
    XCTAssertEqual(radio.events.suffix(2), ["disconnect", "connect"])
  }

  func testTrustedSessionRefreshesChangedStoredControllerIdAndSkipsMismatch() throws {
    let trustedBoardId = "trusted-controller-refresh-board"
    try repository.upsertBoard([
      "id": trustedBoardId,
      "name": "Trusted Board",
      "createdAt": Int64(2),
      "link": [
        "bleId": bleId,
        "transport": "direct",
        "linkVersion": LinkIdentity.currentLinkVersion,
        "hasBms": false,
        "vescFirmwareVersion": "FW 6.05 · 60",
        "refloatVersion": "Refloat 1.2.0",
        "refloatBaseVersion": "1.2.0",
        "controllerId": "aaaaaaaaaaaaaaaaaaaaaaaa",
      ] as [String: Any?],
    ])
    let trustedConfig = try XCTUnwrap(BoardConnectConfig.resolve(boardId: trustedBoardId, appData: repository))
    controller.connect(config: trustedConfig)
    ready()

    let uuid1: [UInt8] = [0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 1, 2, 3, 4]
    let fwPacket1: [UInt8] = [UInt8(COMM_FW_VERSION), 6, 5, UInt8(ascii: "6"), UInt8(ascii: "0"), 0] + uuid1 + [0, 0, 0]
    let refloatInfo: [UInt8] =
      [UInt8(COMM_CUSTOM_APP_DATA), UInt8(REFLOAT_MAGIC), UInt8(REFLOAT_GET_INFO), 2, 0]
      + Array("Refloat".utf8) + Array(repeating: 0, count: 13) + [1, 2, 0]

    controller.onTransportBytes(VescPacketCodec.encode(fwPacket1))
    XCTAssertEqual(controller.linkIntegrity, .checking)
    XCTAssertEqual(
      ((try repository.getBoard(trustedBoardId)?["link"] ?? nil) as? [String: Any?])?["controllerId"] as? String,
      "aaaaaaaaaaaaaaaaaaaaaaaa"
    )

    controller.onTransportBytes(VescPacketCodec.encode(refloatInfo))
    XCTAssertEqual(controller.linkIntegrity, .trusted)
    XCTAssertEqual(
      ((try repository.getBoard(trustedBoardId)?["link"] ?? nil) as? [String: Any?])?["controllerId"] as? String,
      "0123456789abcdef01020304"
    )

    let uuid2: [UInt8] = [0xff, 0xee, 0xdd, 0xcc, 0xbb, 0xaa, 0x99, 0x88, 0x77, 0x66, 0x55, 0x44]
    let fwPacket2: [UInt8] = [UInt8(COMM_FW_VERSION), 6, 5, UInt8(ascii: "6"), UInt8(ascii: "0"), 0] + uuid2 + [0, 0, 0]
    controller.onTransportBytes(VescPacketCodec.encode(fwPacket2))
    XCTAssertEqual(
      ((try repository.getBoard(trustedBoardId)?["link"] ?? nil) as? [String: Any?])?["controllerId"] as? String,
      "ffeeddccbbaa998877665544"
    )

    let mismatchedFw: [UInt8] = [UInt8(COMM_FW_VERSION), 6, 6, UInt8(ascii: "6"), UInt8(ascii: "0"), 0] + uuid1 + [0, 0, 0]
    controller.onTransportBytes(VescPacketCodec.encode(mismatchedFw))
    XCTAssertEqual(controller.linkIntegrity, .mismatched)
    XCTAssertEqual(
      ((try repository.getBoard(trustedBoardId)?["link"] ?? nil) as? [String: Any?])?["controllerId"] as? String,
      "ffeeddccbbaa998877665544"
    )
  }

  private func ready() {
    controller.onTransportConnected()
    controller.onTransportSubscribing()
    controller.onTransportReady()
    XCTAssertEqual(controller.phase, .waitingForTelemetry)
  }

  private func receiveTelemetry() throws {
    let root = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().deletingLastPathComponent()
    let jsonl = try String(contentsOf: root.appendingPathComponent("shared/fixtures/replay-thor301.jsonl"), encoding: .utf8)
    for chunk in ReplayChunkDecoder.rxChunks(jsonl) {
      controller.onTransportBytes(chunk.bytes)
      if controller.phase == .connected { return }
    }
    XCTFail("Recorded board traffic must reach connected")
  }
}

private final class RecoveryTestTransport: SessionTransport, ReconnectScanning {
  var connections: [String] = []
  var disconnects = 0
  var events: [String] = []
  func connect(deviceId: String) {
    connections.append(deviceId)
    events.append("connect")
  }
  func disconnect() {
    disconnects += 1
    events.append("disconnect")
  }
  func reconnect() {}
  func startReconnectScan() {}
  func stopReconnectScan() {}
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool { true }
  func sendRemoteInput(_ payload: [UInt8], urgent: Bool) -> Bool { true }
}
