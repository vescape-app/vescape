import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/connection/BoardLinkCuesTest.kt
final class BoardLinkCuesTests: XCTestCase {
  private var cues = BoardLinkCues()
  private let delay = BoardLinkCues.parkedOffDelayMs

  private func connectedParked() {
    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.sample(engaged: false))
  }

  func testFirstConnectAnnouncesARepeatReadyStaysQuiet() {
    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.ready())
  }

  func testLossBeforeAnyConnectStaysQuiet() {
    XCTAssertNil(cues.lost(nowMs: 0))
    XCTAssertNil(cues.parkedOffDueAtMs)
  }

  func testParkedFlappingStaysSilentAndEngagingConfirmsTheLinkOnce() {
    connectedParked()
    for flap in 0..<5 {
      XCTAssertNil(cues.lost(nowMs: Int64(flap) * 5_000))
      XCTAssertNil(cues.ready())
      XCTAssertNil(cues.sample(engaged: false))
    }

    XCTAssertEqual(cues.sample(engaged: true), .ready)
    XCTAssertNil(cues.sample(engaged: true))
  }

  func testEngagingWithoutALossSinceTheLastConnectStaysQuiet() {
    connectedParked()
    XCTAssertNil(cues.sample(engaged: true))
  }

  func testLossWhileEngagedAnnouncesAtOnceEvenAfterASilentLoss() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: 0))
    XCTAssertNil(cues.ready())
    XCTAssertNil(cues.sample(engaged: false))
    XCTAssertEqual(cues.sample(engaged: true), .ready)

    XCTAssertEqual(cues.lost(nowMs: 10_000), .off)
    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.sample(engaged: true))
  }

  func testEngagedLossRightAfterASilentLossAnnounces() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: 0))
    XCTAssertNil(cues.ready())
    XCTAssertEqual(cues.sample(engaged: true), .ready)
    XCTAssertEqual(cues.lost(nowMs: 1_000), .off)
  }

  func testParkedLinkDownPastTheDelayAnnouncesOncePerParkedStretch() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: 1_000))
    XCTAssertEqual(cues.parkedOffDueAtMs, 1_000 + delay)
    XCTAssertNil(cues.parkedOffDue(nowMs: 1_000 + delay - 1))
    XCTAssertEqual(cues.parkedOffDue(nowMs: 1_000 + delay), .off)
    XCTAssertNil(cues.parkedOffDue(nowMs: 1_000 + delay))

    XCTAssertEqual(cues.ready(), .on)
    XCTAssertNil(cues.sample(engaged: false))
    XCTAssertNil(cues.lost(nowMs: 100_000))
    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertNil(cues.ready())

    XCTAssertEqual(cues.sample(engaged: true), .ready)
    XCTAssertNil(cues.sample(engaged: false))
    XCTAssertNil(cues.lost(nowMs: 200_000))
    XCTAssertEqual(cues.parkedOffDueAtMs, 200_000 + delay)
  }

  func testReconnectBeforeTheDelayCancelsTheParkedAnnouncement() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: 0))
    XCTAssertNil(cues.ready())
    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertNil(cues.parkedOffDue(nowMs: delay))
  }

  func testStaleTimerFromAnEarlierLossDoesNotFireEarlyForALaterOne() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: 0))
    XCTAssertNil(cues.ready())
    XCTAssertNil(cues.lost(nowMs: 20_000))
    XCTAssertNil(cues.parkedOffDue(nowMs: delay))
    XCTAssertEqual(cues.parkedOffDue(nowMs: 20_000 + delay), .off)
  }

  func testResetStartsAFreshSession() {
    connectedParked()
    XCTAssertNil(cues.lost(nowMs: 0))
    cues.reset()

    XCTAssertNil(cues.parkedOffDueAtMs)
    XCTAssertNil(cues.sample(engaged: true))
    XCTAssertEqual(cues.ready(), .on)
  }
}
