package app.vescape.core.connection

import androidx.annotation.MainThread
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardLinkCues.swift `BoardLinkCue`
 */
enum class BoardLinkCue(val appCue: String) {
    ON("on"),
    OFF("off"),
    READY("ready"),
}

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardLinkCues.swift `BoardLinkCues`
 */
class BoardLinkCues {
    private var toldUp = false
    private var lastEngagedAtMs: Long? = null
    private var silentLoss = false
    private var parkedOffUsed = false

    var parkedOffDueAtMs: Long? = null
        private set

    fun ready(): BoardLinkCue? {
        parkedOffDueAtMs = null
        if (toldUp) return null
        toldUp = true
        silentLoss = parkedOffUsed
        return if (parkedOffUsed) null else BoardLinkCue.ON
    }

    fun lost(nowMs: Long): BoardLinkCue? {
        if (!toldUp) return null
        if (lastEngagedAtMs?.let { nowMs - it < RECENTLY_ENGAGED_MS } == true) {
            parkedOffDueAtMs = null
            return toldDown()
        }
        silentLoss = true
        if (!parkedOffUsed && parkedOffDueAtMs == null) parkedOffDueAtMs = nowMs + PARKED_OFF_DELAY_MS
        return null
    }

    fun parkedOffDue(nowMs: Long): BoardLinkCue? {
        val dueAtMs = parkedOffDueAtMs ?: return null
        if (nowMs < dueAtMs) return null
        parkedOffDueAtMs = null
        parkedOffUsed = true
        return toldDown()
    }

    fun sample(engaged: Boolean, nowMs: Long): BoardLinkCue? {
        if (!engaged) return null
        lastEngagedAtMs = nowMs
        parkedOffUsed = false
        if (!toldUp || !silentLoss) return null
        silentLoss = false
        return BoardLinkCue.READY
    }

    fun failed(): BoardLinkCue? {
        parkedOffDueAtMs = null
        return if (toldUp && !parkedOffUsed) toldDown() else null
    }

    private fun toldDown(): BoardLinkCue {
        toldUp = false
        silentLoss = false
        return BoardLinkCue.OFF
    }

    companion object {
        /** @parity /modules/vescape-core/core/swift/connection/BoardLinkCues.swift `parkedOffDelayMs` */
        const val PARKED_OFF_DELAY_MS = 30_000L

        /** @parity /modules/vescape-core/core/swift/connection/BoardLinkCues.swift `recentlyEngagedMs` */
        const val RECENTLY_ENGAGED_MS = 30_000L
    }
}

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardLinkCues.swift `BoardLinkCueController`
 */
@MainThread
class BoardLinkCueController(
    private val scheduler: Scheduler,
    private val elapsedMs: () -> Long,
    private val onCue: (BoardLinkCue) -> Unit,
) {
    private var cues = BoardLinkCues()
    private var parkedOffHandle: Cancellable? = null

    fun ready() = update { it.ready() }

    fun lost() = update { it.lost(elapsedMs()) }

    fun sample(engaged: Boolean) = update { it.sample(engaged, elapsedMs()) }

    fun failed() = update { it.failed() }

    fun reset() {
        cues = BoardLinkCues()
        scheduleParkedOff()
    }

    private fun update(decide: (BoardLinkCues) -> BoardLinkCue?) {
        val dueAtMs = cues.parkedOffDueAtMs
        val cue = decide(cues)
        if (cues.parkedOffDueAtMs != dueAtMs) scheduleParkedOff()
        cue?.let(onCue)
    }

    private fun scheduleParkedOff() {
        parkedOffHandle?.cancel()
        parkedOffHandle = null
        val dueAtMs = cues.parkedOffDueAtMs ?: return
        parkedOffHandle = scheduler.postDelayed(maxOf(0L, dueAtMs - elapsedMs())) {
            parkedOffHandle = null
            update { it.parkedOffDue(elapsedMs()) }
            if (parkedOffHandle == null) scheduleParkedOff()
        }
    }
}
