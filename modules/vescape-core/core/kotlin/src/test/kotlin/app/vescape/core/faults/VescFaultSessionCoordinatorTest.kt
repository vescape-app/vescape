package app.vescape.core.faults

import app.vescape.core.connection.BoardPhase
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultSessionCoordinatorTests.swift
 */
class VescFaultSessionCoordinatorTest {
    @Test
    fun `throttles repeated fault and normal observations per interval`() {
        var now = 10_000L
        val coordinator = VescFaultSessionCoordinator(TestScheduler(), nowMs = { now })

        assertTrue(coordinator.shouldDispatchFault(5, now))
        assertFalse(coordinator.shouldDispatchFault(5, now + 999))
        assertTrue(coordinator.shouldDispatchFault(5, now + 1_000))
        assertTrue(coordinator.shouldDispatchFault(7, now + 1_001))

        assertTrue(coordinator.shouldDispatchNormal(now + 1_002))
        assertFalse(coordinator.shouldDispatchNormal(now + 1_500))
        assertTrue(coordinator.shouldDispatchNormal(now + 2_002))

        coordinator.resetObservation()
        assertTrue(coordinator.shouldDispatchNormal(now + 2_003))
    }

    @Test
    fun `enforces preflight guards before sending fault log command`() {
        val scheduler = TestScheduler()
        var now = 5_000L
        val session = BoardSession(id = 1)
        val coordinator = VescFaultSessionCoordinator(scheduler, nowMs = { now })

        fun attempt(
            boardId: String = "b1",
            phase: BoardPhase = BoardPhase.Connected,
            activeBoardId: String? = "b1",
            linkIntegrity: LinkIntegrity = LinkIntegrity.Trusted,
            lastTelemetryAtMs: Long? = 4_500L,
            speedKmh: Double? = 0.0,
            transport: BoardTransport? = BoardTransport.Direct,
        ): String? {
            var errorCode: String? = null
            coordinator.readFaultLog(
                boardId = boardId,
                phase = phase,
                activeBoardId = activeBoardId,
                linkIntegrity = linkIntegrity,
                lastTelemetryAtMs = lastTelemetryAtMs,
                speedKmh = speedKmh,
                session = session,
                transport = transport,
                isCurrentSession = { it.isActive },
                sendPayload = { _, _ -> },
                onSuccess = {},
                onError = { code, _ -> errorCode = code },
            )
            return errorCode
        }

        assertEquals("VESC_FAULT_LOG_BOARD_NOT_CONNECTED", attempt(phase = BoardPhase.Idle))
        assertEquals("VESC_FAULT_LOG_BOARD_NOT_CONNECTED", attempt(activeBoardId = "b2"))
        assertEquals("VESC_FAULT_LOG_LINK_NOT_TRUSTED", attempt(linkIntegrity = LinkIntegrity.Unknown))
        assertEquals("VESC_FAULT_LOG_BOARD_MOVING", attempt(speedKmh = 1.5))
        assertEquals("VESC_FAULT_LOG_BOARD_MOVING", attempt(lastTelemetryAtMs = 1_000L))
        assertEquals("VESC_FAULT_LOG_BOARD_MOVING", attempt(speedKmh = Double.NaN))
    }

    @Test
    fun `reads chunks across ticks rejects concurrent busy reads and supports cancel`() {
        val scheduler = TestScheduler()
        var now = 1_000L
        val session = BoardSession(id = 1)
        val coordinator = VescFaultSessionCoordinator(scheduler, nowMs = { now })
        var sentPayloads = 0
        var result: String? = null
        var busyCode: String? = null

        coordinator.readFaultLog(
            boardId = "b1",
            phase = BoardPhase.Connected,
            activeBoardId = "b1",
            linkIntegrity = LinkIntegrity.Trusted,
            lastTelemetryAtMs = 900L,
            speedKmh = 0.5,
            session = session,
            transport = BoardTransport.Direct,
            isCurrentSession = { it.isActive },
            sendPayload = { _, _ -> sentPayloads++ },
            onSuccess = { result = it },
            onError = { _, _ -> error("unexpected") },
        )
        assertEquals(1, sentPayloads)
        assertTrue(coordinator.isReadingFaultLog)

        coordinator.readFaultLog(
            boardId = "b1",
            phase = BoardPhase.Connected,
            activeBoardId = "b1",
            linkIntegrity = LinkIntegrity.Trusted,
            lastTelemetryAtMs = 900L,
            speedKmh = 0.0,
            session = session,
            transport = BoardTransport.Direct,
            isCurrentSession = { it.isActive },
            sendPayload = { _, _ -> sentPayloads++ },
            onSuccess = {},
            onError = { code, _ -> busyCode = code },
        )
        assertEquals("VESC_FAULT_LOG_BUSY", busyCode)

        now = 1_100L
        coordinator.onPrintPayload("FAULT_CODE_NONE\n".toByteArray(), now)
        now = 1_600L
        scheduler.advance(VescFaultLogReader.TICK_MS)

        assertEquals("FAULT_CODE_NONE\n", result)
        assertFalse(coordinator.isReadingFaultLog)

        var cancelCode: String? = null
        coordinator.readFaultLog(
            boardId = "b1",
            phase = BoardPhase.Connected,
            activeBoardId = "b1",
            linkIntegrity = LinkIntegrity.Trusted,
            lastTelemetryAtMs = 1_500L,
            speedKmh = 0.0,
            session = session,
            transport = BoardTransport.Direct,
            isCurrentSession = { it.isActive },
            sendPayload = { _, _ -> },
            onSuccess = {},
            onError = { code, _ -> cancelCode = code },
        )
        coordinator.cancelRead()
        assertEquals("VESC_FAULT_LOG_DISCONNECTED", cancelCode)
        assertFalse(coordinator.isReadingFaultLog)
    }
}
