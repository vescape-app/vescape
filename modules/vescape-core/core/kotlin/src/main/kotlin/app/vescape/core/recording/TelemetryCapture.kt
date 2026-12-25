package app.vescape.core.recording

import app.vescape.core.location.LocationSnapshot

/**
 * @parity /modules/vescape-core/core/swift/recording/TelemetryCapture.swift `TelemetryCapture`
 * @platform-diff iOS keeps the decoded frame whole; Android copies the recorded fields, because its
 * frame also carries the unfiltered GPS fix.
 */
data class TelemetryCapture(
  val capturedAtMs: Long,
  val elapsedRealtimeMs: Long,
  val boardId: String?,
  val canId: Int?,
  val pitch: Double,
  val roll: Double,
  val balancePitch: Double,
  val balanceCurrent: Double,
  val speed: Double,
  val batteryVoltage: Double,
  val motorCurrent: Double,
  val batteryCurrent: Double,
  val erpm: Int,
  val dutyCycle: Double,
  val state: Int,
  val switchState: Int,
  val adc1: Double,
  val adc2: Double,
  val odometer: Double?,
  val tempMosfet: Double?,
  val tempMotor: Double?,
  val location: LocationSnapshot?,
)
