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
    })
    outcomes = []
  }

  override func tearDown() {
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
    let withoutTransport = BoardConnectConfig(
      appBoardId: "A", bleId: UUID().uuidString, name: "A", transport: nil, linkVersion: nil,
      hasBms: nil, vescFirmwareVersion: nil, refloatVersion: nil, refloatBaseVersion: nil, pollIntervalMs: 100,
      liveHistoryLimitMinutes: 5
    )

    rider("A")(.success(withoutTransport))

    XCTAssertEqual(outcomes, ["NEEDS_LINK"])
    XCTAssertEqual(controller.phase, .error)
    XCTAssertEqual(controller.connects.state, .idle)
    controller.connect(config: try config("A"))
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testLaunchFollowsItsSettingAndTheManualDisconnect() throws {
    try repository.updateSetting("autoConnect", rawValue: false)
    launch()
    XCTAssertNil(controller.connectedBoardId)

    try repository.updateSetting("autoConnect", rawValue: true)
    ManualBoardStop.suppressAutoStart(boardId: "A")
    launch()
    XCTAssertNil(controller.connectedBoardId)

    ManualBoardStop.clearAutoStartSuppression()
    launch()
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  func testRestorationAndLaunchMakeOneSession() throws {
    SessionResumeStore.shared.save(appBoardId: "B", bleId: try config("B").bleId, recordingActive: false)
    controller.prepareForLaunch()
    launch()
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
    launch()
    XCTAssertEqual(controller.connectedBoardId, "A")
  }

  private func launch() {
    controller.connects.launch()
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
