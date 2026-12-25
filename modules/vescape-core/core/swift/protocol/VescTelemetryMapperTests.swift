import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/protocol/VescTelemetryMapperTest.kt
final class VescTelemetryMapperTests: XCTestCase {
  private let capturedAtMs: Int64 = 1_700_000_000_000

  private func fix(agedMs: Int64, precise: Bool = true) -> TelemetryLocationCapture {
    TelemetryLocationCapture(
      latitude: 52.23, longitude: 21.01, speedMps: 4.2, bearingDeg: 90, accuracyM: 5, altitudeM: 110,
      timestamp: capturedAtMs - agedMs, precise: precise
    )
  }

  private func recorded(_ location: TelemetryLocationCapture?) -> TelemetryCapture {
    RefloatTelemetry(
      hasFault: false, faultCode: 0, pitch: 1, roll: 2, balancePitch: 3, balanceCurrent: 4, speed: 5,
      batteryVoltage: 6, motorCurrent: 7, batteryCurrent: 8, erpm: 9, dutyCycle: 0.1, state: 11, switchState: 2,
      adc1: 1.3, adc2: 1.4, odometer: 15, totalOdometer: nil, tempMosfet: 16, tempMotor: 17, avgLatency: nil,
      pullRateHz: nil, lastPacketAt: capturedAtMs
    ).toCapture(boardId: "board", canId: 7, elapsedRealtimeMs: 1234, location: location)
  }

  func testCaptureTakesItsClockAndIdentityFromTheHost() {
    let capture = recorded(nil)
    XCTAssertEqual(capture.capturedAtMs, capturedAtMs)
    XCTAssertEqual(capture.elapsedRealtimeMs, 1234)
    XCTAssertEqual(capture.boardId, "board")
    XCTAssertEqual(capture.canId, 7)
    XCTAssertNil(capture.location)
  }

  func testOnlyAFreshPreciseFixIsRecorded() {
    XCTAssertEqual(recorded(fix(agedMs: 9_000)).location?.timestamp, capturedAtMs - 9_000)
    XCTAssertNotNil(recorded(fix(agedMs: -2_000)).location)
    XCTAssertNotNil(recorded(fix(agedMs: TELEMETRY_LOCATION_MAX_AGE_MS)).location)
    XCTAssertNil(recorded(fix(agedMs: TELEMETRY_LOCATION_MAX_AGE_MS + 1)).location)
    XCTAssertNil(recorded(fix(agedMs: 0, precise: false)).location)
  }
}
