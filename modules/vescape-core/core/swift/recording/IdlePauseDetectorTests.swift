import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/recording/IdlePauseDetectorTest.kt
@MainActor
final class IdlePauseDetectorTests: XCTestCase {
  func testDisengagementPausesImmediatelyWithoutRepeatedTransitions() {
    let d = IdlePauseDetector()
    XCTAssertNil(d.onSample(state: 1))
    XCTAssertEqual(.paused, d.onSample(state: 9))
    XCTAssertTrue(d.isPaused)
    XCTAssertNil(d.onSample(state: 9))
    XCTAssertNil(d.onSample(state: 6))
    XCTAssertEqual(.resumed, d.onSample(state: 1))
    XCTAssertFalse(d.isPaused)
    XCTAssertNil(d.onSample(state: 1))
    XCTAssertNil(d.onSample(state: 2))
    XCTAssertNil(d.onSample(state: 3))
    XCTAssertEqual(.paused, d.onSample(state: 9))
  }

  func testAllPackedStatesUseOnlyEngagementNibble() {
    for sat in 0...15 {
      for state in 0...15 {
        let d = IdlePauseDetector()
        _ = d.onSample(state: 9)
        let transition = d.onSample(state: (sat << 4) | state)
        if (1...3).contains(state) {
          XCTAssertEqual(.resumed, transition)
          XCTAssertFalse(d.isPaused)
        } else {
          XCTAssertNil(transition)
          XCTAssertTrue(d.isPaused)
        }
      }
    }
  }

  func testResetClearsOldSessionAndNextDisengagedSamplePausesImmediately() {
    let d = IdlePauseDetector()
    XCTAssertEqual(.paused, d.onSample(state: 0))
    d.reset()
    XCTAssertFalse(d.isPaused)
    XCTAssertNil(d.onSample(state: 1))
    XCTAssertEqual(.paused, d.onSample(state: 15))
  }

  func testEffectivePollIntervalSlowsOnlyWhenPausedWithoutVisibleImuFocus() {
    XCTAssertEqual(
      effectivePollIntervalMs(configuredPollIntervalMs: 200, idlePaused: false, appVisible: false, imuSeriesFocused: false),
      200
    )
    XCTAssertEqual(
      effectivePollIntervalMs(configuredPollIntervalMs: 200, idlePaused: true, appVisible: false, imuSeriesFocused: false),
      IDLE_PAUSE_POLL_INTERVAL_MS
    )
    XCTAssertEqual(
      effectivePollIntervalMs(configuredPollIntervalMs: 200, idlePaused: true, appVisible: false, imuSeriesFocused: true),
      IDLE_PAUSE_POLL_INTERVAL_MS
    )
    XCTAssertEqual(
      effectivePollIntervalMs(configuredPollIntervalMs: 200, idlePaused: true, appVisible: true, imuSeriesFocused: true),
      200
    )
    XCTAssertEqual(
      effectivePollIntervalMs(configuredPollIntervalMs: 2_500, idlePaused: true, appVisible: false, imuSeriesFocused: false),
      2_500
    )
  }
}
