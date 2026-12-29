import VescapeCore
import GRDB
import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/service/BoardConnectsTest.kt
@MainActor
final class BoardConnectsTests: XCTestCase {
  private var repository: AppDataRepository!
  private var scheduler: TestScheduler!
  private var controller: BoardSessionController!
  private var presence: BoardPresenceScanner!
  private var outcomes: [String] = []
  private var errorEvents: [String] = []

  override func setUpWithError() throws {
    let queue = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(queue)
    repository = AppDataRepository.forTesting(dbWriter: queue)
    try repository.updateSetting("connectionSoundsEnabled", rawValue: false)
    for id in ["A", "B"] {
      try repository.upsertBoard([
        "id": id, "name": id, "createdAt": Int64(1),
        "link": ["bleId": UUID().uuidString, "transport": "direct"] as [String: Any?],
      ])
    }
    try repository.updateSetting("selectedBoardId", rawValue: "A")
    SessionResumeStore.shared.clear()
    ManualBoardStop.clearAutoStartSuppression()
    scheduler = TestScheduler()
    controller = BoardSessionController(appData: repository, scheduler: scheduler, makeGatt: {
      VescGattClient(listener: $0, scanListener: $0, scheduler: $1)
    }, makePresence: { [unowned self] in
      presence = BoardPresenceScanner(scheduler: $0, isAuthorized: { false })
      return presence
    })
    outcomes = []
    errorEvents = []
    controller.emit = { [unowned self] name, body in
      if name == "onError", let message = body["message"] as? String { errorEvents.append(message) }
    }
  }

  override func tearDown() {
    controller.appVisible = false
    controller.connects.linkingChanged(active: false)
    controller.connects.stop(byRider: false)
    SessionResumeStore.shared.clear()
    ManualBoardStop.clearAutoStartSuppression()
    super.tearDown()
  }

  func testARiderStopWhileTheBoardLoadsStartsNoSessionAndStoresTheDisconnect() throws {
    let finish = rider("A")

    controller.connects.stop(byRider: true)
    finish(.success(try config("A")))

    XCTAssertEqual(outcomes, ["rejected ERROR"])
    XCTAssertNil(controller.connectedBoardId)
    XCTAssertTrue(ManualBoardStop.isAutoStartSuppressed(boardId: "A"))
  }

  func testAnAppStopWhileTheBoardLoadsStartsNoSessionAndStoresNothing() throws {
    let finish = rider("A")

    controller.connects.stop(byRider: false)
    finish(.success(try config("A")))

    XCTAssertEqual(outcomes, ["rejected ERROR"])
    XCTAssertNil(controller.connectedBoardId)
    XCTAssertFalse(ManualBoardStop.isAutoStartSuppressed(boardId: "A"))
  }

  func testABoardProbeWhileTheBoardLoadsStartsNoSession() throws {
    let finish = rider("A")

    controller.connects.linkingChanged(active: true)
    finish(.success(try config("A")))

    XCTAssertEqual(controller.connects.state, .linking)
    XCTAssertNil(controller.connectedBoardId)
    _ = rider("A")
    XCTAssertEqual(outcomes, ["rejected ERROR", "rejected PROBE_ACTIVE"])
  }

  func testAFailedReplacementKeepsTheRunningSession() throws {
    controller.connect(config: try config("A"))
    let finish = rider("B")
    XCTAssertEqual(controller.connectedBoardId, "A")

    finish(.failure(.noLink(boardId: "B")))

    XCTAssertEqual(outcomes, ["rejected NO_LINK"])
    XCTAssertEqual(controller.connectedBoardId, "A")
    guard case let .session(session) = controller.connects.state else { return XCTFail("The session was lost") }
    XCTAssertEqual(session.boardId, "A")
  }

