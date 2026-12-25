package app.vescape.wear

import androidx.annotation.MainThread
import app.vescape.core.connection.BoardPhase
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler
import app.vescape.core.standalone.StandaloneRecordingIntent
import app.vescape.core.standalone.TakeoverComplete
import app.vescape.core.standalone.WatchSessionState
import app.vescape.core.standalone.WatchSessionStatus
import app.vescape.core.standalone.YieldRequest
import app.vescape.core.standalone.YieldedReply

internal const val SESSION_STATUS_INTERVAL_MS = 30_000L
internal const val TAKEOVER_COMPLETE_TIMEOUT_MS = 20_000L
internal const val PHONE_CONNECTED_FIRST_MS = 6_000L
internal const val PHONE_CONNECTED_FIRST = "Phone connected first"
internal const val PHONE_DID_NOT_CONNECT = "Phone did not connect"

private const val CANCELLED_REQUEST_LIMIT = 16

internal data class StandaloneNotice(val text: String, val overMirror: Boolean)

@MainThread
internal interface StandaloneHandoverHost {
    fun publish(status: WatchSessionStatus)
    fun sendLive(status: WatchSessionStatus)
    fun reply(nodeId: String, reply: YieldedReply)
    fun cancelPendingConnect(boardId: String)
    fun stopRide(onFinished: (StandaloneFinishSummary?) -> Unit)
    fun syncedClockOffsetMs(): Long?
    fun showNotice(notice: StandaloneNotice?)
    fun showFailure(failure: String)
}

internal data class SentReply(val reply: YieldedReply, val sentElapsedMs: Long) {
    fun at(elapsedMs: Long): YieldedReply =
        reply.copy(watchClockMs = reply.watchClockMs + (elapsedMs - sentElapsedMs).coerceAtLeast(0L))
}

@MainThread
internal interface StandaloneHandoverStore {
    var lastStatus: WatchSessionStatus?
    var lastReply: SentReply?
}

internal fun watchSessionStateFor(phase: BoardPhase): WatchSessionState = when (phase) {
    BoardPhase.Connected, BoardPhase.Stale -> WatchSessionState.CONNECTED
    BoardPhase.Reconnecting, BoardPhase.Rescanning -> WatchSessionState.RECONNECTING
    else -> WatchSessionState.CONNECTING
}

/**
 * TODO(watchOS parity): the watchOS session status and yield arrive with #844.
 */
