import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/alerts/SpeedScaledAlertGainTest.kt
final class SpeedScaledAlertGainTests: XCTestCase {
  func testDisabledReturnsFullGainAndMissingSpeedUsesMinGain() {
    XCTAssertEqual(speedScaledAlertGain(enabled: false, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: 0), 1, accuracy: 0.0001)
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: nil), 0.4, accuracy: 0.0001)
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: .nan), 0.4, accuracy: 0.0001)
  }

  func testLinearlyInterpolatesAndClampsAcrossSpeedRange() {
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: 5), 0.4, accuracy: 0.0001)
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: 10), 0.4, accuracy: 0.0001)
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: 22.5), 0.7, accuracy: 0.0001)
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: -22.5), 0.7, accuracy: 0.0001)
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: 35), 1, accuracy: 0.0001)
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 10, maxSpeedKmh: 35, speedKmh: 50), 1, accuracy: 0.0001)
    XCTAssertEqual(speedScaledAlertGain(enabled: true, minPercent: 40, minSpeedKmh: 20, maxSpeedKmh: 20, speedKmh: 25), 1, accuracy: 0.0001)
  }
}
