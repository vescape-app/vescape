package expo.modules.vescapecore.connection

import app.vescape.core.connection.BoardConnectError
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.TestScheduler
import expo.modules.vescapecore.service.PendingStart
import expo.modules.vescapecore.service.SessionConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConnectionCoordinatorTest {
    private val scheduler = TestScheduler()
    private val session = BoardSession(id = 1)
    private var current = true
    private val coordinator = ConnectionCoordinator(scheduler = scheduler, isCurrentSession = { current && it === session })

    private val config = SessionConfig(
        appBoardId = "board-1",
        deviceId = "AA:BB:CC:DD:EE:FF",
        deviceName = "Board",
        transport = BoardTransport.Direct,
        pollIntervalMs = 100L,
        recordingEnabled = false,
        autoReconnect = true,
    )

    @Test
    fun `settling a pending connect on session end cancels a queued status 133 retry and fires once`() {
        val errors = mutableListOf<Pair<String, String>>()
        val start = PendingStart(config, onSuccess = {}, onError = { code, message -> errors += code to message })
        coordinator.markConnectStarting(start)

        var restarts = 0
        assertTrue(coordinator.retryStatus133Once(133, start, session, 250L) { restarts += 1 })

        val pending = coordinator.resolvePending()
        pending?.onError(BoardConnectError.SessionEnded.code, BoardConnectError.SessionEnded.message)
        assertNull(coordinator.resolvePending())

        scheduler.advance(250L)

        assertEquals(listOf("ERROR" to "Board session ended"), errors)
        assertEquals(0, restarts)
    }
}
