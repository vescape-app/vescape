package expo.modules.vescapecore.connection

/**
 * @parity /modules/vescape-core/ios/connection/BoardLinkCues.swift `BoardLinkCue`
 */
internal enum class BoardLinkCue(val appCue: String) {
    ON("on"),
    OFF("off"),
    READY("ready"),
}

/**
 * @parity /modules/vescape-core/ios/connection/BoardLinkCues.swift `BoardLinkCues`
 */
internal class BoardLinkCues {
    private var toldUp = false
    private var lastEngaged = false
    private var silentLoss = false
    private var parkedOffUsed = false

    var parkedOffDueAtMs: Long? = null
        private set

    fun ready(): BoardLinkCue? {
        parkedOffDueAtMs = null
        if (toldUp) return null
        toldUp = true
        silentLoss = false
        return BoardLinkCue.ON
    }

    fun lost(nowMs: Long): BoardLinkCue? {
        if (!toldUp) return null
        if (lastEngaged) {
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

    fun sample(engaged: Boolean): BoardLinkCue? {
        lastEngaged = engaged
        if (!engaged) return null
        parkedOffUsed = false
        if (!toldUp || !silentLoss) return null
        silentLoss = false
        return BoardLinkCue.READY
    }

    fun reset() {
        toldUp = false
        lastEngaged = false
        silentLoss = false
        parkedOffUsed = false
        parkedOffDueAtMs = null
    }

    private fun toldDown(): BoardLinkCue {
        toldUp = false
        silentLoss = false
        return BoardLinkCue.OFF
    }

    companion object {
        /** @parity /modules/vescape-core/ios/connection/BoardLinkCues.swift `parkedOffDelayMs` */
        const val PARKED_OFF_DELAY_MS = 30_000L
    }
}
