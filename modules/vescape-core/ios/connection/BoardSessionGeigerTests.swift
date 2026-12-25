import GRDB
import VescapeCore
import XCTest
@testable import VescapeNative

@MainActor
final class BoardSessionGeigerTests: XCTestCase {
  private var repository: AppDataRepository!
  private var scheduler: TestScheduler!
  private var radio: GeigerTestTransport!
  private var sessionSpy: GeigerAudioSessionSpy!
  private var sessionPool: AlertAudioSessionLeasePool!
  private var player: AlertAudioPlayer!
  private var controller: BoardSessionController!
  private var config: BoardConnectConfig!
  private var linkCues: [(BoardLinkCue, Bool)] = []
  private let boardId = "geiger-test-board"
  private let bleId = "2AA724EF-104A-479A-A36F-004910FBD291"
  private let geigerRuleId = "duty-geiger"
  private let singleRuleId = "speed-single"

  private var assetsDirectory: URL {
    URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .appendingPathComponent("../../../../shared/alerts/packs")
      .standardizedFileURL
  }

  override func setUpWithError() throws {
    let queue = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(queue)
    let repository = AppDataRepository.forTesting(dbWriter: queue)
    self.repository = repository
    for key in ["boardWarningsEnabled", "autoRecording", "vescFaultCollectionEnabled"] {
      try repository.updateSetting(key, rawValue: false)
    }
    try repository.updateSetting("connectionSoundsEnabled", rawValue: true)
    try repository.upsertBoard([
      "id": boardId,
      "name": "Geiger test",
      "createdAt": Int64(1),
      "link": ["bleId": bleId, "transport": "direct"] as [String: Any?],
    ])
    try repository.upsertAlertRule([
      "boardId": boardId,
      "id": geigerRuleId,
      "controlId": "duty",
      "threshold": 75.0,
      "thresholdMax": 90.0,
      "enabled": true,
      "spec": "geiger:soft",
      "createdAt": Int64(1),
    ])
    try repository.upsertAlertRule([
      "boardId": boardId,
      "id": singleRuleId,
      "controlId": "speed",
      "threshold": 30.0,
      "enabled": true,
      "spec": "alert:warning",
      "createdAt": Int64(2),
    ])

    scheduler = TestScheduler()
    radio = GeigerTestTransport()
    linkCues = []
    sessionSpy = GeigerAudioSessionSpy()
    sessionPool = AlertAudioSessionLeasePool(controller: sessionSpy)
    player = AlertAudioPlayer(assetsDirectory: assetsDirectory, outputVolume: 0, audioSessionPool: sessionPool)
    player.onBoardLinkCueForTesting = { [weak self] cue, playCue in
      self?.linkCues.append((cue, playCue))
    }
    controller = BoardSessionController(
      appData: repository,
      scheduler: scheduler,
      transport: radio,
      alertAudioPlayer: player
    )
    controller.appVisible = true
    config = try XCTUnwrap(BoardConnectConfig.resolve(boardId: boardId, appData: repository))
    controller.connect(config: config, onSuccess: {}, onError: { _, _ in })
    ready()
  }

  override func tearDown() {
    _ = controller?.stopBoard()
    player?.release()
    controller = nil
    player = nil
    sessionPool = nil
    sessionSpy = nil
    radio = nil
    scheduler = nil
    repository = nil
    super.tearDown()
  }

