package expo.modules.vescapecore.connection

import expo.modules.vescapecore.service.PendingStart
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.Scheduler
import app.vescape.core.runtime.postDelayedForSession

// @parity /modules/vescape-core/ios/connection/BoardSessionController.swift
internal class ConnectionCoordinator(
    private val scheduler: Scheduler,
    private val isCurrentSession: (BoardSession) -> Boolean,
) {
    var pendingConnect: PendingStart? = null
        private set

    var connectAttempt: Int = 0
        private set

    fun reset() {
        pendingConnect = null
        connectAttempt = 0
    }

    fun resetAttempts() {
        connectAttempt = 0
    }

    fun clearPending() {
        pendingConnect = null
    }

    fun markConnectStarting(start: PendingStart): Int {
        pendingConnect = start
        connectAttempt += 1
        return connectAttempt
    }

    fun resolvePending(): PendingStart? {
        val start = pendingConnect ?: return null
        pendingConnect = null
        return start
    }

    fun retryStatus133Once(
        status: Int?,
        wasConnecting: PendingStart,
        session: BoardSession?,
        retryDelayMs: Long,
        restart: (PendingStart) -> Unit,
    ): Boolean {
        if (status != 133 || connectAttempt >= 2) return false
        if (session == null) return true
        scheduler.postDelayedForSession(session, retryDelayMs, isCurrentSession) {
            if (pendingConnect == wasConnecting) restart(wasConnecting)
        }
        return true
    }
}
