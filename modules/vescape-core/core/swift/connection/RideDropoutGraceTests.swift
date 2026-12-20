import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/connection/RideDropoutGraceTest.kt
@MainActor
final class RideDropoutGraceTests: XCTestCase {
  func testKeepsRidingDuringGraceWindowAndFiresExpiryCallbackAfterGrace() {
    let scheduler = TestScheduler()
    var now: Int64 = 10_000
    var expired = 0
    var demandChanges = 0
    let grace = RideDropoutGrace(
      scheduler: scheduler,
      nowMs: { now },
      onGraceExpired: { expired += 1 },
      onDemandChanged: { demandChanges += 1 }
    )

    XCTAssertTrue(grace.isRidingThroughDropout(atMs: now))
    grace.setLinkLost(true)
    XCTAssertEqual(grace.linkLostAtMs, 10_000)
    XCTAssertEqual(demandChanges, 1)
    XCTAssertTrue(grace.isRidingThroughDropout(atMs: now + RIDE_DROPOUT_GRACE_MS - 1))
    XCTAssertFalse(grace.isRidingThroughDropout(atMs: now + RIDE_DROPOUT_GRACE_MS))

    now += RIDE_DROPOUT_GRACE_MS - 1
    scheduler.advance(RIDE_DROPOUT_GRACE_MS - 1)
    XCTAssertEqual(expired, 0)

    now += 1
    scheduler.advance(1)
    XCTAssertEqual(expired, 1)
    XCTAssertEqual(demandChanges, 2)
  }

  func testRestoringLinkOrClearingCancelsPendingGraceTimer() {
    let scheduler = TestScheduler()
    var expired = 0
    var demandChanges = 0
    let grace = RideDropoutGrace(
      scheduler: scheduler,
      nowMs: { 5_000 },
      onGraceExpired: { expired += 1 },
      onDemandChanged: { demandChanges += 1 }
    )

    grace.setLinkLost(true)
    grace.setLinkLost(true)
    XCTAssertEqual(demandChanges, 1)
    grace.setLinkLost(false)
    XCTAssertNil(grace.linkLostAtMs)
    XCTAssertEqual(demandChanges, 2)
    scheduler.advance(RIDE_DROPOUT_GRACE_MS * 2)
    XCTAssertEqual(expired, 0)

    grace.setLinkLost(true)
    grace.clear()
    XCTAssertNil(grace.linkLostAtMs)
    scheduler.advance(RIDE_DROPOUT_GRACE_MS * 2)
    XCTAssertEqual(expired, 0)
  }
}