@MainThread
internal class StandaloneHandover(
    private val scheduler: Scheduler,
    private val nowMs: () -> Long,
    private val elapsedNowMs: () -> Long,
    private val newSessionId: () -> String,
    private val store: StandaloneHandoverStore,
    private val host: StandaloneHandoverHost,
) {
    private class Yield(var nodeId: String, var request: YieldRequest, val boardName: String)

    private var ride: WatchSessionStatus? = null
    private var rideName = ""
    private var tick: Cancellable? = null
    private var yielding: Yield? = null
    private var awaitedRequestId: String? = null
    private var noticeTimer: Cancellable? = null
    private val cancelled = ArrayDeque<String>()

    fun closeStale() {
        if (ride == null) store.lastStatus?.takeIf { it.state != WatchSessionState.ENDED }?.let(::publishEnded)
    }

    fun rideStarted(boardId: String, boardName: String) {
        awaitedRequestId = null
        clearNotice()
        rideName = boardName
        val startedAtMs = nowMs()
        publishRide(
            WatchSessionStatus(
                sessionId = newSessionId(),
                boardId = boardId,
                state = WatchSessionState.CONNECTING,
                recording = false,
                sinceMs = startedAtMs,
                updatedAtMs = startedAtMs,
            ),
        )
    }

    fun rideChanged(phase: BoardPhase, recording: Boolean) {
        val current = ride?.takeIf { it.state != WatchSessionState.YIELDING } ?: return
        val next = current.copy(state = watchSessionStateFor(phase), recording = recording)
        if (next != current) publishRide(next)
    }

    fun rideEnded() {
        val ended = ride ?: return
        ride = null
        tick?.cancel()
        publishEnded(ended)
    }

    fun statusRequested() {
        val current = ride
        if (current != null) host.sendLive(stamped(current).also { ride = it })
        else store.lastStatus?.let(::publishEnded)
    }

    fun yieldRequested(nodeId: String, request: YieldRequest) {
        if (request.requestId in cancelled) return
        store.lastReply?.takeIf { it.reply.requestId == request.requestId }?.let {
            return host.reply(nodeId, it.at(elapsedNowMs()))
        }
        yielding?.takeIf { it.request.boardId == request.boardId }?.let {
            it.nodeId = nodeId
            it.request = request
            return
        }
        host.cancelPendingConnect(request.boardId)
        val current = ride
        if (current == null || current.boardId != request.boardId) return answer(nodeId, request.requestId, null)
        val next = Yield(nodeId, request, rideName)
        yielding = next
        publishRide(current.copy(state = WatchSessionState.YIELDING))
        host.stopRide { summary -> yielded(next, summary) }
    }

    fun takeoverCompleted(message: TakeoverComplete) {
        val current = yielding
        when {
            awaitedRequestId == message.requestId -> {
                awaitedRequestId = null
                clearNotice()
                if (!message.success) host.showFailure(PHONE_DID_NOT_CONNECT)
            }
            !message.success -> cancel(message.requestId)
            current == null && ride?.sessionId == message.sessionId && ride?.state != WatchSessionState.CONNECTED ->
                host.stopRide { showNotice(StandaloneNotice(PHONE_CONNECTED_FIRST, overMirror = true), PHONE_CONNECTED_FIRST_MS) }
        }
    }

    private fun yielded(ended: Yield, summary: StandaloneFinishSummary?) {
        yielding = null
        val requestId = ended.request.requestId
        if (requestId in cancelled) return host.showFailure(PHONE_DID_NOT_CONNECT)
        answer(ended.nodeId, requestId, summary)
        awaitedRequestId = requestId
        showNotice(StandaloneNotice("Phone is taking over ${ended.boardName}", overMirror = false), TAKEOVER_COMPLETE_TIMEOUT_MS) {
            awaitedRequestId = null
            host.showFailure(PHONE_DID_NOT_CONNECT)
        }
    }

    private fun answer(nodeId: String, requestId: String, summary: StandaloneFinishSummary?) {
        val reply = YieldedReply(
            requestId = requestId,
            recordingIntent = summary?.recordingIntent ?: StandaloneRecordingIntent.DEFAULT,
            recordingStartedAtMs = summary?.recordingStartedAtMs,
            openFault = summary?.openFault,
            lastBattery = summary?.lastBattery,
            lastOdometer = summary?.lastOdometer,
            watchClockMs = nowMs(),
            finalBatchId = (summary?.seal as? RideSealResult.Sealed)?.finalBatchId,
            clockOffsetMs = summary?.takeUnless { it.seal == RideSealResult.NothingToSeal }?.clockOffsetMs
                ?: host.syncedClockOffsetMs(),
        )
        store.lastReply = SentReply(reply, elapsedNowMs())
        host.reply(nodeId, reply)
    }

    private fun cancel(requestId: String) {
        if (requestId in cancelled) return
        cancelled.addLast(requestId)
        if (cancelled.size > CANCELLED_REQUEST_LIMIT) cancelled.removeFirst()
    }

    private fun publishRide(status: WatchSessionStatus) {
        val next = stamped(status)
        ride = next
        store.lastStatus = next
        host.publish(next)
        tick?.cancel()
        tick = scheduler.postDelayed(SESSION_STATUS_INTERVAL_MS) { ride?.let(::publishRide) }
    }

    private fun publishEnded(status: WatchSessionStatus) {
        val ended = stamped(status).copy(state = WatchSessionState.ENDED, recording = false)
        store.lastStatus = ended
        host.publish(ended)
    }

    private fun stamped(status: WatchSessionStatus): WatchSessionStatus {
        val lastAtMs = maxOf(status.updatedAtMs, store.lastStatus?.updatedAtMs ?: 0L)
        return status.copy(updatedAtMs = maxOf(nowMs(), lastAtMs + 1))
    }

    private fun showNotice(notice: StandaloneNotice, durationMs: Long, onExpired: () -> Unit = {}) {
        noticeTimer?.cancel()
        host.showNotice(notice)
        noticeTimer = scheduler.postDelayed(durationMs) {
            host.showNotice(null)
            onExpired()
        }
    }

    private fun clearNotice() {
        noticeTimer?.cancel()
        host.showNotice(null)
    }
}
