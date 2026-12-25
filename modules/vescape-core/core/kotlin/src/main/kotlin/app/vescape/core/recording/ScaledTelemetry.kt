package app.vescape.core.recording

import app.vescape.core.location.LocationSnapshot
import kotlin.math.roundToInt
import kotlin.math.roundToLong

const val TELEMETRY_MASK_SPEED = 1
const val TELEMETRY_MASK_BATTERY_VOLTAGE = 1 shl 1
const val TELEMETRY_MASK_MOTOR_CURRENT = 1 shl 2
const val TELEMETRY_MASK_BATTERY_CURRENT = 1 shl 3
const val TELEMETRY_MASK_DUTY = 1 shl 4
const val TELEMETRY_MASK_PITCH = 1 shl 5
const val TELEMETRY_MASK_ROLL = 1 shl 6
const val TELEMETRY_MASK_BALANCE_PITCH = 1 shl 7
const val TELEMETRY_MASK_BALANCE_CURRENT = 1 shl 8
const val TELEMETRY_MASK_ERPM = 1 shl 9
const val TELEMETRY_MASK_STATE = 1 shl 10
const val TELEMETRY_MASK_SWITCH_STATE = 1 shl 11
const val TELEMETRY_MASK_ADC1 = 1 shl 12
const val TELEMETRY_MASK_ADC2 = 1 shl 13
const val TELEMETRY_MASK_ODOMETER = 1 shl 14
const val TELEMETRY_MASK_TEMP_MOSFET = 1 shl 15
const val TELEMETRY_MASK_TEMP_MOTOR = 1 shl 16

/**
 * @parity /modules/vescape-core/core/swift/recording/ScaledTelemetry.swift `TELEMETRY_VALUE_COLUMN_NAMES`
 * @platform-diff Android names the columns on its Room entity and passes them in; iOS reads rows by
 * column name. The order, and the `TELEMETRY_MASK_*` bit of each column, is the stored chunk format.
 */
fun telemetryColumnValues(
  speedCentiKmh: Int?,
  batteryVoltageMv: Int?,
  motorCurrentMa: Int?,
  batteryCurrentMa: Int?,
  dutyPermille: Int?,
  pitchCentiDeg: Int?,
  rollCentiDeg: Int?,
  balancePitchCentiDeg: Int?,
  balanceCurrentMa: Int?,
  erpm: Int?,
  state: Int?,
  switchState: Int?,
  adc1Milli: Int?,
  adc2Milli: Int?,
  odometerCm: Long?,
  tempMosfetDeciC: Int?,
  tempMotorDeciC: Int?,
): Array<Long?> = arrayOf(
  speedCentiKmh?.toLong(), batteryVoltageMv?.toLong(), motorCurrentMa?.toLong(), batteryCurrentMa?.toLong(),
  dutyPermille?.toLong(), pitchCentiDeg?.toLong(), rollCentiDeg?.toLong(), balancePitchCentiDeg?.toLong(),
  balanceCurrentMa?.toLong(), erpm?.toLong(), state?.toLong(), switchState?.toLong(), adc1Milli?.toLong(),
  adc2Milli?.toLong(), odometerCm, tempMosfetDeciC?.toLong(), tempMotorDeciC?.toLong(),
)

/**
 * @parity /modules/vescape-core/core/swift/recording/ScaledTelemetry.swift `ScaledTelemetry`
 * @platform-diff Exact halves round toward positive infinity here (`roundToInt`) and away from zero
 * on iOS (`rounded()`), so a negative tie differs by one stored unit. Stored rides keep both.
 */
