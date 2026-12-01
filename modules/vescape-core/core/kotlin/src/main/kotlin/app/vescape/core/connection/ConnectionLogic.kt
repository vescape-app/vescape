package app.vescape.core.connection

import app.vescape.core.protocol.BoardTransport


const val TELEMETRY_STALE_MS = 4_000L
const val BOARD_READY_TIMEOUT_BASE = BOARD_READY_TIMEOUT_BASE_MS
const val BOARD_READY_TIMEOUT_MAX = BOARD_READY_TIMEOUT_MAX_MS
const val DETECT_CAN_PING_TIMEOUT_MS = 3_500L

const val DETECT_PROBE_TIMEOUT_MS = 2_500L

fun boardReadyTimeoutMs(attempt: Int): Long = ReconnectPolicy.boardReadyTimeoutMs(attempt)

fun isPollingCapable(transport: BoardTransport?): Boolean = transport != null

fun shouldStartPollingOnReady(
    transport: BoardTransport?,
    pollRunnable: Any?,
): Boolean =
    pollRunnable == null && isPollingCapable(transport)

data class ReportedBoardPhaseInput(
    val rawPhase: BoardPhase,
    val hasBoardConfig: Boolean,
    val hasActiveBoardSession: Boolean,
    val isStoppingService: Boolean,
    val lastTelemetryAt: Long,
    val nowMs: Long,
)

fun deriveReportedBoardPhase(input: ReportedBoardPhaseInput): BoardPhase {
    if (input.rawPhase != BoardPhase.Connected) return input.rawPhase
    if (!input.hasBoardConfig || !input.hasActiveBoardSession || input.isStoppingService) {
        return BoardPhase.Idle
    }
    return if (input.nowMs - input.lastTelemetryAt >= TELEMETRY_STALE_MS) {
        BoardPhase.Stale
    } else {
        BoardPhase.Connected
    }
}
