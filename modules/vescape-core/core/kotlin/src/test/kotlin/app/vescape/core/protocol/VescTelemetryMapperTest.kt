package app.vescape.core.protocol

import app.vescape.core.location.LocationSnapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/protocol/VescTelemetryMapperTests.swift */
class VescTelemetryMapperTest {
    private val capturedAtMs = 1_700_000_000_000L

    private fun fix(agedMs: Long, precise: Boolean = true) = LocationSnapshot(
        latitude = 52.23, longitude = 21.01, speedMps = 4.2, bearingDeg = 90.0, accuracyM = 5.0, altitudeM = 110.0,
        timestamp = capturedAtMs - agedMs, precise = precise,
    )

    private fun recorded(location: LocationSnapshot?) = RefloatTelemetry(
        hasFault = false, faultCode = 0, pitch = 1.0, roll = 2.0, balancePitch = 3.0, balanceCurrent = 4.0,
        speed = 5.0, batteryVoltage = 6.0, motorCurrent = 7.0, batteryCurrent = 8.0, erpm = 9, dutyCycle = 0.1,
        state = 11, switchState = 2, adc1 = 1.3, adc2 = 1.4, odometer = 15.0, tempMosfet = 16.0, tempMotor = 17.0,
        avgLatency = null, pullRateHz = null, lastPacketAt = capturedAtMs, location = location,
    ).toCapture(boardId = "board", canId = 7, elapsedRealtimeMs = 1234)

    @Test
    fun captureTakesItsClockAndIdentityFromTheHost() {
        val capture = recorded(null)
        assertEquals(capturedAtMs, capture.capturedAtMs)
        assertEquals(1234L, capture.elapsedRealtimeMs)
        assertEquals("board", capture.boardId)
        assertEquals(7, capture.canId)
        assertNull(capture.location)
    }

    @Test
    fun onlyAFreshPreciseFixIsRecorded() {
        assertEquals(capturedAtMs - 9_000, recorded(fix(9_000)).location?.timestamp)
        assertEquals(fix(-2_000), recorded(fix(-2_000)).location)
        assertEquals(fix(TELEMETRY_LOCATION_MAX_AGE_MS), recorded(fix(TELEMETRY_LOCATION_MAX_AGE_MS)).location)
        assertNull(recorded(fix(TELEMETRY_LOCATION_MAX_AGE_MS + 1)).location)
        assertNull(recorded(fix(0, precise = false)).location)
    }
}
