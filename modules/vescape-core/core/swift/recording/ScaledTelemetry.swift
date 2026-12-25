/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/ScaledTelemetry.kt `telemetryColumnValues`
/// @platform-diff Android names the columns on its Room entity and passes them in; iOS reads rows by
/// column name. The order, and the changed-mask bit of each column, is the stored chunk format.
public let TELEMETRY_VALUE_COLUMN_NAMES = [
  "speed_centi_kmh", "battery_voltage_mv", "motor_current_ma", "battery_current_ma", "duty_permille",
  "pitch_centi_deg", "roll_centi_deg", "balance_pitch_centi_deg", "balance_current_ma", "erpm", "state",
  "switch_state", "adc1_milli", "adc2_milli", "odometer_cm", "temp_mosfet_deci_c", "temp_motor_deci_c",
]

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/ScaledTelemetry.kt `ScaledTelemetry`
/// @platform-diff Exact halves round away from zero here (`rounded()`) and toward positive infinity
/// on Android (`roundToInt`), so a negative tie differs by one stored unit. Stored rides keep both.
public struct ScaledTelemetry: Equatable, Sendable {
  public let capturedAtMs: Int64
  public let elapsedRealtimeMs: Int64
  public let boardId: String?
  public let canId: Int?
  public let speedCentiKmh: Int
  public let batteryVoltageMv: Int
  public let motorCurrentMa: Int
  public let batteryCurrentMa: Int
  public let dutyPermille: Int
  public let pitchCentiDeg: Int
  public let rollCentiDeg: Int
  public let balancePitchCentiDeg: Int
  public let balanceCurrentMa: Int
  public let erpm: Int
  public let state: Int
  public let switchState: Int
  public let adc1Milli: Int
  public let adc2Milli: Int
  public let odometerCm: Int64?
  public let tempMosfetDeciC: Int?
  public let tempMotorDeciC: Int?
  public let location: RideTrackFix?

  public init(_ capture: TelemetryCapture) {
    let t = capture.telemetry
    capturedAtMs = capture.capturedAtMs
    elapsedRealtimeMs = capture.elapsedRealtimeMs
    boardId = capture.boardId
    canId = capture.canId
    speedCentiKmh = centi(t.speed)
    batteryVoltageMv = milli(t.batteryVoltage)
    motorCurrentMa = milli(t.motorCurrent)
    batteryCurrentMa = milli(t.batteryCurrent)
    dutyPermille = milli(t.dutyCycle)
    pitchCentiDeg = centi(t.pitch)
    rollCentiDeg = centi(t.roll)
    balancePitchCentiDeg = centi(t.balancePitch)
    balanceCurrentMa = milli(t.balanceCurrent)
    erpm = t.erpm
    state = t.state
    switchState = t.switchState
    adc1Milli = milli(t.adc1)
    adc2Milli = milli(t.adc2)
    odometerCm = t.odometer.map { Int64(($0 * 100.0).rounded()) }
    tempMosfetDeciC = t.tempMosfet.map(deci)
    tempMotorDeciC = t.tempMotor.map(deci)
    location = capture.location?.toRideTrackFix()
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/ScaledTelemetry.kt `toSample`
  public func toSample() -> TelemetrySample {
    TelemetrySample(
      capturedAtMs: capturedAtMs, elapsedRealtimeMs: elapsedRealtimeMs, canId: canId.map { Int32($0) },
      flags: Int32(TELEMETRY_FLAG_KEYFRAME),
      values: [
        Int64(speedCentiKmh), Int64(batteryVoltageMv), Int64(motorCurrentMa), Int64(batteryCurrentMa),
        Int64(dutyPermille), Int64(pitchCentiDeg), Int64(rollCentiDeg), Int64(balancePitchCentiDeg),
        Int64(balanceCurrentMa), Int64(erpm), Int64(state), Int64(switchState), Int64(adc1Milli),
        Int64(adc2Milli), odometerCm, tempMosfetDeciC.map { Int64($0) }, tempMotorDeciC.map { Int64($0) },
      ])
  }
}

extension TelemetryLocationCapture {
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/ScaledTelemetry.kt `toRideTrackFix`
  /// @platform-diff Exact negative halves round like `ScaledTelemetry`.
  public func toRideTrackFix() -> RideTrackFix {
    RideTrackFix(
      fixAtMs: timestamp,
      latitudeE7: Int64((latitude * 10_000_000.0).rounded()),
      longitudeE7: Int64((longitude * 10_000_000.0).rounded()),
      accuracyCm: accuracyM.map { Int64(centi($0)) },
      gpsSpeedCentiMps: speedMps.map { Int64(centi($0)) },
      bearingCentiDeg: bearingDeg.map { Int64(centi($0)) },
      altitudeCm: altitudeM.map { Int64(centi($0)) }
    )
  }
}

private func centi(_ value: Double) -> Int { Int((value * 100.0).rounded()) }
private func milli(_ value: Double) -> Int { Int((value * 1000.0).rounded()) }
private func deci(_ value: Double) -> Int { Int((value * 10.0).rounded()) }
