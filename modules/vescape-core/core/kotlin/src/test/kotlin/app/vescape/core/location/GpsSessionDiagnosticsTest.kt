package app.vescape.core.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/location/GpsSessionDiagnosticsTests.swift
 */
class GpsSessionDiagnosticsTest {
    @Test
    fun `ignores fixes before begin and returns null summary when inactive`() {
        val diagnostics = GpsSessionDiagnostics()
        assertFalse(diagnostics.isActive)
        diagnostics.recordFix(precise = true, atMs = 1_000L)
        assertNull(diagnostics.finish(endedAtMs = 2_000L))
    }

    @Test
    fun `accumulates counts delays and last fix age across session`() {
        val diagnostics = GpsSessionDiagnostics()
        diagnostics.begin(atMs = 1_000L)
        assertTrue(diagnostics.isActive)

        diagnostics.recordFix(precise = false, atMs = 1_500L)
        diagnostics.recordFix(precise = true, atMs = 2_200L)
        diagnostics.recordFix(precise = true, atMs = 3_000L)

        val summary = diagnostics.finish(endedAtMs = 4_500L)
        assertEquals(
            GpsSessionSummary(
                fixCount = 3,
                preciseFixCount = 2,
                firstFixDelayMs = 500L,
                firstPreciseFixDelayMs = 1_200L,
                lastFixAgeMs = 1_500L,
                durationMs = 3_500L,
            ),
            summary,
        )
        assertFalse(diagnostics.isActive)
        assertNull(diagnostics.finish(endedAtMs = 5_000L))
    }

    @Test
    fun `begin resets prior state cleanly`() {
        val diagnostics = GpsSessionDiagnostics()
        diagnostics.begin(atMs = 100L)
        diagnostics.recordFix(precise = true, atMs = 200L)

        diagnostics.begin(atMs = 10_000L)
        val summary = diagnostics.finish(endedAtMs = 12_000L)
        assertEquals(
            GpsSessionSummary(
                fixCount = 0,
                preciseFixCount = 0,
                firstFixDelayMs = null,
                firstPreciseFixDelayMs = null,
                lastFixAgeMs = null,
                durationMs = 2_000L,
            ),
            summary,
        )
    }
}
