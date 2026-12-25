package app.vescape.wear

import androidx.annotation.MainThread

/**
 * TODO(watchOS parity): watchOS ride end arrives with #843.
 */
@MainThread
internal class StandaloneRideEnd {
    private val waiters = ArrayList<(StandaloneFinishSummary?) -> Unit>()
    private var summary: StandaloneFinishSummary? = null
    private var sealDone = false
    private var linkReleased = false

    fun whenDone(waiter: (StandaloneFinishSummary?) -> Unit) {
        waiters.add(waiter)
        completeIfDone()
    }

    fun onSealed(result: StandaloneFinishSummary?) {
        summary = result
        sealDone = true
        completeIfDone()
    }

    fun onLinkReleased() {
        linkReleased = true
        completeIfDone()
    }

    private fun completeIfDone() {
        if (!sealDone || !linkReleased) return
        while (waiters.isNotEmpty()) waiters.removeAt(0)(summary)
    }
}
