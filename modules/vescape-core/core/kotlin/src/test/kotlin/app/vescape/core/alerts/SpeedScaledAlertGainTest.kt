package app.vescape.core.alerts

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/alerts/SpeedScaledAlertGainTests.swift
 */
class SpeedScaledAlertGainTest {
    @Test
    fun disabledReturnsFullGainAndMissingSpeedUsesMinGain() {
        assertEquals(1f, speedScaledAlertGain(false, 40, 10, 35, 0.0), 0.0001f)
        assertEquals(0.4f, speedScaledAlertGain(true, 40, 10, 35, null), 0.0001f)
        assertEquals(0.4f, speedScaledAlertGain(true, 40, 10, 35, Double.NaN), 0.0001f)
    }

    @Test
    fun linearlyInterpolatesAndClampsAcrossSpeedRange() {
        assertEquals(0.4f, speedScaledAlertGain(true, 40, 10, 35, 5.0), 0.0001f)
        assertEquals(0.4f, speedScaledAlertGain(true, 40, 10, 35, 10.0), 0.0001f)
        assertEquals(0.7f, speedScaledAlertGain(true, 40, 10, 35, 22.5), 0.0001f)
        assertEquals(0.7f, speedScaledAlertGain(true, 40, 10, 35, -22.5), 0.0001f)
        assertEquals(1f, speedScaledAlertGain(true, 40, 10, 35, 35.0), 0.0001f)
        assertEquals(1f, speedScaledAlertGain(true, 40, 10, 35, 50.0), 0.0001f)
        assertEquals(1f, speedScaledAlertGain(true, 40, 20, 20, 25.0), 0.0001f)
    }
}
