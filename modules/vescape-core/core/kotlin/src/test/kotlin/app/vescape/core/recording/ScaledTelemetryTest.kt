package app.vescape.core.recording

import app.vescape.core.location.LocationSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/recording/ScaledTelemetryTests.swift */
class ScaledTelemetryTest {
  private fun capture(
    pitch: Double = -1.234, odometer: Double? = 30_000_000.129, tempMosfet: Double? = 41.26, tempMotor: Double? = 55.54,
    location: LocationSnapshot? = null,
  ) = TelemetryCapture(
    capturedAtMs = 60_000, elapsedRealtimeMs = 500, boardId = "board", canId = 7,
    pitch = pitch, roll = 2.346, balancePitch = -3.456, balanceCurrent = 4.5674, speed = -25.678,
    batteryVoltage = 81.2345, motorCurrent = -12.3456, batteryCurrent = 6.7894, erpm = -4321, dutyCycle = 0.4567,
    state = 11, switchState = 2, adc1 = 1.2346, adc2 = 2.3454, odometer = odometer, tempMosfet = tempMosfet,
    tempMotor = tempMotor, location = location,
  )

  private fun fix(optional: Double? = 12.346) = LocationSnapshot(
    latitude = 52.12345674, longitude = -21.98765436, speedMps = optional, bearingDeg = optional, accuracyM = optional,
    altitudeM = optional, timestamp = 59_000, precise = true,
  )

  @Test fun sampleHoldsEveryColumnInStoredOrder() {
    val sample = ScaledTelemetry.from(capture()).toSample()
    assertEquals(
      TelemetrySample(
        capturedAtMs = 60_000, elapsedRealtimeMs = 500, canId = 7, flags = TELEMETRY_FLAG_KEYFRAME,
        values = listOf(-2568, 81235, -12346, 6789, 457, -123, 235, -346, 4567, -4321, 11, 2, 1235, 2345,
          3_000_000_013, 413, 555),
      ),
      sample,
    )
    assertEquals(listOf(sample), TelemetryChunkCodec.decode(TelemetryChunkCodec.encode(listOf(sample))))
  }

  @Test fun missingReadingsStayNull() {
    val sample = ScaledTelemetry.from(capture(odometer = null, tempMosfet = null, tempMotor = null)).toSample()
    assertEquals(listOf<Long?>(null, null, null), sample.values.takeLast(3))
    assertEquals(listOf(sample), TelemetryChunkCodec.decode(TelemetryChunkCodec.encode(listOf(sample))))
  }

  @Test fun exactHalvesRoundTowardPositiveInfinity() {
    assertEquals(13, ScaledTelemetry.from(capture(pitch = 0.125)).pitchCentiDeg)
    assertEquals(-12, ScaledTelemetry.from(capture(pitch = -0.125)).pitchCentiDeg)
  }

  @Test fun changedMaskBitsFollowTheColumnOrder() {
    val masks = listOf(
      TELEMETRY_MASK_SPEED, TELEMETRY_MASK_BATTERY_VOLTAGE, TELEMETRY_MASK_MOTOR_CURRENT, TELEMETRY_MASK_BATTERY_CURRENT,
      TELEMETRY_MASK_DUTY, TELEMETRY_MASK_PITCH, TELEMETRY_MASK_ROLL, TELEMETRY_MASK_BALANCE_PITCH,
      TELEMETRY_MASK_BALANCE_CURRENT, TELEMETRY_MASK_ERPM, TELEMETRY_MASK_STATE, TELEMETRY_MASK_SWITCH_STATE,
      TELEMETRY_MASK_ADC1, TELEMETRY_MASK_ADC2, TELEMETRY_MASK_ODOMETER, TELEMETRY_MASK_TEMP_MOSFET,
      TELEMETRY_MASK_TEMP_MOTOR,
    )
    assertEquals(List(TELEMETRY_CHUNK_VALUE_COLUMNS) { 1 shl it }, masks)
  }

  @Test fun trackFixScalesEveryFieldAndSurvivesTheChunk() {
    val scaled = fix().toRideTrackFix()
    assertEquals(RideTrackFix(59_000, 521_234_567, -219_876_544, 1235, 1235, 1235, 1235), scaled)
    assertEquals(listOf(scaled), RideTrackChunkCodec.decode(RideTrackChunkCodec.encode(listOf(scaled))))
    assertEquals(scaled, ScaledTelemetry.from(capture(location = fix())).location)
  }

  @Test fun trackFixKeepsMissingFieldsNull() {
    val scaled = fix(optional = null).toRideTrackFix()
    assertNull(scaled.accuracyCm)
    assertNull(scaled.gpsSpeedCentiMps)
    assertNull(scaled.bearingCentiDeg)
    assertNull(scaled.altitudeCm)
    assertEquals(listOf(scaled), RideTrackChunkCodec.decode(RideTrackChunkCodec.encode(listOf(scaled))))
  }
}
