import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/warnings/BoardWarningKindTest.kt
final class BoardWarningPayloadTests: XCTestCase {

  func testRound4RoundsTiesAwayFromZero() {
    XCTAssertEqual(BoardWarningPayload.round4(0.12345), 0.1235)
    XCTAssertEqual(BoardWarningPayload.round4(-0.12345), -0.1235)
  }

  func testRound4StripsFloatNoise() {
    XCTAssertEqual(BoardWarningPayload.round4(3.92 - 3.80), 0.12)
    XCTAssertEqual(BoardWarningPayload.round4(3.80 - 3.92), -0.12)
  }

  func testPayloadSortsKeysAndWritesIntegralNumbersWithoutFraction() throws {
    XCTAssertEqual(
      try BoardWarningPayload.json([
        "worstGroup": 3,
        "value": 0.12,
        "param": "fault_adc1/\"x\"",
        "charging": false,
        "bound": 45.0,
      ]),
      #"{"bound":45,"charging":false,"param":"fault_adc1\/\"x\"","value":0.12,"worstGroup":3}"#
    )
  }

  func testPayloadRejectsNonFiniteNumbers() {
    XCTAssertThrowsError(try BoardWarningPayload.json(["value": Double.nan]))
  }
}
