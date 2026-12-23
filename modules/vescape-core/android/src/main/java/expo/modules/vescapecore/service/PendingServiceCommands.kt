package expo.modules.vescapecore.service

import androidx.annotation.AnyThread

@AnyThread
internal class PendingServiceCommands {
    private val lock = Any()
    private var pendingGpsStart = false
    private var pendingRideTogetherUrl: String? = null
    private var lookAroundRequested = false

    fun setPendingGpsStart(pending: Boolean) = synchronized(lock) {
        pendingGpsStart = pending
    }

    fun isPendingGpsStart(): Boolean = synchronized(lock) {
        pendingGpsStart
    }

    fun claimPendingGpsStart(): Boolean = synchronized(lock) {
        pendingGpsStart.also { pendingGpsStart = false }
    }

    fun setPendingRideTogetherUrl(url: String?) = synchronized(lock) {
        pendingRideTogetherUrl = url
    }

    fun claimPendingRideTogetherUrl(): String? = synchronized(lock) {
        pendingRideTogetherUrl.also { pendingRideTogetherUrl = null }
    }

    fun setLookAroundRequested(requested: Boolean) = synchronized(lock) {
        lookAroundRequested = requested
    }

    fun isLookAroundRequested(): Boolean = synchronized(lock) {
        lookAroundRequested
    }
}
