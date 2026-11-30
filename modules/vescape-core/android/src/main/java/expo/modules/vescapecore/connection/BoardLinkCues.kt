package expo.modules.vescapecore.connection

import expo.modules.vescapecore.alerts.BoardLinkCue

/**
 * @parity /modules/vescape-core/ios/connection/BoardLinkCues.swift `BoardLinkCues`
 */
internal class BoardLinkCues {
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
        /** @parity /modules/vescape-core/ios/connection/BoardLinkCues.swift `parkedOffDelayMs` */
        const val PARKED_OFF_DELAY_MS = 30_000L

        /** @parity /modules/vescape-core/ios/connection/BoardLinkCues.swift `recentlyEngagedMs` */
        const val RECENTLY_ENGAGED_MS = 30_000L
    }
}
