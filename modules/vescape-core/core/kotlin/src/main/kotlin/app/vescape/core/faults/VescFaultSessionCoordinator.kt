package app.vescape.core.faults

import androidx.annotation.MainThread
import app.vescape.core.connection.BoardPhase
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.buildFaultsTerminalCommand
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.runtime.Scheduler
import app.vescape.core.runtime.postDelayedForSession
import kotlin.math.abs

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultSessionCoordinator.swift `VescFaultSessionCoordinator`
 */
@MainThread
class VescFaultSessionCoordinator(
    private val scheduler: Scheduler,
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    private var reader: VescFaultLogReader? = null
    private var tickHandle: Cancellable? = null
    private var lastDispatchedFaultCode: Int? = FAULT_CODE_UNKNOWN
    private var lastFaultDispatchAtMs: Long = 0L

    val isReadingFaultLog: Boolean
        get() = reader != null

    fun resetObservation() {
        lastDispatchedFaultCode = FAULT_CODE_UNKNOWN
        lastFaultDispatchAtMs = 0L
    }

    fun shouldDispatchFault(code: Int, atMs: Long = nowMs()): Boolean {
        if (lastDispatchedFaultCode == code && atMs - lastFaultDispatchAtMs < FAULT_OBSERVATION_INTERVAL_MS) {
            return false
        }
        lastDispatchedFaultCode = code
        lastFaultDispatchAtMs = atMs
        return true
    }

    fun shouldDispatchNormal(atMs: Long = nowMs()): Boolean {
        if (lastDispatchedFaultCode == null && atMs - lastFaultDispatchAtMs < FAULT_OBSERVATION_INTERVAL_MS) {
            return false
        }
        lastDispatchedFaultCode = null
        lastFaultDispatchAtMs = atMs
        return true
    }

    fun readFaultLog(
        boardId: String,
        phase: BoardPhase,
        activeBoardId: String?,
        linkIntegrity: LinkIntegrity,
        lastTelemetryAtMs: Long?,
        speedKmh: Double?,
        session: BoardSession?,
        transport: BoardTransport?,
        isCurrentSession: (BoardSession) -> Boolean,
        sendPayload: (ByteArray, BoardSession) -> Unit,
        onSuccess: (String) -> Unit,
        onError: (String, String) -> Unit,
    ) {
        if (phase != BoardPhase.Connected || activeBoardId != boardId || session == null || transport == null) {
            onError("VESC_FAULT_LOG_BOARD_NOT_CONNECTED", "Matching Board must be connected")
            return
        }
        if (linkIntegrity != LinkIntegrity.Trusted) {
            onError(
                "VESC_FAULT_LOG_LINK_NOT_TRUSTED",
                "Trusted board link required before reading controller fault log",
            )
            return
        }
        val now = nowMs()
        val telemetryAgeMs = lastTelemetryAtMs?.let { now - it }
        if (
            telemetryAgeMs == null ||
            telemetryAgeMs !in 0..MANUAL_FAULT_LOG_MAX_TELEMETRY_AGE_MS ||
            speedKmh == null ||
            !speedKmh.isFinite() ||
            abs(speedKmh) > MANUAL_FAULT_LOG_MAX_SPEED_KMH
        ) {
            onError("VESC_FAULT_LOG_BOARD_MOVING", "Stop the Board before reading controller fault log")
            return
        }
        if (reader != null) {
            onError("VESC_FAULT_LOG_BUSY", "Controller fault log read already in progress")
            return
        }
        val nextReader = VescFaultLogReader(now, onSuccess, onError)
        reader = nextReader
        sendPayload(buildFaultsTerminalCommand(transport), session)
        scheduleTick(session, isCurrentSession)
    }

    fun onPrintPayload(body: ByteArray, atMs: Long = nowMs()) {
        reader?.onPrintChunk(body, atMs)
    }

    fun cancelRead() {
        tickHandle?.cancel()
        tickHandle = null
        reader?.cancel()
        reader = null
    }

    private fun scheduleTick(session: BoardSession, isCurrentSession: (BoardSession) -> Boolean) {
        tickHandle?.cancel()
        tickHandle = scheduler.postDelayedForSession(
            session,
            VescFaultLogReader.TICK_MS,
            isCurrentSession,
        ) {
            tickHandle = null
            val active = reader ?: return@postDelayedForSession
            if (!active.poll(nowMs())) {
                scheduleTick(session, isCurrentSession)
                return@postDelayedForSession
            }
            reader = null
        }
    }

    companion object {
        const val FAULT_CODE_UNKNOWN = -1
        const val FAULT_OBSERVATION_INTERVAL_MS = 1_000L
        const val MANUAL_FAULT_LOG_MAX_SPEED_KMH = 1.0
        const val MANUAL_FAULT_LOG_MAX_TELEMETRY_AGE_MS = 3_000L
    }
}
