import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/connection/BoardLinkCuesTest.kt
@MainActor
final class BoardLinkCuesTests: XCTestCase {
  private var cues = BoardLinkCues()
  private let delay = BoardLinkCues.parkedOffDelayMs
  private let recent = BoardLinkCues.recentlyEngagedMs
  private var laterMs: Int64 { recent + 1_000 }

  private func connectedParked() {
    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.sample(engaged: false, nowMs: 0))
  }

  private func parkedOff(lostAtMs: Int64) {
    XCTAssertNil(cues.lost(nowMs: lostAtMs))
    XCTAssertEqual(cues.parkedOffDue(nowMs: lostAtMs + delay), .off)
  }

  func testFirstConnectAnnouncesARepeatReadyStaysQuiet() {
    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.ready())
  }

  func testLossBeforeAnyConnectStaysQuiet() {
    XCTAssertNil(cues.lost(nowMs: laterMs))
    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertNil(cues.failed())
  }

  func testParkedFlappingStaysSilentAndEngagingConfirmsTheLinkOnce() {
    connectedParked()
    for flap in Int64(0)..<5 {
      XCTAssertNil(cues.lost(nowMs: laterMs + flap * 5_000))
      XCTAssertNil(cues.ready())
      XCTAssertNil(cues.sample(engaged: false, nowMs: laterMs + flap * 5_000 + 1))
    }

    XCTAssertEqual(cues.sample(engaged: true, nowMs: 100_000), .ready)
    XCTAssertNil(cues.sample(engaged: true, nowMs: 100_100))
  }

  func testEngagingWithoutALossSinceTheLastConnectStaysQuiet() {
    connectedParked()
    XCTAssertNil(cues.sample(engaged: true, nowMs: laterMs))
  }

  func testLossWhileEngagedAnnouncesAtOnceEvenAfterASilentLoss() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: laterMs))
    XCTAssertNil(cues.ready())
    XCTAssertEqual(cues.sample(engaged: true, nowMs: laterMs + 1_000), .ready)

    XCTAssertEqual(cues.lost(nowMs: laterMs + 2_000), .off)
    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.sample(engaged: true, nowMs: laterMs + 3_000))
  }

  func testLossShortlyAfterSteppingOffStillCountsAsRiding() {
    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.sample(engaged: true, nowMs: 10_000))
    XCTAssertNil(cues.sample(engaged: false, nowMs: 11_000))

    XCTAssertEqual(cues.lost(nowMs: 10_000 + recent - 1), .off)
    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.sample(engaged: false, nowMs: 50_000))
    XCTAssertNil(cues.lost(nowMs: 10_000 + recent + 20_000))
    XCTAssertEqual(cues.parkedOffDueAtMs, 10_000 + recent + 20_000 + delay)
  }

  func testParkedLinkDownPastTheDelayAnnouncesOnceThenStaysQuietUntilEngaged() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: laterMs))
    XCTAssertEqual(cues.parkedOffDueAtMs, laterMs + delay)
    XCTAssertNil(cues.parkedOffDue(nowMs: laterMs + delay - 1))
    XCTAssertEqual(cues.parkedOffDue(nowMs: laterMs + delay), .off)
    XCTAssertNil(cues.parkedOffDue(nowMs: laterMs + delay))

    XCTAssertNil(cues.ready())
    XCTAssertNil(cues.lost(nowMs: 200_000))
    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertNil(cues.ready())
    XCTAssertNil(cues.lost(nowMs: 300_000))
    XCTAssertNil(cues.failed())

    XCTAssertNil(cues.ready())
    XCTAssertEqual(cues.sample(engaged: true, nowMs: 400_000), .ready)
    XCTAssertNil(cues.sample(engaged: false, nowMs: 401_000))
    XCTAssertEqual(cues.lost(nowMs: 402_000), .off)
  }

  func testEngagingReArmsTheParkedAnnouncement() {
    connectedParked()
    parkedOff(lostAtMs: laterMs)
    XCTAssertNil(cues.ready())
    XCTAssertEqual(cues.sample(engaged: true, nowMs: 100_000), .ready)

    XCTAssertNil(cues.lost(nowMs: 100_000 + recent))
    XCTAssertEqual(cues.parkedOffDueAtMs, 100_000 + recent + delay)
  }

  func testReconnectBeforeTheDelayCancelsTheParkedAnnouncement() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: laterMs))
    XCTAssertNil(cues.ready())
    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertNil(cues.parkedOffDue(nowMs: laterMs + delay))
  }

  func testStaleTimerFromAnEarlierLossDoesNotFireEarlyForALaterOne() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: laterMs))
    XCTAssertNil(cues.ready())
    XCTAssertNil(cues.lost(nowMs: laterMs + 20_000))
    XCTAssertNil(cues.parkedOffDue(nowMs: laterMs + delay))
    XCTAssertEqual(cues.parkedOffDue(nowMs: laterMs + 20_000 + delay), .off)
  }

  func testAFailedSessionAnnouncesAnUnannouncedLossOnce() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: laterMs))
    XCTAssertEqual(cues.failed(), .off)
    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertNil(cues.failed())
  }

  func testControllerSchedulesParkedOffTimerAndCancelsOnReset() {
    let scheduler = TestScheduler()
    var now: Int64 = 0
    var emitted: [BoardLinkCue] = []
    let controller = BoardLinkCueController(
      scheduler: scheduler,
      elapsedMs: { now },
      onCue: { emitted.append($0) }
    )

    controller.ready()
    XCTAssertEqual(emitted, [.on])
    now = laterMs
    controller.lost()
    XCTAssertEqual(emitted, [.on])
    now += delay
    scheduler.advance(delay)
    XCTAssertEqual(emitted, [.on, .off])

    controller.reset()
    controller.ready()
    now += 1_000
    controller.lost()
    controller.reset()
    now += delay
    scheduler.advance(delay)
    XCTAssertEqual(emitted, [.on, .off, .on])
  }
}
