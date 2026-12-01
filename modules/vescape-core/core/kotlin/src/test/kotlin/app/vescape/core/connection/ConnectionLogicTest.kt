package app.vescape.core.connection

import org.junit.Assert.assertEquals
import org.junit.Test

class ConnectionLogicTest {

    private fun reportedPhaseInput(
        rawPhase: BoardPhase = BoardPhase.Connected,
        hasBoardConfig: Boolean = true,
        hasActiveBoardSession: Boolean = true,
        isStoppingService: Boolean = false,
        telemetryStale: Boolean = false,
    ) = ReportedBoardPhaseInput(
        rawPhase = rawPhase,
        hasBoardConfig = hasBoardConfig,
        hasActiveBoardSession = hasActiveBoardSession,
        isStoppingService = isStoppingService,
        telemetryStale = telemetryStale,
    )

    @Test
    fun `frame after Board Session teardown never reports Connected`() {
        val phase = deriveReportedBoardPhase(
            reportedPhaseInput(hasBoardConfig = false, hasActiveBoardSession = false),
        )

        assertEquals(BoardPhase.Idle, phase)
    }

    @Test
    fun `Connected with stale telemetry reports Stale`() {
        assertEquals(BoardPhase.Stale, deriveReportedBoardPhase(reportedPhaseInput(telemetryStale = true)))
    }

    @Test
    fun `detection CAN ping timeout is 3500ms`() {
        assertEquals(3_500L, DETECT_CAN_PING_TIMEOUT_MS)
    }

}
