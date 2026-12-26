package app.vescape.core.power

import app.vescape.core.config.BoardRideState
import app.vescape.core.connection.BoardPhase
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_FORWARD_CAN
import app.vescape.core.protocol.COMM_SHUTDOWN
import app.vescape.core.protocol.buildShutdownCommand
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/power/BoardPowerOffCoordinatorTests.swift
 */
class BoardPowerOffCoordinatorTest {
    @Test
    fun buildShutdownCommandFramesDirectAndCanWithZeroForceAndRestart() {
        assertArrayEquals(
            byteArrayOf(COMM_SHUTDOWN.toByte(), 0, 0),
            buildShutdownCommand(BoardTransport.Direct),
        )
        assertArrayEquals(
            byteArrayOf(COMM_FORWARD_CAN.toByte(), 98, COMM_SHUTDOWN.toByte(), 0, 0),
            buildShutdownCommand(BoardTransport.Can(98)),
        )
    }

    @Test
    fun supportsBoardPowerOffChecksFirmwareVersionAndHardwareAllowlist() {
        val supported = listOf(
            "FW 6.05 · Thor300",
            "FW 6.05 · Thor 301",
            "FW 6.05 · Thor_400",
            "FW 7.00 · Lightning400",
            "FW 6.05 · Ubox_75_100",
            "FW 6.05 · Ubox_100_100",
            "FW 6.05 · Ubox_126",
            "FW 6.05 · Little_FOCer_V4",
            "FW 6.05 · 60",
            "FW 6.05 · 60_75",
            "FW 6.05 · 60_100",
            "FW 6.05 · 75_300_MKIV",
            "FW 6.05 · 100_250_MKIII",
            "FW 6.05 · HD",
            "FW 6.05 · STR500",
            "FW 6.05 · EDU",
            "FW 6.05 · Stormcore_60D",
            "FW 6.05 · Stormcore_100D",
            "FW 6.05 · Stormcore_100S",
            "FW 6.05 · MKSESC_75_100_V2",
            "FW 6.05 · 75_200_V2",
            "FW 6.05 · 84_100_HP",
            "FW 6.05 · 84_200_HP",
            "FW 6.05 · 100_300_HP",
            "FW 6.05 · FSESC6",
            "FW 6.05 · Classic+",
            "FW 6.05 · Duet XS",
            "FW 6.05 · Maxim+",
            "FW 6.05 · Minim",
            "FW 6.05 · Pronto",
            "FW 6.05 · STR365",
            "FW 6.05 · Luna_M600",
            "FW 6.05 · ENNOID_MK8",
            "FW 6.05 · GO-FOC_DV6_Pro",
            "FW 6.05 · G300",
            "FW 6.05 · JetFleet_F6",
            "FW 6.05 · BMESC_BM60",
            "FW 6.05 · BM75",
            "FW 6.05 · mbot",
            "FW 6.05 · Unity",
            "FW 8.00 · Thor300 · Refloat",
        )
        for (fw in supported) {
            assertTrue("Expected supported: $fw", supportsBoardPowerOff(fw))
        }

        val unsupported = listOf(
            null,
            "",
            "FW 6.02 · Thor300",
            "FW 6.04 · 60",
            "FW 5.03 · Stormcore_100D",
            "FW 6.05",
            "FW 6.05 · Little_FOCer_V3",
            "FW 6.05 · Little_FOCer_V3_1",
            "FW 6.05 · ADV500",
            "FW 6.05 · Floatwheel_ADV",
            "FW 6.05 · Cheap_FOCer_2",
            "FW 6.05 · VESC Express",
        )
        for (fw in unsupported) {
            assertFalse("Expected unsupported: $fw", supportsBoardPowerOff(fw))
        }
    }

