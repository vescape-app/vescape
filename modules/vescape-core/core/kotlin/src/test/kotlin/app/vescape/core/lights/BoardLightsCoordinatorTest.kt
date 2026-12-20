package app.vescape.core.lights

import app.vescape.core.protocol.BoardLightsState
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/lights/BoardLightsCoordinatorTests.swift
 */
class BoardLightsCoordinatorTest {
    @Test
    fun sendLightsChecksTrustGateAndTransportAndArmsLegacyEchoTimeout() {
        val scheduler = TestScheduler()
        var timeouts = 0
        val published = mutableListOf<BoardLightsState?>()
        val coordinator = BoardLightsCoordinator(
            scheduler = scheduler,
            onEchoTimeout = { timeouts++ },
            onLightsChanged = { published += it },
        )

        assertFalse(
            coordinator.setLights(
                enabled = true,
                headlightsEnabled = true,
                commandsTrusted = false,
                transport = BoardTransport.Direct,
                refloatBaseVersion = "1.2.1",
                configWriteInFlight = false,
                send = { true },
            ),
        )
        assertFalse(
            coordinator.setLights(
                enabled = true,
                headlightsEnabled = true,
                commandsTrusted = true,
                transport = BoardTransport.Direct,
                refloatBaseVersion = "1.2.1",
                configWriteInFlight = true,
                send = { true },
            ),
        )
        assertFalse(
            coordinator.setLights(
                enabled = true,
                headlightsEnabled = true,
                commandsTrusted = true,
                transport = null,
                refloatBaseVersion = "1.2.1",
                configWriteInFlight = false,
                send = { true },
            ),
        )

        var sentCount = 0
        assertTrue(
            coordinator.setLights(
                enabled = true,
                headlightsEnabled = false,
                commandsTrusted = true,
                transport = BoardTransport.Direct,
                refloatBaseVersion = "1.2.1",
                configWriteInFlight = false,
                send = {
                    sentCount++
                    true
                },
            ),
        )
        assertEquals(1, sentCount)
        assertTrue(coordinator.isEchoPending)

        scheduler.advance(LIGHTS_CONFIG_ECHO_TIMEOUT_MS)
        assertFalse(coordinator.isEchoPending)
        assertEquals(1, timeouts)
        assertTrue(published.isEmpty())
    }

    @Test
    fun echoUpdatesStateAndSignalsRebaseOnlyForLegacyOutsideConfigWrite() {
        val scheduler = TestScheduler()
        val published = mutableListOf<BoardLightsState?>()
        val coordinator = BoardLightsCoordinator(
            scheduler = scheduler,
            onEchoTimeout = {},
            onLightsChanged = { published += it },
        )

        val lights = BoardLightsState(enabled = true, headlightsEnabled = false)
        assertTrue(coordinator.onLightsEcho(lights, refloatBaseVersion = "1.2.1", configWriteInFlight = false))
        assertEquals(lights, coordinator.state)
        assertEquals(listOf<BoardLightsState?>(lights), published)

        assertFalse(coordinator.onLightsEcho(lights, refloatBaseVersion = "1.2.1", configWriteInFlight = true))
        assertFalse(coordinator.onLightsEcho(lights, refloatBaseVersion = "1.2.2", configWriteInFlight = false))
    }

    @Test
    fun syncFromConfigRespectsCurrentGenerationEchoPrecedence() {
        val published = mutableListOf<BoardLightsState?>()
        val coordinator = BoardLightsCoordinator(
            scheduler = TestScheduler(),
            onEchoTimeout = {},
            onLightsChanged = { published += it },
        )

        assertTrue(coordinator.syncFromConfig(refloatBaseVersion = "2.0.0", ledsOn = true, headlightsOn = null))
        assertEquals(BoardLightsState(enabled = true, headlightsEnabled = false), coordinator.state)
        assertFalse(coordinator.syncFromConfig(refloatBaseVersion = "2.0.0", ledsOn = false, headlightsOn = true))
        assertEquals(BoardLightsState(enabled = true, headlightsEnabled = false), coordinator.state)

        assertTrue(coordinator.syncFromConfig(refloatBaseVersion = "1.1.0", ledsOn = false, headlightsOn = true))
        assertEquals(BoardLightsState(enabled = false, headlightsEnabled = true), coordinator.state)

        coordinator.clearState()
        assertNull(coordinator.state)
        assertEquals(3, published.size)
        assertNull(published.last())
    }
}
