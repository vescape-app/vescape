import XCTest

@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/standalone/WatchTakeoverTest.kt
@MainActor
final class WatchTakeoverTests: XCTestCase {
  private final class Host: WatchTakeoverHost {
    var log: [String] = []
    var linkedBoardId: String?
    var canScan = true
    var adopted: YieldedReply?
    var finishAdoption: (@MainActor () -> Void)?

    func isLinked(_ boardId: String) -> Bool { linkedBoardId == boardId }
    func requestStatus(_ sourceId: String) { log.append("status? \(sourceId)") }
    func sendYield(_ sourceId: String, _ request: YieldRequest) {
      log.append("yield \(sourceId) \(request.requestId) \(request.sessionId) \(request.boardId)")
    }
    func sendComplete(_ sourceId: String, _ message: TakeoverComplete) {
      log.append("complete \(sourceId) \(message.requestId) \(message.sessionId) \(message.reason ?? "ok")")
    }
    func adopt(_ boardId: String, _ reply: YieldedReply, onAdopted: @escaping @MainActor () -> Void) {
      log.append("adopt \(boardId)")
      adopted = reply
      finishAdoption = onAdopted
    }
    func startScan(_ boardId: String) -> Bool {
      log.append("scan \(boardId)")
      return canScan
    }
    func connect(_ boardId: String, _ recordingIntent: StandaloneRecordingIntent) {
      log.append("connect \(boardId) \(recordingIntent.rawValue)")
    }
    func unanswered(_ boardId: String) { log.append("unanswered \(boardId)") }
    func holdChanged(_ boardId: String, held: Bool) { log.append(held ? "held \(boardId)" : "free \(boardId)") }
    func holdsStored(_ holds: [WatchHold]) {}
    func sessionChanged(_ session: WatchSession?) {}
  }

  private var scheduler: TestScheduler!
  private var host: Host!
  private var takeover: WatchTakeover!

  override func setUp() {
    let scheduler = TestScheduler()
    self.scheduler = scheduler
    host = Host()
    var requests = 0
    takeover = WatchTakeover(
      scheduler: scheduler,
      nowMs: { scheduler.currentTimeMs },
      newRequestId: {
        requests += 1
        return "r\(requests)"
      },
      host: host
    )
  }

  private func status(
    _ session: String = "s1", _ board: String = "A", at: Int64 = 1, state: WatchSessionState = .connected
  ) -> WatchSessionStatus {
    WatchSessionStatus(
      sessionId: session, boardId: board, state: state, recording: true, sinceMs: 0, updatedAtMs: at
    )
  }

  private func reply(_ id: String = "r1", clockOffsetMs: Int64? = nil) -> YieldedReply {
    YieldedReply(
      requestId: id,
      recordingIntent: .continue,
      openFault: VescFaultOccurrence(
        id: "f", boardId: "A", code: 9, occurredAtMs: 400, lastObservedAtMs: 900, clearedAtMs: nil, dismissed: false
      ),
      watchClockMs: 1_000,
      clockOffsetMs: clockOffsetMs
    )
  }

  private func taken() -> [String] {
    defer { host.log = [] }
    return host.log
  }

  private func requested() {
    takeover.received("w", status())
    XCTAssertEqual(takeover.takeOver("A"), .started)
    host.log = []
  }

  func testATakeoverAdoptsTheWatchRideBeforeItScansAndConnects() {
    takeover.received("w", status())
    takeover.takeOver("A")
    XCTAssertEqual(taken(), ["held A", "yield w r1 s1 A"])
    XCTAssertEqual(takeover.session, WatchSession(boardId: "A", state: .connected, recording: true, takingOver: true))

    takeover.replied("w", reply(), phoneNowMs: 6_000)
    XCTAssertEqual(taken(), ["held A", "adopt A"])
    XCTAssertEqual(host.adopted?.openFault?.occurredAtMs, 5_400)
    takeover.boardNearby("A")
    XCTAssertEqual(taken(), [])

    host.finishAdoption?()
    XCTAssertEqual(takeover.scanningBoardId, "A")
    takeover.boardNearby("B")
    takeover.boardNearby("A")
    XCTAssertEqual(taken(), ["scan A", "connect A continue", "free A"])
    XCTAssertNil(takeover.session)

    takeover.phoneConnected("A")
    XCTAssertEqual(taken(), ["complete w r1 s1 ok"])
    XCTAssertEqual(scheduler.pendingCount, 0)
  }

  func testAKnownClockOffsetIsUsedInsteadOfTheEstimate() {
    requested()
    takeover.replied("w", reply(clockOffsetMs: 100), phoneNowMs: 6_000)
    XCTAssertEqual(host.adopted?.openFault?.occurredAtMs, 500)
  }

  func testTheBoardStaysHeldWhenTheEndOfTheWatchRideArrivesBeforeTheReply() {
    requested()
    takeover.received("w", status(at: 2, state: .ended))

    XCTAssertTrue(takeover.isHeld("A"))
    XCTAssertEqual(taken(), ["held A"])
  }

  func testARepeatedTapAndARepeatedReplyChangeNothing() {
    requested()
    XCTAssertEqual(takeover.takeOver("A"), .running)
    takeover.replied("w", reply(), phoneNowMs: 0)
    takeover.replied("w", reply(), phoneNowMs: 0)
    XCTAssertEqual(taken(), ["held A", "adopt A"])

    host.finishAdoption?()
    takeover.boardNearby("A")
    host.log = []
    XCTAssertEqual(takeover.takeOver("A"), .running)
    XCTAssertEqual(taken(), [])
  }

