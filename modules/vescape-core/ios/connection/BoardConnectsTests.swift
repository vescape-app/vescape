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

    XCTAssertEqual(outcomes, ["ERROR"])
    XCTAssertNil(controller.connectedBoardId)
    XCTAssertTrue(ManualBoardStop.isAutoStartSuppressed(boardId: "A"))
  }

  func testAnAppStopWhileTheBoardLoadsStartsNoSessionAndStoresNothing() throws {
    let finish = rider("A")

    controller.connects.stop(byRider: false)
    finish(.success(try config("A")))

    XCTAssertEqual(outcomes, ["ERROR"])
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
    XCTAssertEqual(outcomes, ["ERROR", "PROBE_ACTIVE"])
  }

  func testAFailedReplacementKeepsTheRunningSession() throws {
    controller.connect(config: try config("A"))
    let finish = rider("B")
    XCTAssertEqual(controller.connectedBoardId, "A")

    finish(.failure(.noLink(boardId: "B")))

    XCTAssertEqual(outcomes, ["NO_LINK"])
    XCTAssertEqual(controller.connectedBoardId, "A")
    guard case let .session(session) = controller.connects.state else { return XCTFail("The session was lost") }
    XCTAssertEqual(session.boardId, "A")
  }

  func testAStartThatCannotConnectShowsItsErrorAndLeavesTheNextConnectFree() throws {
    rider("A")(.success(withoutTransport(bleId: UUID().uuidString)))

    XCTAssertEqual(outcomes, ["NEEDS_LINK"])
    XCTAssertEqual(controller.phase, .error)
    XCTAssertEqual(controller.connects.state, .idle)
    controller.connect(config: try config("A"))
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testAVirtualBoardWithoutATransportEndsTheOldSessionAndOpensNoSimulatedSource() throws {
    let gpsPhase = controller.gpsPhase()
    controller.connect(config: try config("B"))

    rider("A")(.success(withoutTransport(bleId: "vb:unlinked")))

    XCTAssertEqual(outcomes, ["NEEDS_LINK"])
    XCTAssertEqual(controller.connects.state, .idle)
    XCTAssertNil(controller.connectedBoardId)
    XCTAssertEqual(controller.gpsPhase(), gpsPhase)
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

    XCTAssertEqual(presence.watched, [try config("A").bleId])
  }

  func testABoardOutOfRangeLeavesTheAppIdleUntilItAdvertises() throws {
    openApp()
    XCTAssertEqual(presence.watched, [try config("A").bleId])
    XCTAssertEqual(controller.phase, .idle)
    XCTAssertNil(controller.connectedBoardId)

    presence.seen(try config("B").bleId)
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
    XCTAssertEqual(presence.watched, [try config("A").bleId])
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
    XCTAssertEqual(presence.watched, [try config("A").bleId])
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
    XCTAssertEqual(presence.watched, [try config("A").bleId])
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
    presence.seen(old)
    scheduler.advance(0)
    XCTAssertNil(controller.connectedBoardId)
    XCTAssertEqual(presence.watched, [relinked])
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
    presence.seen(try config(boardId).bleId)
    scheduler.advance(0)
  }

  private func rider(_ boardId: String) -> BoardStartRequest.Loaded {
    var finish: BoardStartRequest.Loaded = { _ in }
    controller.connects.start(BoardStartRequest(
      origin: .rider,
      boardId: boardId,
      load: { finish = $0 },
      onError: { [unowned self] code, _ in outcomes.append(code) }
    ))
    return finish
  }

  private func config(_ boardId: String) throws -> BoardConnectConfig {
    try XCTUnwrap(BoardConnectConfig.resolve(boardId: boardId, appData: repository))
  }
}
