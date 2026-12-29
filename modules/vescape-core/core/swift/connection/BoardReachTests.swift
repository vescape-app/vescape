import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/connection/BoardReachTest.kt
@MainActor
final class BoardReachTests: XCTestCase {
  private let a = LinkedBoard(boardId: "A", bleId: "AA:01")
  private let b = LinkedBoard(boardId: "B", bleId: "BB:02")
  private let c = LinkedBoard(boardId: "C", bleId: "CC:03")
  private let virtual = LinkedBoard(boardId: "V", bleId: "vb:v", announcesOnce: true)
  private var scheduler: TestScheduler!
  private var published: [BoardsInReach] = []
  private var reach: BoardReach!

  override func setUp() {
    let scheduler = TestScheduler()
    self.scheduler = scheduler
    published = []
    reach = BoardReach(
      scheduler: scheduler,
      nowMs: { scheduler.currentTimeMs },
      onChanged: { [unowned self] in published.append($0) }
    )
  }

  func testALinkedBoardIsInReachUntil30SAfterItsLastAdvertisement() {
    reach.setBoards([a], selectedBoardId: "A")
    reach.seen("aa:01", rssi: -60)
    reach.seen("ff:09", rssi: -40)
    scheduler.advance(20_000)
    reach.seen("AA:01", rssi: -70)

    scheduler.advance(REACH_EXPIRY_MS - 1)
    XCTAssertEqual(reach.current, BoardsInReach(boardIds: ["A"]))
    scheduler.advance(1)
    XCTAssertEqual(reach.current, BoardsInReach())
    XCTAssertEqual(scheduler.pendingCount, 0)
  }

  func testAdvertisementsAndSignalChangesPublishNothing() {
    reach.setBoards([a], selectedBoardId: "A")
    for index in 0..<100 {
      reach.seen("AA:01", rssi: -90 + index % 40)
      scheduler.advance(1_000)
    }
    XCTAssertEqual(published, [BoardsInReach(boardIds: ["A"])])
  }

  func testTheStrongestOtherBoardIsOfferedAndKeptWhileItStaysInReach() {
    reach.setBoards([a, b, c], selectedBoardId: "A")
    reach.seen("BB:02", rssi: -80)
    scheduler.advance(200)
    reach.seen("CC:03", rssi: -50)
    XCTAssertNil(reach.current.switchBoardId)
    scheduler.advance(SWITCH_CHOICE_MS - 200)
    XCTAssertEqual(reach.current.switchBoardId, "C")

    let offered = published.count
    for index in 0..<60 {
      reach.seen("BB:02", rssi: index % 2 == 0 ? -30 : -95)
      reach.seen("CC:03", rssi: -90)
      scheduler.advance(1_000)
    }
    XCTAssertEqual(published.count, offered)

    for _ in 0..<30 {
      reach.seen("BB:02", rssi: -80)
      scheduler.advance(1_000)
    }
    XCTAssertEqual(reach.current, BoardsInReach(boardIds: ["B"], switchBoardId: "B"))
  }

  func testNoSwitchIsOfferedWhileTheSelectedBoardIsInReach() {
    reach.setBoards([a, b], selectedBoardId: "A")
    reach.seen("BB:02", rssi: -40)
    scheduler.advance(SWITCH_CHOICE_MS)
    XCTAssertEqual(reach.current.switchBoardId, "B")

    reach.seen("AA:01", rssi: -90)
    XCTAssertEqual(reach.current, BoardsInReach(boardIds: ["A", "B"]))

    scheduler.advance(20_000)
    reach.seen("BB:02", rssi: -40)
    scheduler.advance(10_000)
    XCTAssertEqual(reach.current, BoardsInReach(boardIds: ["B"], switchBoardId: "B"))
  }

  func testSelectingAnotherBoardChoosesTheOfferAgain() {
    reach.setBoards([a, b], selectedBoardId: "A")
    reach.seen("BB:02", rssi: -40)
    scheduler.advance(SWITCH_CHOICE_MS)

    reach.setBoards([a, b], selectedBoardId: "B")
    XCTAssertEqual(reach.current, BoardsInReach(boardIds: ["B"]))
  }

  func testADeletedOrRelinkedBoardLeavesReachUntilItsNewLinkIsSeen() {
    reach.setBoards([a, b], selectedBoardId: "A")
    reach.seen("AA:01", rssi: -60)
    reach.seen("BB:02", rssi: -60)

    reach.setBoards([LinkedBoard(boardId: "A", bleId: "AA:99")], selectedBoardId: "A")
    XCTAssertEqual(reach.current, BoardsInReach())
    reach.seen("AA:01", rssi: -60)
    reach.seen("BB:02", rssi: -60)
    XCTAssertEqual(reach.current, BoardsInReach())
    reach.seen("AA:99", rssi: -60)
    XCTAssertEqual(reach.current, BoardsInReach(boardIds: ["A"]))
  }

  func testAVirtualBoardStaysUntilItIsWithdrawnAlsoWithoutBluetooth() {
    reach.setBoards([a, virtual], selectedBoardId: "V")
    reach.seen("vb:v", rssi: -60)
    reach.seen("AA:01", rssi: -60)
    scheduler.advance(10 * 60_000)
    XCTAssertEqual(reach.current, BoardsInReach(boardIds: ["V"]))

    reach.radioLost()
    XCTAssertEqual(reach.current, BoardsInReach(boardIds: ["V"]))
    reach.withdrawn("vb:v")
    XCTAssertEqual(reach.current, BoardsInReach())
  }

  func testLosingBluetoothTakesEveryRealBoardOutOfReach() {
    reach.setBoards([a, b], selectedBoardId: "A")
    reach.seen("AA:01", rssi: -60)
    reach.seen("BB:02", rssi: -60)

    reach.radioLost()
    XCTAssertEqual(reach.current, BoardsInReach())
    XCTAssertEqual(scheduler.pendingCount, 0)
  }
}