data class ScaledTelemetry(
  val capturedAtMs: Long,
  val elapsedRealtimeMs: Long,
  val boardId: String?,
  val canId: Int?,
  val speedCentiKmh: Int,
  val batteryVoltageMv: Int,
  val motorCurrentMa: Int,
  val batteryCurrentMa: Int,
  val dutyPermille: Int,
  val pitchCentiDeg: Int,
  val rollCentiDeg: Int,
  val balancePitchCentiDeg: Int,
  val balanceCurrentMa: Int,
  val erpm: Int,
  val state: Int,
  val switchState: Int,
  val adc1Milli: Int,
  val adc2Milli: Int,
  val odometerCm: Long?,
  val tempMosfetDeciC: Int?,
  val tempMotorDeciC: Int?,
  val location: RideTrackFix?,
) {
  /**
   * @parity /modules/vescape-core/core/swift/recording/ScaledTelemetry.swift `toSample`
   */
  fun toSample(): TelemetrySample = TelemetrySample(
    capturedAtMs = capturedAtMs,
    elapsedRealtimeMs = elapsedRealtimeMs,
    canId = canId,
    flags = TELEMETRY_FLAG_KEYFRAME,
    values = telemetryColumnValues(
      speedCentiKmh = speedCentiKmh,
      batteryVoltageMv = batteryVoltageMv,
      motorCurrentMa = motorCurrentMa,
      batteryCurrentMa = batteryCurrentMa,
      dutyPermille = dutyPermille,
      pitchCentiDeg = pitchCentiDeg,
      rollCentiDeg = rollCentiDeg,
      balancePitchCentiDeg = balancePitchCentiDeg,
      balanceCurrentMa = balanceCurrentMa,
      erpm = erpm,
      state = state,
      switchState = switchState,
      adc1Milli = adc1Milli,
      adc2Milli = adc2Milli,
      odometerCm = odometerCm,
      tempMosfetDeciC = tempMosfetDeciC,
      tempMotorDeciC = tempMotorDeciC,
    ).asList(),
  )

  companion object {
    fun from(capture: TelemetryCapture): ScaledTelemetry = ScaledTelemetry(
      capturedAtMs = capture.capturedAtMs,
      elapsedRealtimeMs = capture.elapsedRealtimeMs,
      boardId = capture.boardId,
      canId = capture.canId,
      speedCentiKmh = (capture.speed * 100.0).roundToInt(),
      batteryVoltageMv = (capture.batteryVoltage * 1000.0).roundToInt(),
      motorCurrentMa = (capture.motorCurrent * 1000.0).roundToInt(),
      batteryCurrentMa = (capture.batteryCurrent * 1000.0).roundToInt(),
      dutyPermille = (capture.dutyCycle * 1000.0).roundToInt(),
      pitchCentiDeg = (capture.pitch * 100.0).roundToInt(),
      rollCentiDeg = (capture.roll * 100.0).roundToInt(),
      balancePitchCentiDeg = (capture.balancePitch * 100.0).roundToInt(),
      balanceCurrentMa = (capture.balanceCurrent * 1000.0).roundToInt(),
      erpm = capture.erpm,
      state = capture.state,
      switchState = capture.switchState,
      adc1Milli = (capture.adc1 * 1000.0).roundToInt(),
      adc2Milli = (capture.adc2 * 1000.0).roundToInt(),
      odometerCm = capture.odometer?.let { (it * 100.0).roundToLong() },
      tempMosfetDeciC = capture.tempMosfet?.let { (it * 10.0).roundToInt() },
      tempMotorDeciC = capture.tempMotor?.let { (it * 10.0).roundToInt() },
      location = capture.location?.toRideTrackFix(),
    )
  }
}

/**
 * @parity /modules/vescape-core/core/swift/recording/ScaledTelemetry.swift `toRideTrackFix`
 * @platform-diff Exact negative halves round like `ScaledTelemetry`.
 */
fun LocationSnapshot.toRideTrackFix(): RideTrackFix = RideTrackFix(
  fixAtMs = timestamp,
  latitudeE7 = (latitude * 10_000_000.0).roundToInt(),
  longitudeE7 = (longitude * 10_000_000.0).roundToInt(),
  accuracyCm = accuracyM?.let { (it * 100.0).roundToInt() },
  gpsSpeedCentiMps = speedMps?.let { (it * 100.0).roundToInt() },
  bearingCentiDeg = bearingDeg?.let { (it * 100.0).roundToInt() },
  altitudeCm = altitudeM?.let { (it * 100.0).roundToInt() },
)