    @Test
    fun requestPowerOffEnforcesGatesAndConfirmsOnLinkDrop() {
        val scheduler = TestScheduler()
        val coordinator = BoardPowerOffCoordinator(scheduler = scheduler)
        val idle = BoardRideState(state = 0, switchState = 0, receivedAtMs = 1_000L)
        val outcomes = mutableListOf<BoardPowerOffOutcome>()
        val sent = mutableListOf<ByteArray>()

        coordinator.requestPowerOff(
            phase = BoardPhase.Idle,
            firmwareVersion = "FW 6.05 · Thor300",
            commandsTrusted = true,
            transport = BoardTransport.Direct,
            configWriteInFlight = false,
            rideState = idle,
            erpm = 0,
            nowMs = 1_000L,
            send = { sent += it; true },
            onComplete = { outcomes += it },
        )
        assertEquals(BoardPowerOffOutcome.NotConnected, outcomes.removeLast())

        coordinator.requestPowerOff(
            phase = BoardPhase.Connected,
            firmwareVersion = "FW 6.05 · ADV500",
            commandsTrusted = true,
            transport = BoardTransport.Direct,
            configWriteInFlight = false,
            rideState = idle,
            erpm = 0,
            nowMs = 1_000L,
            send = { sent += it; true },
            onComplete = { outcomes += it },
        )
        assertEquals(BoardPowerOffOutcome.NotSupported, outcomes.removeLast())

        coordinator.requestPowerOff(
            phase = BoardPhase.Connected,
            firmwareVersion = "FW 6.05 · Thor300",
            commandsTrusted = false,
            transport = BoardTransport.Direct,
            configWriteInFlight = false,
            rideState = idle,
            erpm = 0,
            nowMs = 1_000L,
            send = { sent += it; true },
            onComplete = { outcomes += it },
        )
        assertEquals(BoardPowerOffOutcome.NotTrusted, outcomes.removeLast())

        coordinator.requestPowerOff(
            phase = BoardPhase.Connected,
            firmwareVersion = "FW 6.05 · Thor300",
            commandsTrusted = true,
            transport = BoardTransport.Direct,
            configWriteInFlight = true,
            rideState = idle,
            erpm = 0,
            nowMs = 1_000L,
            send = { sent += it; true },
            onComplete = { outcomes += it },
        )
        assertEquals(BoardPowerOffOutcome.Busy, outcomes.removeLast())

        coordinator.requestPowerOff(
            phase = BoardPhase.Connected,
            firmwareVersion = "FW 6.05 · Thor300",
            commandsTrusted = true,
            transport = BoardTransport.Direct,
            configWriteInFlight = false,
            rideState = idle,
            erpm = 150,
            nowMs = 1_000L,
            send = { sent += it; true },
            onComplete = { outcomes += it },
        )
        assertEquals(BoardPowerOffOutcome.NotIdle, outcomes.removeLast())
        assertTrue(sent.isEmpty())

        coordinator.requestPowerOff(
            phase = BoardPhase.Connected,
            firmwareVersion = "FW 6.05 · Thor300",
            commandsTrusted = true,
            transport = BoardTransport.Can(98),
            configWriteInFlight = false,
            rideState = idle,
            erpm = 0,
            nowMs = 1_000L,
            send = { sent += it; true },
            onComplete = { outcomes += it },
        )
        assertTrue(coordinator.isPending)
        assertEquals(1, sent.size)
        assertArrayEquals(byteArrayOf(COMM_FORWARD_CAN.toByte(), 98, COMM_SHUTDOWN.toByte(), 0, 0), sent[0])

        assertTrue(coordinator.consumeExpectedDisconnect())
        assertFalse(coordinator.isPending)
        assertEquals(listOf(BoardPowerOffOutcome.PoweredOff), outcomes)

        scheduler.advance(POWER_OFF_CONFIRM_TIMEOUT_MS + 1_000L)
        assertEquals(listOf(BoardPowerOffOutcome.PoweredOff), outcomes)
    }

    @Test
    fun requestPowerOffReportsDidNotPowerOffWhenLinkStaysUp() {
        val scheduler = TestScheduler()
        val coordinator = BoardPowerOffCoordinator(scheduler = scheduler)
        val idle = BoardRideState(state = 0, switchState = 0, receivedAtMs = 1_000L)
        val outcomes = mutableListOf<BoardPowerOffOutcome>()

        coordinator.requestPowerOff(
            phase = BoardPhase.Connected,
            firmwareVersion = "FW 6.05 · Thor300",
            commandsTrusted = true,
            transport = BoardTransport.Direct,
            configWriteInFlight = false,
            rideState = idle,
            erpm = 0,
            nowMs = 1_000L,
            send = { true },
            onComplete = { outcomes += it },
        )
        assertTrue(coordinator.isPending)

        scheduler.advance(POWER_OFF_CONFIRM_TIMEOUT_MS)
        assertFalse(coordinator.isPending)
        assertEquals(listOf(BoardPowerOffOutcome.DidNotPowerOff), outcomes)
        assertFalse(coordinator.consumeExpectedDisconnect())
    }
}
