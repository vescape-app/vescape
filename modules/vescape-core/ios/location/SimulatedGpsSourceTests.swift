import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/location/SimulatedGpsSourceTest.kt
final class SimulatedGpsSourceTests: XCTestCase {
  func testReplayAlwaysOwnsGpsEvenWhenWorldIsActive() {
    XCTAssertEqual(
      resolveSimulatedGpsSource(
        replayActive: true,
        virtualBoardActive: false,
        realBoardActive: false,
        worldGpsActive: true
      ),
      .replay
    )
  }

  func testRealBoardSessionAlwaysUsesOsGpsEvenWhenHubWorldIsActive() {
    XCTAssertEqual(
      resolveSimulatedGpsSource(
        replayActive: false,
        virtualBoardActive: false,
        realBoardActive: true,
        worldGpsActive: true
      ),
      .os
    )
  }

  func testVirtualBoardHoldsWorldWhilePendingAndReleasesOnExplicitFalse() {
    XCTAssertEqual(
      resolveSimulatedGpsSource(
        replayActive: false,
        virtualBoardActive: true,
        realBoardActive: false,
        worldGpsActive: nil
      ),
      .world
    )
    XCTAssertEqual(
      resolveSimulatedGpsSource(
        replayActive: false,
        virtualBoardActive: true,
        realBoardActive: false,
        worldGpsActive: false
      ),
      .os
    )
  }

  func testIdleAppKeepsWorldGpsWhenHubWorldIsActiveAndUsesOsOtherwise() {
    XCTAssertEqual(
      resolveSimulatedGpsSource(
        replayActive: false,
        virtualBoardActive: false,
        realBoardActive: false,
        worldGpsActive: true
      ),
      .world
    )
    XCTAssertEqual(
      resolveSimulatedGpsSource(
        replayActive: false,
        virtualBoardActive: false,
        realBoardActive: false,
        worldGpsActive: nil
      ),
      .os
    )
    XCTAssertEqual(
      resolveSimulatedGpsSource(
        replayActive: false,
        virtualBoardActive: false,
        realBoardActive: false,
        worldGpsActive: false
      ),
      .os
    )
  }

  func testVirtualHeadingIsSuppressedDuringRealBoardAndReplaySessions() {
    XCTAssertNil(resolveVirtualHeading(rawHeadingDeg: 90, replayActive: false, realBoardActive: true))
    XCTAssertNil(resolveVirtualHeading(rawHeadingDeg: 90, replayActive: true, realBoardActive: false))
    XCTAssertEqual(resolveVirtualHeading(rawHeadingDeg: 90, replayActive: false, realBoardActive: false), 90)
  }
}
