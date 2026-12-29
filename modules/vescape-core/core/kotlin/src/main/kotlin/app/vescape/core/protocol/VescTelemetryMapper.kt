package app.vescape.core.protocol

import app.vescape.core.location.LocationSnapshot
import app.vescape.core.recording.TelemetryCapture

/**
 * @parity /modules/vescape-core/core/swift/protocol/VescTelemetryMapper.swift `TELEMETRY_LOCATION_MAX_AGE_MS`
 */
const val TELEMETRY_LOCATION_MAX_AGE_MS = 10_000L

/**
 * @parity /modules/vescape-core/core/swift/protocol/VescTelemetryMapper.swift `freshEnoughToRecord`
 */
fun LocationSnapshot.freshEnoughToRecord(capturedAtMs: Long): Boolean =
    capturedAtMs - timestamp <= TELEMETRY_LOCATION_MAX_AGE_MS

/**
 * @parity /modules/vescape-core/core/swift/protocol/VescTelemetryMapper.swift `toCapture`
 * @platform-diff Android reads the GPS fix attached to the frame; iOS takes it as an argument.
 */
fun RefloatTelemetry.toCapture(boardId: String?, canId: Int?, elapsedRealtimeMs: Long): TelemetryCapture =
    TelemetryCapture(
        capturedAtMs = lastPacketAt,
        elapsedRealtimeMs = elapsedRealtimeMs,
        boardId = boardId,
        canId = canId,
        pitch = pitch,
        roll = roll,
        balancePitch = balancePitch,
        balanceCurrent = balanceCurrent,
        speed = speed,
        batteryVoltage = batteryVoltage,
        motorCurrent = motorCurrent,
        batteryCurrent = batteryCurrent,
        erpm = erpm,
        dutyCycle = dutyCycle,
        state = state,
        switchState = switchState,
        adc1 = adc1,
        adc2 = adc2,
        odometer = odometer,
        tempMosfet = tempMosfet,
        tempMotor = tempMotor,
        location = location?.takeIf { it.precise && it.freshEnoughToRecord(lastPacketAt) },
    )
