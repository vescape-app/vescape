import XCTest

@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/standalone/WatchHoldsTest.kt
@MainActor
final class WatchHoldsTests: XCTestCase {
  private var scheduler: TestScheduler!
  private var changes: [String] = []
  private var holds: WatchHolds!

  override func setUp() {
    let scheduler = TestScheduler()
    self.scheduler = scheduler
    changes = []
    holds = WatchHolds(scheduler: scheduler, nowMs: { scheduler.currentTimeMs }) { [unowned self] boardId in
      changes.append(boardId + (holds.holdOf(boardId) == nil ? " free" : " held"))
    }
  }

  private func holdOf(_ boardId: String) -> WatchHold? { holds.holdOf(boardId) }

  private func status(
    _ session: String = "s1", _ board: String = "A", at: Int64 = 1, state: WatchSessionState = .connected
  ) -> WatchSessionStatus {
    WatchSessionStatus(
      sessionId: session, boardId: board, state: state, recording: true, sinceMs: 0, updatedAtMs: at
    )
  }

  func testAHoldLasts90SFromThePhoneReceiptWhateverTheWatchClockSays() {
    holds.received("w", status(at: 9_000_000_000))
    scheduler.advance(60_000)
    holds.received("w", status(at: 9_000_000_001))

    scheduler.advance(WATCH_HOLD_TTL_MS - 1)
    XCTAssertEqual(holdOf("A")?.status.sessionId, "s1")
    scheduler.advance(1)

    XCTAssertNil(holdOf("A"))
    XCTAssertEqual(changes, ["A held", "A held", "A free"])
    XCTAssertEqual(scheduler.pendingCount, 0)
  }

  func testADuplicateOrOlderStatusDoesNotExtendTheHold() {
    holds.received("w", status(at: 5))
    scheduler.advance(80_000)
    XCTAssertFalse(holds.received("w", status(at: 5)))
    XCTAssertFalse(holds.received("w", status(at: 4)))

    scheduler.advance(10_000)
    XCTAssertNil(holdOf("A"))
  }

  func testAnEndedSessionNeverHoldsAgain() {
    holds.received("w", status(at: 5))
    holds.received("w", status(at: 1, state: .ended))
    XCTAssertNil(holdOf("A"))

    XCTAssertFalse(holds.received("w", status(at: 6)))
    XCTAssertNil(holdOf("A"))
    XCTAssertEqual(changes, ["A held", "A free"])
  }

  func testTheEndOfAnOldSessionKeepsTheNewOne() {
    holds.received("w", status("s1"))
    holds.received("w", status("s2"))
    holds.received("w", status("s1", at: 9, state: .ended))
    XCTAssertFalse(holds.received("w", status("s1", at: 10)))

    XCTAssertEqual(holdOf("A")?.status.sessionId, "s2")
  }

  func testAWatchThatMovesToAnotherBoardFreesTheFirst() {
    holds.received("w", status("s1", "A"))
    holds.received("w", status("s2", "B"))

    XCTAssertEqual(changes, ["A held", "A free", "B held"])
  }

  func testTwoWatchesHoldABoardUntilTheLastOneLetsGo() {
    holds.received("w1", status("s1"))
    scheduler.advance(30_000)
    holds.received("w2", status("s2"))
    XCTAssertEqual(holdOf("A")?.sourceId, "w2")

    holds.received("w2", status("s2", at: 2, state: .ended))
    XCTAssertEqual(holdOf("A")?.sourceId, "w1")
    scheduler.advance(60_000)
    XCTAssertNil(holdOf("A"))
  }

  func testAReplayedStatusNeverMakesAHoldAndAsksForALiveOneUnlessItEnded() {
    XCTAssertTrue(holds.replayed("w", status()))
    XCTAssertNil(holdOf("A"))

    holds.received("w", status(at: 2))
    XCTAssertFalse(holds.replayed("w", status(at: 3)))
    XCTAssertFalse(holds.replayed("w", status(state: .ended)))
    XCTAssertNil(holdOf("A"))
    XCTAssertFalse(holds.replayed("w", status(at: 3)))
  }

  func testARestoredHoldKeepsItsFirstReceiptTime() {
    scheduler.advance(200_000)
    holds.restore([
      WatchHold(sourceId: "w1", status: status("s1", "A"), receivedAtMs: 150_000),
      WatchHold(sourceId: "w2", status: status("s2", "B"), receivedAtMs: 100_000),
      WatchHold(sourceId: "w3", status: status("s3", "C"), receivedAtMs: 300_000),
    ])

    XCTAssertEqual(holds.current.map(\.status.boardId), ["A"])
    scheduler.advance(40_000)
    XCTAssertNil(holdOf("A"))
  }
}