  func testAStartThatCannotConnectShowsItsErrorAndLeavesTheNextConnectFree() throws {
    rider("A")(.success(withoutTransport(bleId: UUID().uuidString)))

    XCTAssertEqual(outcomes, ["failed NEEDS_LINK", "begun"])
    XCTAssertEqual(errorEvents.count, 1)
    XCTAssertEqual(controller.phase, .error)
    XCTAssertEqual(controller.connects.state, .idle)
    controller.connect(config: try config("A"))
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testAVirtualBoardWithoutATransportEndsTheOldSessionAndOpensNoSimulatedSource() throws {
    let gpsPhase = controller.gpsPhase()
    controller.connect(config: try config("B"))

    rider("A")(.success(withoutTransport(bleId: "vb:unlinked")))

    XCTAssertEqual(outcomes, ["failed NEEDS_LINK", "begun"])
    XCTAssertEqual(errorEvents.count, 1)
    XCTAssertEqual(controller.connects.state, .idle)
    XCTAssertNil(controller.connectedBoardId)
    XCTAssertEqual(controller.gpsPhase(), gpsPhase)
  }

  func testAConnectIsAnsweredWhenItsSessionBeginsAndALaterRetryIsReportedOnce() throws {
    rider("A")(.success(try config("A")))
    XCTAssertEqual(outcomes, ["begun"])
    XCTAssertEqual(errorEvents, [])

    controller.onTransportDisconnected(intentional: false, status: nil, message: nil)
    controller.onTransportDisconnected(intentional: false, status: nil, message: nil)

    XCTAssertEqual(outcomes, ["begun", "failed RECONNECTING"])
    XCTAssertEqual(errorEvents, ["Board unavailable, retrying"])
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testAConnectTimeoutIsReportedOnceAndTheSessionKeepsRetrying() throws {
    rider("A")(.success(try config("A")))

    controller.onConnectTimeout(stage: .connecting, elapsedMs: 20_000, timeoutMs: 20_000)

    XCTAssertEqual(outcomes, ["begun", "failed CONNECT_TIMEOUT"])
    XCTAssertEqual(errorEvents, ["Timed out connecting to board"])
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testATerminalFailureAfterTheSessionBeganSendsOneErrorEvent() throws {
    rider("A")(.success(try config("A")))

    controller.onTransportFailure(code: "INVALID_DEVICE", message: "invalid identifier")

    XCTAssertEqual(outcomes, ["begun", "failed INVALID_DEVICE"])
    XCTAssertEqual(errorEvents, ["invalid identifier"])
    XCTAssertEqual(controller.phase, .error)
    XCTAssertEqual(controller.connects.state, .idle)
  }

  func testAReplacedConnectWasAlreadyAnsweredAndIsReportedOnce() throws {
    rider("A")(.success(try config("A")))
    rider("B")(.success(try config("B")))

    XCTAssertEqual(outcomes, ["begun", "failed ERROR", "begun"])
    XCTAssertEqual(errorEvents, ["Board session ended"])
    XCTAssertEqual(controller.connectedBoardId, "B")
  }

  func testLaunchFollowsItsSettingAndTheManualDisconnect() throws {
    try repository.updateSetting("autoConnect", rawValue: false)
    openApp()
    XCTAssertEqual(controller.connects.state, .idle)

    try repository.updateSetting("autoConnect", rawValue: true)
    ManualBoardStop.suppressAutoStart(boardId: "A")
    openApp()
    XCTAssertEqual(controller.connects.state, .idle)

    ManualBoardStop.clearAutoStartSuppression()
    openApp()
    try seeBoard("A")
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testRestorationAndLaunchMakeOneSession() throws {
    SessionResumeStore.shared.save(appBoardId: "B", bleId: try config("B").bleId, recordingActive: false)
    controller.prepareForLaunch()
    openApp()
    XCTAssertEqual(presence.watched, [])
    XCTAssertNil(controller.connectedBoardId)

    controller.onGattRestored(peripheralIds: [])
    controller.onGattRestored(peripheralIds: [])

    XCTAssertEqual(controller.connectedBoardId, "B")
    XCTAssertEqual(SessionResumeStore.shared.pending?.appBoardId, "B")
    scheduler.advance(15_000)
    XCTAssertEqual(controller.connectedBoardId, "B")
  }

  func testAnExpiredRestorationDoesNotBlockLaterConnects() throws {
    SessionResumeStore.shared.save(appBoardId: "B", bleId: try config("B").bleId, recordingActive: false)
    controller.prepareForLaunch()

    scheduler.advance(15_000)

    XCTAssertEqual(controller.connects.state, .idle)
    XCTAssertNil(SessionResumeStore.shared.pending)
    controller.onGattRestored(peripheralIds: [])
    XCTAssertNil(controller.connectedBoardId)
    openApp()
    try seeBoard("A")
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testARestorationThatExpiresWhileVisibleStartsWaiting() throws {
    SessionResumeStore.shared.save(appBoardId: "B", bleId: try config("B").bleId, recordingActive: false)
    controller.prepareForLaunch()
    openApp()

    scheduler.advance(15_000)

    XCTAssertEqual(presence.watched, [try config("A").bleId, try config("B").bleId])
  }

  func testABoardOutOfRangeLeavesTheAppIdleUntilItAdvertises() throws {
    openApp()
    XCTAssertEqual(presence.watched, [try config("A").bleId, try config("B").bleId])
    XCTAssertEqual(controller.phase, .idle)
    XCTAssertNil(controller.connectedBoardId)

    try see("B")
    scheduler.advance(0)
    XCTAssertNil(controller.connectedBoardId)

    try seeBoard("A")
    let session = controller.connects.state
    XCTAssertEqual(controller.connectedBoardId, "A")
    XCTAssertEqual(presence.watched, [])
    try seeBoard("A")
    XCTAssertEqual(controller.connects.state, session)
  }

  func testHidingTheAppStopsWaitingAndOpeningItWaitsAgain() throws {
    openApp()
    controller.appVisible = false
    XCTAssertEqual(presence.watched, [])
    XCTAssertEqual(controller.connects.state, .idle)

    openApp()
    XCTAssertEqual(presence.watched, [try config("A").bleId, try config("B").bleId])
  }

  func testAProcessWithoutUINeitherWaitsNorConnects() {
    controller.connects.launch()
    scheduler.advance(0)
    XCTAssertEqual(controller.connects.state, .idle)
    XCTAssertEqual(presence.watched, [])
  }

  func testARiderStopWhileWaitingHoldsUntilABoardIsSelected() throws {
    openApp()
    controller.connects.stop(byRider: true)
    openApp()
    XCTAssertEqual(controller.connects.state, .idle)

    controller.connects.boardSelected("A")
    scheduler.advance(0)
    XCTAssertEqual(presence.watched, [try config("A").bleId, try config("B").bleId])
  }

  func testANearbySelectedBoardIsInReachButNotConnectedWithAutoConnectOffOrAfterAManualStop() throws {
    try repository.updateSetting("autoConnect", rawValue: false)
    openApp()
    XCTAssertEqual(try inReach(), [])

    try seeBoard("A")
    XCTAssertEqual(controller.connects.state, .idle)
    XCTAssertEqual(try inReach(), ["A"])

    try repository.updateSetting("autoConnect", rawValue: true)
    controller.connects.launch()
    scheduler.advance(0)
    try seeBoard("A")
    XCTAssertEqual(controller.connectedBoardId, "A")
    XCTAssertEqual(try inReach(), [])
    controller.connects.stop(byRider: true)
    scheduler.advance(0)
    try seeBoard("A")
    XCTAssertEqual(controller.connects.state, .idle)
    XCTAssertEqual(try inReach(), ["A"])
  }

  func testAnotherBoardInReachLeavesAutoConnectWaitingAndASessionClearsIt() throws {
    openApp()
    let waiting = controller.connects.state
    try seeBoard("B")
    XCTAssertEqual(try inReach(), ["B"])
    XCTAssertEqual(controller.connects.state, waiting)

    rider("B")(.success(try config("B")))
    XCTAssertEqual(controller.connectedBoardId, "B")
    XCTAssertEqual(presence.watched, [])
    XCTAssertEqual(try inReach(), [])
  }

  func testReachPublishesOncePerChangeAndEndsWhenTheAppHidesOrBluetoothGoesOff() throws {
    openApp()
    var published = 0
    controller.onStateChanged = { published += 1 }
    for rssi in -60 ... -40 { try see("B", rssi: rssi) }
    XCTAssertEqual(published, 1)

    presence.onBluetoothOff?()
    XCTAssertEqual(try inReach(), [])
    try see("B")
    XCTAssertEqual(try inReach(), ["B"])

    controller.appVisible = false
    XCTAssertEqual(try inReach(), [])
    XCTAssertEqual(presence.watched, [])
  }

  func testADeletedBoardLeavesReach() throws {
    openApp()
    try see("B")
    try repository.deleteBoard("B")
    controller.connects.boardChanged("B", bleId: nil)
    scheduler.advance(0)
    XCTAssertEqual(try inReach(), [])
  }

  func testAVirtualBoardAlreadyAnnouncedConnectsOnceAutoConnectStartsWaiting() throws {
    try repository.upsertBoard([
      "id": "A", "name": "A", "createdAt": Int64(1),
      "link": ["bleId": "vb:a", "transport": "direct"] as [String: Any?],
    ])
    try repository.updateSetting("autoConnect", rawValue: false)
    openApp()
    presence.announce("vb:a", rssi: -60)
    XCTAssertEqual(try inReach(), ["A"])
    XCTAssertEqual(controller.connects.state, .idle)

    try repository.updateSetting("autoConnect", rawValue: true)
    controller.connects.launch()
    scheduler.advance(0)
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testBoardSetupPausesWaitingUntilItClosesAlsoAfterItsBoardProbe() throws {
    openApp()
    controller.connects.boardSetupChanged(open: true)
    controller.connects.linkingChanged(active: true)
    controller.connects.stop(byRider: false)
    controller.connects.linkingChanged(active: false)
    controller.connects.appResumed()
    scheduler.advance(0)
    XCTAssertEqual(presence.watched, [])

    controller.connects.boardSetupChanged(open: false)
    scheduler.advance(0)
    XCTAssertEqual(presence.watched, [try config("A").bleId, try config("B").bleId])
  }

  func testARelinkedBoardIsWatchedAtItsNewId() throws {
    openApp()
    let old = try config("A").bleId
    let waiting = controller.connects.state
    controller.connects.boardChanged("A", bleId: old)
    XCTAssertEqual(controller.connects.state, waiting)

    let relinked = UUID().uuidString
    try repository.upsertBoard([
      "id": "A", "name": "A", "createdAt": Int64(1),
      "link": ["bleId": relinked, "transport": "direct"] as [String: Any?],
    ])
    controller.connects.boardChanged("A", bleId: relinked)
    presence.discovered(try XCTUnwrap(UUID(uuidString: old)), rssi: -50)
    scheduler.advance(0)
    XCTAssertNil(controller.connectedBoardId)
    XCTAssertEqual(presence.watched, [relinked, try config("B").bleId])
  }

  private func withoutTransport(bleId: String) -> BoardConnectConfig {
    BoardConnectConfig(
      appBoardId: "A", bleId: bleId, name: "A", transport: nil, linkVersion: nil,
      hasBms: nil, vescFirmwareVersion: nil, refloatVersion: nil, refloatBaseVersion: nil, pollIntervalMs: 100,
      liveHistoryLimitMinutes: 5
    )
  }

  private func openApp() {
    controller.appVisible = false
    controller.appVisible = true
    scheduler.advance(0)
  }

  private func seeBoard(_ boardId: String) throws {
    try see(boardId)
    scheduler.advance(0)
  }

  private func see(_ boardId: String, rssi: Int = -50) throws {
    presence.discovered(try XCTUnwrap(UUID(uuidString: try config(boardId).bleId)), rssi: rssi)
  }

  private func reach() throws -> [String: Any?] {
    let state = LiveStateMapper.buildLiveState(coordinator: controller, appData: repository)
    return try XCTUnwrap(state["reach"] as? [String: Any?])
  }

  private func inReach() throws -> [String]? { try reach()["boardIds"] as? [String] }

  private func rider(_ boardId: String) -> BoardStartRequest.Loaded {
    var finish: BoardStartRequest.Loaded = { _ in }
    controller.connects.start(BoardStartRequest(
      origin: .rider,
      boardId: boardId,
      load: { finish = $0 },
      onBegun: { [unowned self] in outcomes.append("begun") },
      onRejected: { [unowned self] code, _ in outcomes.append("rejected \(code)") },
      onError: { [unowned self] code, message in
        outcomes.append("failed \(code)")
        controller.reportConnectError(message)
      }
    ))
    return finish
  }

  private func config(_ boardId: String) throws -> BoardConnectConfig {
    try XCTUnwrap(BoardConnectConfig.resolve(boardId: boardId, appData: repository))
  }
}
