package app.vescape.core.connection

import app.vescape.core.protocol.BoardTransport


const val TELEMETRY_STALE_MS = 4_000L
const val DETECT_CAN_PING_TIMEOUT_MS = 3_500L

const val DETECT_PROBE_TIMEOUT_MS = 2_500L

fun isPollingCapable(transport: BoardTransport?): Boolean = transport != null

data class ReportedBoardPhaseInput(
    val rawPhase: BoardPhase,
    val hasBoardConfig: Boolean,
    val hasActiveBoardSession: Boolean,
    val isStoppingService: Boolean,
    val telemetryStale: Boolean,
)

fun deriveReportedBoardPhase(input: ReportedBoardPhaseInput): BoardPhase {
    if (input.rawPhase != BoardPhase.Connected) return input.rawPhase
    if (!input.hasBoardConfig || !input.hasActiveBoardSession || input.isStoppingService) {
        return BoardPhase.Idle
    }
    return if (input.telemetryStale) BoardPhase.Stale else BoardPhase.Connected
}
