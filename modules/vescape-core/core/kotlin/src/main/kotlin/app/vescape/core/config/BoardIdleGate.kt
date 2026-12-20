package app.vescape.core.config

import app.vescape.core.connection.BoardSessionEngine
import app.vescape.core.recording.isRefloatEngaged

/**
 * @parity /modules/vescape-core/core/swift/config/BoardIdleGate.swift `BoardRideState`
 */
data class BoardRideState(
    val state: Int,
    val switchState: Int,
    val receivedAtMs: Long,
)

// @parity /modules/vescape-core/core/swift/config/BoardIdleGate.swift
object BoardIdleGate {
    private const val HANDTEST_SWITCH_BIT = 0x08

    fun freshSinceMs(referenceMs: Long): Long = referenceMs - BoardSessionEngine.TELEMETRY_STALE_MS

    fun blockReason(rideState: BoardRideState?, freshSinceMs: Long): String? = when {
        rideState == null || rideState.receivedAtMs < freshSinceMs -> "No fresh telemetry shows the board idle"
        isRefloatEngaged(rideState.state) -> "Board is engaged (state ${rideState.state})"
        rideState.switchState and HANDTEST_SWITCH_BIT != 0 -> "Board is in handtest"
        else -> null
    }
}
