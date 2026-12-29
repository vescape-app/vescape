package expo.modules.vescapecore.connection

import android.os.SystemClock
import androidx.annotation.AnyThread
import androidx.annotation.MainThread

private const val QUOTA_WINDOW_MS = 30_000L
private const val STARTS_OPEN_TO_PRESENCE = 3

/** @platform-diff iOS has no scan start quota, so its presence scan never waits for other scans. */
@MainThread
internal class ScanBudget {
    private val startsAtMs = ArrayDeque<Long>()
    private val discoveries = mutableSetOf<Any>()

    var onDiscoveriesChanged: (() -> Unit)? = null

    val discoveryActive: Boolean get() = discoveries.isNotEmpty()

    @AnyThread
    @Synchronized
    fun recordStart() {
        val nowMs = SystemClock.elapsedRealtime()
        dropOldStarts(nowMs)
        startsAtMs.addLast(nowMs)
    }

    @Synchronized
    fun presenceDelayMs(): Long {
        val nowMs = SystemClock.elapsedRealtime()
        dropOldStarts(nowMs)
        if (startsAtMs.size < STARTS_OPEN_TO_PRESENCE) return 0L
        return startsAtMs[startsAtMs.size - STARTS_OPEN_TO_PRESENCE] + QUOTA_WINDOW_MS - nowMs
    }

    @AnyThread
    private fun dropOldStarts(nowMs: Long) {
        while (startsAtMs.isNotEmpty() && nowMs - startsAtMs.first() >= QUOTA_WINDOW_MS) startsAtMs.removeFirst()
    }

    fun discoveryStarted(owner: Any) {
        recordStart()
        if (discoveries.add(owner)) onDiscoveriesChanged?.invoke()
    }

    fun discoveryStopped(owner: Any) {
        if (discoveries.remove(owner)) onDiscoveriesChanged?.invoke()
    }

    companion object {
        val shared = ScanBudget()
    }
}
