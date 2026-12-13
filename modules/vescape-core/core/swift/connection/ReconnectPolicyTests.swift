import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/connection/ReconnectPolicyTest.kt
final class ReconnectPolicyTests: XCTestCase {
  func testFailureBackoffGrowsLinearlyThenCaps() {
    XCTAssertEqual(ReconnectPolicy.failureRetryDelayMs(attempt: 1, appForeground: false), 500)
    XCTAssertEqual(ReconnectPolicy.failureRetryDelayMs(attempt: 2, appForeground: false), 1_000)
    XCTAssertEqual(ReconnectPolicy.failureRetryDelayMs(attempt: 10, appForeground: false), 5_000)
    XCTAssertEqual(
      ReconnectPolicy.failureRetryDelayMs(attempt: ReconnectPolicy.slowAfterAttempts, appForeground: false),
      5_000
    )
  }

  func testFailureBackoffDropsToSlowTierOnlyInBackground() {
    let late = ReconnectPolicy.slowAfterAttempts + 1
    XCTAssertEqual(ReconnectPolicy.failureRetryDelayMs(attempt: late, appForeground: false), ReconnectPolicy.slowIdleMs)
    XCTAssertEqual(ReconnectPolicy.failureRetryDelayMs(attempt: 1_000, appForeground: false), ReconnectPolicy.slowIdleMs)
    XCTAssertEqual(ReconnectPolicy.failureRetryDelayMs(attempt: 60, appForeground: true), 5_000)
  }

  func testRescanIdleStaysShortInForegroundAndSlowsLateInBackground() {
    XCTAssertEqual(ReconnectPolicy.rescanIdleMs(attempt: 100, appForeground: true), ReconnectPolicy.foregroundIdleMs)
    XCTAssertEqual(ReconnectPolicy.rescanIdleMs(attempt: 1, appForeground: false), ReconnectPolicy.backgroundIdleMs)
    XCTAssertEqual(
      ReconnectPolicy.rescanIdleMs(attempt: ReconnectPolicy.slowAfterAttempts + 1, appForeground: false),
      ReconnectPolicy.slowIdleMs
    )
  }

  func testBoardReadyTimeoutFollowsAttemptAndCaps() {
    XCTAssertEqual(ReconnectPolicy.boardReadyTimeoutMs(attempt: 0), 4_000)
    XCTAssertEqual(ReconnectPolicy.boardReadyTimeoutMs(attempt: 1), 6_000)
    XCTAssertEqual(ReconnectPolicy.boardReadyTimeoutMs(attempt: 5), 14_000)
    XCTAssertEqual(ReconnectPolicy.boardReadyTimeoutMs(attempt: 6), 15_000)
    XCTAssertEqual(ReconnectPolicy.boardReadyTimeoutMs(attempt: 100), 15_000)
  }
}