  func testAReplyFromAnotherWatchOrForAnotherRequestIsIgnored() {
    requested()
    takeover.replied("other", reply(), phoneNowMs: 0)
    takeover.replied("w", reply("r9"), phoneNowMs: 0)

    XCTAssertEqual(taken(), [])
  }

  func testTheRequestIsRepeatedWithOneIdAndThenReportedUnanswered() {
    requested()
    scheduler.advance(YIELD_TIMEOUT_MS - 1)
    XCTAssertEqual(taken(), ["yield w r1 s1 A", "yield w r1 s1 A"])
    scheduler.advance(1)

    XCTAssertEqual(taken(), ["held A", "unanswered A"])
    XCTAssertEqual(takeover.session?.takingOver, false)
    takeover.replied("w", reply(), phoneNowMs: 0)
    takeover.replied("w", reply(), phoneNowMs: 0)
    XCTAssertEqual(taken(), ["complete w r1 s1 timed_out"])
  }

  func testAnUnreachableWatchIsReportedAtOnceButALostRepeatIsNot() {
    requested()
    takeover.yieldNotSent(requestId: "r1")
    XCTAssertEqual(taken(), ["held A", "unanswered A"])

    takeover.takeOver("A")
    scheduler.advance(YIELD_RESEND_MS)
    host.log = []
    takeover.yieldNotSent(requestId: "r2")
    takeover.yieldNotSent(requestId: "r1")
    XCTAssertEqual(taken(), [])
  }

  func testAWatchRideThatEndedWithoutAReplyIsTakenOverWithThePhoneSettings() {
    requested()
    takeover.received("w", status(at: 2, state: .ended))
    host.log = []
    scheduler.advance(YIELD_TIMEOUT_MS)
    scheduler.advance(TAKEOVER_SCAN_MS)

    XCTAssertEqual(Array(taken().dropFirst(2)), ["scan A", "connect A default", "free A"])
  }

  func testTheBoardIsConnectedAfterTheScanTimeAndAtOnceWithoutAScan() {
    requested()
    takeover.replied("w", reply(), phoneNowMs: 0)
    host.finishAdoption?()
    scheduler.advance(TAKEOVER_SCAN_MS - 1)
    XCTAssertEqual(taken(), ["held A", "adopt A", "scan A"])
    scheduler.advance(1)
    XCTAssertEqual(taken(), ["connect A continue", "free A"])

    host.canScan = false
    takeover.received("w", status("s2"))
    XCTAssertEqual(takeover.takeOver("A"), .started)
    host.log = []
    takeover.replied("w", reply("r2"), phoneNowMs: 0)
    host.finishAdoption?()
    XCTAssertEqual(taken(), ["held A", "adopt A", "scan A", "connect A continue", "free A"])
  }

  func testACancelledTakeoverTellsTheWatchAndIgnoresWhatFollows() {
    requested()
    takeover.replied("w", reply(), phoneNowMs: 0)
    host.log = []

    XCTAssertEqual(takeover.cancel(), "A")
    XCTAssertEqual(taken(), ["free A", "complete w r1 s1 cancelled"])
    host.finishAdoption?()
    XCTAssertNil(takeover.cancel())
    XCTAssertEqual(taken(), [])
  }

  func testAPhoneSessionThatEndsBeforeItConnectsTellsTheWatch() {
    requested()
    takeover.replied("w", reply(), phoneNowMs: 0)
    host.finishAdoption?()
    takeover.boardNearby("A")
    host.log = []

    takeover.phoneSessionEnded("A")
    takeover.phoneSessionEnded("A")
    XCTAssertEqual(taken(), ["complete w r1 s1 not_connected"])
  }

  func testOnlyAHeldBoardCanBeTakenOverAndOneAtATime() {
    XCTAssertEqual(takeover.takeOver("A"), .notHeld)
    takeover.received("w1", status("s1", "A"))
    takeover.received("w2", status("s2", "B"))
    takeover.takeOver("A")

    XCTAssertEqual(takeover.takeOver("B"), .busy)
  }

  func testAPhoneThatConnectsFirstTellsTheWatchAndKeepsNoHold() {
    takeover.received("w", status(state: .connecting))
    host.linkedBoardId = "A"
    host.log = []
    takeover.phoneConnected("A")
    XCTAssertEqual(taken(), ["free A", "complete w r1 s1 ok"])

    takeover.received("w", status(at: 2, state: .reconnecting))
    takeover.received("w", status(at: 3, state: .connected))
    XCTAssertEqual(taken(), ["complete w r2 s1 ok"])
    XCTAssertFalse(takeover.isHeld("A"))
  }

  func testAStoredStatusOnlyAsksTheWatchForALiveOne() {
    takeover.replayed("w", status())
    XCTAssertEqual(taken(), ["status? w"])
    XCTAssertFalse(takeover.isHeld("A"))
  }

  func testTheHoldExpiryIsAnnouncedOnceAndAHoldIsAnnouncedOnEveryStatus() {
    takeover.received("w", status(at: 1))
    takeover.received("w", status(at: 2))
    scheduler.advance(WATCH_HOLD_TTL_MS)

    XCTAssertEqual(taken(), ["held A", "held A", "free A"])
  }

  func testTheShownWatchSessionPrefersTheSelectedBoard() {
    takeover.received("w1", status("s1", "A"))
    scheduler.advance(1)
    takeover.received("w2", status("s2", "B"))
    XCTAssertEqual(takeover.session?.boardId, "B")
    takeover.selectedBoardId = "A"
    XCTAssertEqual(takeover.session?.boardId, "A")
  }
}
