package app.vescape.core.connection

import androidx.annotation.MainThread
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler

/**
 * @parity /modules/vescape-core/core/swift/connection/RideDropoutGrace.swift `RIDE_DROPOUT_GRACE_MS`
 */
const val RIDE_DROPOUT_GRACE_MS = 120_000L

/**
 * @parity /modules/vescape-core/core/swift/connection/RideDropoutGrace.swift `RideDropoutGrace`
 */
@MainThread
class RideDropoutGrace(
    private val scheduler: Scheduler,
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val onGraceExpired: () -> Unit,
    private val onDemandChanged: () -> Unit,
    private val graceMs: Long = RIDE_DROPOUT_GRACE_MS,
) {
    var linkLostAtMs: Long? = null
        private set
    private var handle: Cancellable? = null

    fun isRidingThroughDropout(atMs: Long = nowMs()): Boolean {
        val lostAt = linkLostAtMs ?: return true
        return atMs - lostAt < graceMs
    }

    fun setLinkLost(lost: Boolean) {
        if (!lost) {
            if (linkLostAtMs == null) return
            handle?.cancel()
            handle = null
            linkLostAtMs = null
            onDemandChanged()
            return
        }
        if (linkLostAtMs != null) return
        linkLostAtMs = nowMs()
        handle?.cancel()
        handle = scheduler.postDelayed(graceMs) {
            handle = null
            onGraceExpired()
            onDemandChanged()
        }
        onDemandChanged()
    }

    fun clear() {
        linkLostAtMs = null
        handle?.cancel()
        handle = null
    }
}
