import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/battery/ExternalBatterySessionTest.kt
final class ExternalBatterySessionTests: XCTestCase {
  private final class FakeTransport: ExternalBatteryTransport {
    private let onConnect: () -> Void
    init(onConnect: @escaping () -> Void) { self.onConnect = onConnect }
    func connect(listener: ExternalBatteryTransportListener) { onConnect() }
    func write(_ payload: [UInt8]) {}
    func disconnect() {}
  }

  private let scheduler = TestScheduler()
  private var connects: [String] = []
  private lazy var session = ExternalBatterySession(
    scheduler: scheduler,
    nowMs: { [scheduler] in scheduler.currentTimeMs },
    transportFor: { [unowned self] deviceId, _ in
      FakeTransport { [unowned self] in self.connects.append(deviceId) }
    },
    log: { _, _ in },
    onChanged: {})

  private func battery(
    _ id: String, boardId: String? = nil, deviceId: String?, typeId: String = "ssbms"
  ) -> ExternalBattery {
    ExternalBattery(id: id, name: "Battery \(id)", typeId: typeId, boardId: boardId, deviceId: deviceId)
  }

  private func battery(_ id: String, boardId: String? = nil, typeId: String = "ssbms") -> ExternalBattery {
    battery(id, boardId: boardId, deviceId: "device-\(id)", typeId: typeId)
  }

  private func isConnecting(_ id: String) -> Bool {
    (session.connection(id)?.link.phase ?? .idle) != .idle
  }

  func testConnectsOnlyWhileWatchedOrWhileItsBoardIsConnected() {
    session.setBatteries([battery("a", boardId: "board"), battery("b", boardId: "board"), battery("c")])
    XCTAssertTrue(connects.isEmpty)

    session.setBoardLink(deviceId: "board-device", connectedBoardId: nil)
    XCTAssertTrue(connects.isEmpty)
    session.setBoardLink(deviceId: "board-device", connectedBoardId: "board")
    XCTAssertEqual(["device-a", "device-b"], connects)

    session.setWatched(["a", "c"])
    XCTAssertTrue(isConnecting("c"))
    session.setBoardLink(deviceId: nil, connectedBoardId: nil)
    XCTAssertTrue(isConnecting("a"))
    XCTAssertFalse(isConnecting("b"))
    session.setWatched([])
    XCTAssertFalse(isConnecting("a"))
    XCTAssertFalse(isConnecting("c"))
  }

  func testGoingToTheBackgroundKeepsOnlyBatteriesOfTheConnectedBoard() {
    session.setBatteries([battery("a", boardId: "board"), battery("b")])
    session.setBoardLink(deviceId: "board-device", connectedBoardId: "board")
    session.setWatched(["b"])
    XCTAssertTrue(session.startCandidate(deviceId: "new-device", typeId: "ssbms"))

    session.setVisible(false)
    XCTAssertTrue(isConnecting("a"))
    XCTAssertFalse(isConnecting("b"))
    XCTAssertNil(session.candidate)

    session.setVisible(true)
    XCTAssertTrue(isConnecting("b"))
  }

  func testOpeningTheScreenRetriesAtOnceButABoardChangeDoesNot() {
    session.setBatteries([battery("a", boardId: "board")])
    session.setBoardLink(deviceId: "board-device", connectedBoardId: "board")
    session.connection("a")?.link.onTransportClosed(.connectFailed)

    session.setBoardLink(deviceId: "other-device", connectedBoardId: "board")
    XCTAssertEqual(1, connects.count)
    session.setWatched(["a"])
    XCTAssertEqual(2, connects.count)
  }

  func testNeverOpensADeviceTheBoardLinkOrAnotherBatteryUses() {
    session.setBatteries([battery("a")])
    session.setWatched(["a"])
    XCTAssertFalse(session.startCandidate(deviceId: "device-a", typeId: "ssbms"))

    XCTAssertTrue(session.startCandidate(deviceId: "board-device", typeId: "ssbms"))
    session.setBoardLink(deviceId: "board-device", connectedBoardId: nil)
    XCTAssertNil(session.candidate)
    XCTAssertFalse(session.startCandidate(deviceId: "board-device", typeId: "ssbms"))

    session.setBoardLink(deviceId: "device-a", connectedBoardId: nil)
    XCTAssertFalse(isConnecting("a"))
  }

  func testUnknownTypesAndBatteriesWithoutADeviceStaySavedAndUnconnected() {
    session.setBatteries([battery("a", typeId: "future"), battery("b", deviceId: nil)])
    session.setWatched(["a", "b"])
    XCTAssertEqual(2, session.batteries.count)
    XCTAssertTrue(connects.isEmpty)
    XCTAssertFalse(session.startCandidate(deviceId: "new-device", typeId: "future"))
  }

  func testSavingACandidateKeepsItsConnection() {
    _ = session.startCandidate(deviceId: "device-a", typeId: "ssbms")
    let link = session.candidate?.link
    session.setWatched(["a"])
    session.adoptCandidate(as: "a")
    session.setBatteries([battery("a")])

    XCTAssertNil(session.candidate)
    XCTAssertTrue(link != nil && link === session.connection("a")?.link)
    XCTAssertTrue(isConnecting("a"))
    XCTAssertEqual(["device-a"], connects)
  }

  func testARemovedOrRelinkedBatteryDropsItsOldConnection() {
    session.setBatteries([battery("a"), battery("b")])
    session.setWatched(["a", "b"])
    let removed = session.connection("a")?.link
    let relinked = session.connection("b")?.link

    session.setBatteries([battery("b", deviceId: "replacement")])
    XCTAssertNil(session.connection("a"))
    XCTAssertEqual(.idle, removed?.phase)
    XCTAssertEqual(.idle, relinked?.phase)
    XCTAssertEqual("replacement", connects.last)
  }
}