  func testFaultFrameStopsTickingAndSustainedGeigerAndResumesOnNextInRangeFrame() {
    sendTelemetry(dutyPercent: 80)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], false)

    sendFault(code: 7)
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)

    sendTelemetry(dutyPercent: 80)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], false)

    sendTelemetry(dutyPercent: 92)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], true)

    sendFault(code: 7)
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)

    sendTelemetry(dutyPercent: 92)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], true)
  }

  func testStaleTelemetryStopsGeigerPlaysLinkLostCueAndResumesAfterReconnect() {
    sendTelemetry(dutyPercent: 80)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], false)
    linkCues.removeAll()

    scheduler.advance(4_000)

    XCTAssertTrue([.reconnecting, .rescanning].contains(controller.phase))
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)
    XCTAssertTrue(linkCues.contains { $0.0 == .off && $0.1 })

    ready()
    sendTelemetry(dutyPercent: 92)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], true)

    scheduler.advance(4_000)
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)

    ready()
    sendTelemetry(dutyPercent: 92)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], true)
  }

  func testLinkLossStopsTickingAndSustainedGeigerPreservesOtherSoundsAndResumes() {
    sendTelemetry(dutyPercent: 80)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], false)
    linkCues.removeAll()

    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")

    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)
    XCTAssertTrue(linkCues.contains { $0.0 == .off && $0.1 })

    let singleCompleted = expectation(description: "one-shot alert still plays after geiger stop")
    player.playSingle(spec: "alert:warning") { outcome in
      if outcome == .completed { singleCompleted.fulfill() }
    }
    wait(for: [singleCompleted], timeout: 5)

    ready()
    sendTelemetry(dutyPercent: 92)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], true)

    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)

    ready()
    sendTelemetry(dutyPercent: 92)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], true)
  }

  func testStopPollingStopsGeigerAndIgnoresInFlightTelemetryUntilPollingResumes() {
    sendTelemetry(dutyPercent: 80)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], false)

    controller.stopPollingForTesting()
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)

    sendTelemetry(dutyPercent: 92)
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)

    controller.startPollingForTesting()
    sendTelemetry(dutyPercent: 92)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], true)

    controller.stopPollingForTesting()
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)

    sendTelemetry(dutyPercent: 92)
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)

    controller.startPollingForTesting()
    sendTelemetry(dutyPercent: 80)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], false)
  }

  func testSessionGeigerStopsDoNotKillSettingsGeigerPreview() {
    var createdPreviewPlayers = 0
    var previewPlayer: AlertAudioPlayer!
    let testSession = AlertTestSession(makePreviewPlayer: {
      createdPreviewPlayers += 1
      let created = AlertAudioPlayer(
        assetsDirectory: self.assetsDirectory,
        outputVolume: 0,
        speedScaleAllowed: false,
        audioSessionPool: self.sessionPool
      )
      previewPlayer = created
      return created
    })
    defer { testSession.releasePreview() }

    testSession.startGeigerSimulation(spec: "geiger:mid", rangeDepth: 0.6, appData: repository)
    XCTAssertEqual(createdPreviewPlayers, 1)
    XCTAssertEqual(previewPlayer.activeGeigerStateForTesting(), ["preview": false])
    XCTAssertEqual(sessionSpy.deactivations, 0)

    sendTelemetry(dutyPercent: 80)
    XCTAssertEqual(player.activeGeigerStateForTesting()[geigerRuleId], false)

    sendFault(code: 3)
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)
    XCTAssertEqual(previewPlayer.activeGeigerStateForTesting(), ["preview": false])
    XCTAssertEqual(sessionSpy.deactivations, 0)

    sendTelemetry(dutyPercent: 92)
    scheduler.advance(4_000)
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)
    XCTAssertEqual(previewPlayer.activeGeigerStateForTesting(), ["preview": false])
    XCTAssertEqual(sessionSpy.deactivations, 0)

    ready()
    sendTelemetry(dutyPercent: 92)
    controller.onTransportDisconnected(intentional: false, status: nil, message: "out of range")
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)
    XCTAssertEqual(previewPlayer.activeGeigerStateForTesting(), ["preview": false])
    XCTAssertEqual(sessionSpy.deactivations, 0)

    _ = controller.stopBoard()
    let sessionIdleDeadline = Date().addingTimeInterval(5)
    while Date() < sessionIdleDeadline, player.isEngineRunningForTesting {
      Thread.sleep(forTimeInterval: 0.02)
    }
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)
    XCTAssertFalse(player.isEngineRunningForTesting)
    XCTAssertEqual(previewPlayer.activeGeigerStateForTesting(), ["preview": false])
    XCTAssertTrue(previewPlayer.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 0)

    testSession.stopGeigerSimulation()
    let previewIdleDeadline = Date().addingTimeInterval(2)
    while Date() < previewIdleDeadline, previewPlayer.isEngineRunningForTesting {
      Thread.sleep(forTimeInterval: 0.02)
    }
    XCTAssertTrue(previewPlayer.activeGeigerStateForTesting().isEmpty)
    XCTAssertFalse(previewPlayer.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 1)

    testSession.startGeigerSimulation(spec: "geiger:hard", rangeDepth: 1.0, appData: repository)
    XCTAssertEqual(createdPreviewPlayers, 1)
    XCTAssertEqual(previewPlayer.activeGeigerStateForTesting(), ["preview": true])
    XCTAssertTrue(previewPlayer.isEngineRunningForTesting)

    testSession.releasePreview()
    XCTAssertEqual(sessionSpy.deactivations, 2)
  }

  func testAlertCoordinatorStopAllGeigerOnlyStopsOwnedRuleIds() {
    let sharedPlayer = AlertAudioPlayer(assetsDirectory: assetsDirectory, outputVolume: 0)
    defer { sharedPlayer.release() }
    let coordinator = AlertCoordinator(player: sharedPlayer, vibrateSingles: false)
    coordinator.replaceRules([
      AlertRule(
        boardId: boardId,
        id: geigerRuleId,
        controlId: "duty",
        threshold: 75,
        thresholdMax: 90,
        enabled: true,
        spec: "geiger:soft",
        createdAt: 1
      )
    ])

    sharedPlayer.updateGeiger(ruleId: "external-preview", spec: "geiger:mid", rangeDepth: 0.5)
    _ = coordinator.evaluateValues(["duty": 85], batteryPercent: nil, onDiagnostic: { _, _ in })
    XCTAssertEqual(
      sharedPlayer.activeGeigerStateForTesting(),
      ["external-preview": false, geigerRuleId: false]
    )

    coordinator.stopAllGeiger()

    XCTAssertEqual(sharedPlayer.activeGeigerStateForTesting(), ["external-preview": false])
  }

  private func ready() {
    controller.onTransportConnected()
    controller.onTransportSubscribing()
    controller.onTransportReady()
  }

  private func sendTelemetry(dutyPercent: Int) {
    var payload = [UInt8](repeating: 0, count: 42)
    payload[0] = UInt8(COMM_CUSTOM_APP_DATA)
    payload[1] = UInt8(REFLOAT_MAGIC)
    payload[2] = UInt8(REFLOAT_GET_ALLDATA)
    payload[3] = 2
    payload[10] = 2
    payload[23] = UInt8((776 >> 8) & 0xff)
    payload[24] = UInt8(776 & 0xff)
    payload[33] = UInt8(128 + dutyPercent)
    controller.onTransportBytes(VescPacketCodec.buildPacket(payload))
  }

  private func sendFault(code: Int) {
    let payload: [UInt8] = [
      UInt8(COMM_CUSTOM_APP_DATA),
      UInt8(REFLOAT_MAGIC),
      UInt8(REFLOAT_GET_ALLDATA),
      69,
      UInt8(code),
    ]
    controller.onTransportBytes(VescPacketCodec.buildPacket(payload))
  }
}

private final class GeigerTestTransport: SessionTransport, ReconnectScanning {
  func connect(deviceId: String) {}
  func disconnect() {}
  func reconnect() {}
  func startReconnectScan() {}
  func stopReconnectScan() {}
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool { true }
  func sendRemoteInput(_ payload: [UInt8], urgent: Bool) -> Bool { true }
}

private final class GeigerAudioSessionSpy: AlertAudioSessionController {
  private let lock = NSLock()
  private var _deactivations = 0

  var deactivations: Int { lock.withLock { _deactivations } }

  func configureAndActivate() throws {}
  func activate() throws {}
  func deactivate() {
    lock.withLock { _deactivations += 1 }
  }
}
