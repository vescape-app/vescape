import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/recording/ScaledTelemetryTest.kt
final class ScaledTelemetryTests: XCTestCase {
  private func capture(
    pitch: Double = -1.234, odometer: Double? = 30_000_000.129, tempMosfet: Double? = 41.26, tempMotor: Double? = 55.54,
    location: TelemetryLocationCapture? = nil
  ) -> TelemetryCapture {
    TelemetryCapture(
      capturedAtMs: 60_000, elapsedRealtimeMs: 500, boardId: "board", canId: 7,
      telemetry: RefloatTelemetry(
        hasFault: false, faultCode: 0, pitch: pitch, roll: 2.346, balancePitch: -3.456, balanceCurrent: 4.5674,
        speed: -25.678, batteryVoltage: 81.2345, motorCurrent: -12.3456, batteryCurrent: 6.7894, erpm: -4321,
        dutyCycle: 0.4567, state: 11, switchState: 2, adc1: 1.2346, adc2: 2.3454, odometer: odometer,
        totalOdometer: nil, tempMosfet: tempMosfet, tempMotor: tempMotor, avgLatency: nil, pullRateHz: nil,
        lastPacketAt: 60_000
      ),
      location: location
    )
  }

  private func fix(optional: Double? = 12.346) -> TelemetryLocationCapture {
    TelemetryLocationCapture(
      latitude: 52.12345674, longitude: -21.98765436, speedMps: optional, bearingDeg: optional, accuracyM: optional,
      altitudeM: optional, timestamp: 59_000, precise: true
    )
  }

  func testSampleHoldsEveryColumnInStoredOrder() throws {
    let sample = ScaledTelemetry(capture()).toSample()
    XCTAssertEqual(
      sample,
      TelemetrySample(
        capturedAtMs: 60_000, elapsedRealtimeMs: 500, canId: 7, flags: Int32(TELEMETRY_FLAG_KEYFRAME),
        values: [-2568, 81235, -12346, 6789, 457, -123, 235, -346, 4567, -4321, 11, 2, 1235, 2345,
                 3_000_000_013, 413, 555]))
    XCTAssertEqual(try TelemetryChunkCodec.decode(TelemetryChunkCodec.encode([sample])), [sample])
  }

  func testColumnNamesFollowTheColumnOrder() {
    let sample = ScaledTelemetry(capture()).toSample()
    let byName = Dictionary(uniqueKeysWithValues: zip(TELEMETRY_VALUE_COLUMN_NAMES, sample.values))
    XCTAssertEqual(TELEMETRY_VALUE_COLUMN_NAMES.count, TELEMETRY_CHUNK_VALUE_COLUMNS)
    XCTAssertEqual(byName, [
      "speed_centi_kmh": -2568, "battery_voltage_mv": 81235, "motor_current_ma": -12346, "battery_current_ma": 6789,
      "duty_permille": 457, "pitch_centi_deg": -123, "roll_centi_deg": 235, "balance_pitch_centi_deg": -346,
      "balance_current_ma": 4567, "erpm": -4321, "state": 11, "switch_state": 2, "adc1_milli": 1235,
      "adc2_milli": 2345, "odometer_cm": 3_000_000_013, "temp_mosfet_deci_c": 413, "temp_motor_deci_c": 555,
    ])
  }

  func testMissingReadingsStayNull() throws {
    let sample = ScaledTelemetry(capture(odometer: nil, tempMosfet: nil, tempMotor: nil)).toSample()
    XCTAssertEqual(Array(sample.values.suffix(3)), [nil, nil, nil])
    XCTAssertEqual(try TelemetryChunkCodec.decode(TelemetryChunkCodec.encode([sample])), [sample])
  }

  func testExactHalvesRoundAwayFromZero() {
    XCTAssertEqual(ScaledTelemetry(capture(pitch: 0.125)).pitchCentiDeg, 13)
    XCTAssertEqual(ScaledTelemetry(capture(pitch: -0.125)).pitchCentiDeg, -13)
  }

  func testTrackFixScalesEveryFieldAndSurvivesTheChunk() throws {
    let scaled = fix().toRideTrackFix()
    XCTAssertEqual(
      scaled,
      RideTrackFix(
        fixAtMs: 59_000, latitudeE7: 521_234_567, longitudeE7: -219_876_544, accuracyCm: 1235, gpsSpeedCentiMps: 1235,
        bearingCentiDeg: 1235, altitudeCm: 1235))
    XCTAssertEqual(try RideTrackChunkCodec.decode(RideTrackChunkCodec.encode([scaled])), [scaled])
    XCTAssertEqual(ScaledTelemetry(capture(location: fix())).location, scaled)
  }

  func testTrackFixKeepsMissingFieldsNull() throws {
    let scaled = fix(optional: nil).toRideTrackFix()
    XCTAssertNil(scaled.accuracyCm)
    XCTAssertNil(scaled.gpsSpeedCentiMps)
    XCTAssertNil(scaled.bearingCentiDeg)
    XCTAssertNil(scaled.altitudeCm)
    XCTAssertEqual(try RideTrackChunkCodec.decode(RideTrackChunkCodec.encode([scaled])), [scaled])
  }
}
