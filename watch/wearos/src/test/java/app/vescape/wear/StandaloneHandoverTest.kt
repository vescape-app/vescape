package app.vescape.wear

import app.vescape.core.connection.BoardPhase
import app.vescape.core.faults.VescFaultOccurrence
import app.vescape.core.runtime.TestScheduler
import app.vescape.core.standalone.StandaloneRecordingIntent
import app.vescape.core.standalone.TakeoverComplete
import app.vescape.core.standalone.WatchSessionState
import app.vescape.core.standalone.WatchSessionStatus
import app.vescape.core.standalone.YieldRequest
import app.vescape.core.standalone.YieldedReply
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StandaloneHandoverTest {
    private val scheduler = TestScheduler()
    private val host = FakeHost()
    private val store = FakeStore()
    private var sessions = 0
    private var wallJumpMs = 0L
    private var handover = newHandover()

    private fun newHandover() = StandaloneHandover(
        scheduler = scheduler,
        nowMs = { 1_000_000L + wallJumpMs + scheduler.currentTimeMs },
        elapsedNowMs = scheduler::currentTimeMs,
        newSessionId = { "s${++sessions}" },
        store = store,
        host = host,
    )

    private fun startRide(boardId: String = "a") {
        handover.rideStarted(boardId, "Board $boardId")
        handover.rideChanged(BoardPhase.Connected, recording = true)
    }

    private fun finishRide(summary: StandaloneFinishSummary? = summary()) {
        handover.rideEnded()
        host.stops.removeAt(0)(summary)
    }

    private fun yieldFor(requestId: String = "r1", boardId: String = "a") =
        handover.yieldRequested("phone", YieldRequest(requestId = requestId, sessionId = "s1", boardId = boardId))

    private fun complete(requestId: String = "r1", success: Boolean = true) = handover.takeoverCompleted(
        TakeoverComplete(requestId = requestId, sessionId = "s1", boardId = "a", success = success),
    )

    private fun summary(
        seal: RideSealResult = RideSealResult.Sealed("batch"),
        clockOffsetMs: Long = 0L,
    ) = StandaloneFinishSummary(
        seal = seal,
        recordingIntent = StandaloneRecordingIntent.CONTINUE,
        recordingStartedAtMs = 900_000L,
        openFault = VescFaultOccurrence("fault", "a", 9, 950_000L, 990_000L, null, false),
        lastBattery = null,
        lastOdometer = null,
        clockOffsetMs = clockOffsetMs,
    )

    @Test
    fun `a ride is announced on every change and every 30 s until it ends`() {
        handover.rideStarted("a", "Board a")
        handover.rideChanged(BoardPhase.Discovering, recording = false)
        handover.rideChanged(BoardPhase.Connected, recording = true)
        handover.rideChanged(BoardPhase.Stale, recording = true)
        handover.rideChanged(BoardPhase.Reconnecting, recording = true)
        assertEquals(
            listOf(WatchSessionState.CONNECTING, WatchSessionState.CONNECTED, WatchSessionState.RECONNECTING),
            host.published.map { it.state },
        )

        scheduler.advance(SESSION_STATUS_INTERVAL_MS)
        assertEquals(4, host.published.size)
        handover.rideEnded()
        scheduler.advance(SESSION_STATUS_INTERVAL_MS * 3)

        assertEquals(WatchSessionState.ENDED, host.published.last().state)
        assertEquals(5, host.published.size)
        assertEquals(setOf("s1"), host.published.mapTo(HashSet()) { it.sessionId })
        val stamps = host.published.map { it.updatedAtMs }
        assertEquals(stamps.distinct().sorted(), stamps)
    }

    @Test
    fun `a ride cut off with its process is closed on the next start`() {
        startRide()
        handover = newHandover()

        handover.closeStale()
        handover.closeStale()

        assertEquals(WatchSessionState.ENDED, host.published.last().state)
        assertEquals("s1", host.published.last().sessionId)
        assertEquals(3, host.published.size)
    }

    @Test
    fun `a status request is answered live and never stored again while riding`() {
        startRide()
        val stored = host.published.size
        handover.statusRequested()
        assertEquals(listOf(WatchSessionState.CONNECTED), host.live.map { it.state })
        assertEquals(stored, host.published.size)

        handover.rideEnded()
        handover.statusRequested()
        assertEquals(WatchSessionState.ENDED, host.published.last().state)
    }

    @Test
    fun `a yield stops the ride once and answers after it is saved and released`() {
        startRide()
        yieldFor()
        yieldFor()

        assertEquals(WatchSessionState.YIELDING, host.published.last().state)
        assertEquals(1, host.stops.size)
        assertTrue(host.replies.isEmpty())
        finishRide()

        val reply = host.replies.single()
        assertEquals("r1", reply.requestId)
        assertEquals(StandaloneRecordingIntent.CONTINUE, reply.recordingIntent)
        assertEquals("batch", reply.finalBatchId)
        assertEquals("fault", reply.openFault?.id)
        assertEquals(WatchSessionState.ENDED, host.published.last().state)
        assertEquals("Phone is taking over Board a", host.notice?.text)
        complete()
        assertNull(host.notice)
        assertNull(host.failure)
        scheduler.advance(TAKEOVER_COMPLETE_TIMEOUT_MS)
        assertNull(host.failure)
    }

    @Test
    fun `a repeated yield gets the same answer also after a process restart`() {
        startRide()
        yieldFor()
        finishRide()
        handover = newHandover()
        scheduler.advance(5_000)

        yieldFor()

        val (first, second) = host.replies
        assertEquals(first.copy(watchClockMs = second.watchClockMs), second)
        assertEquals(5_000, second.watchClockMs - first.watchClockMs)
        assertTrue(host.stops.isEmpty())
    }

    @Test
    fun `a yield names the clock offset its last batch was saved with`() {
        host.syncedOffsetMs = 7_000L
        startRide()
        yieldFor("r1")
        finishRide(summary(clockOffsetMs = 2_000L))
        startRide()
        yieldFor("r2")
        finishRide(summary(RideSealResult.Failed("disk"), clockOffsetMs = 3_000L))
        startRide()
        yieldFor("r3")
        finishRide(summary(RideSealResult.NothingToSeal, clockOffsetMs = 4_000L))
        yieldFor("r4")

        assertEquals(listOf<Long?>(2_000L, 3_000L, 7_000L, 7_000L), host.replies.map { it.clockOffsetMs })
    }

    @Test
    fun `a watch that never synced and saved nothing leaves the clock offset to the phone`() {
        startRide()
        yieldFor()
        finishRide(summary(RideSealResult.NothingToSeal, clockOffsetMs = 4_000L))

        assertNull(host.replies.single().clockOffsetMs)
    }

    @Test
    fun `a repeated answer stays on its first clock after the watch clock jumps`() {
        startRide()
        yieldFor()
        finishRide()
        wallJumpMs = 3_600_000L
        scheduler.advance(4_000)

        yieldFor()

        val (first, second) = host.replies
        assertEquals(first.copy(watchClockMs = first.watchClockMs + 4_000), second)
    }

    @Test
    fun `a ride that could not be saved still hands over without naming a batch`() {
        startRide()
        yieldFor()
        finishRide(summary(RideSealResult.Failed("disk")))

        assertNull(host.replies.single().finalBatchId)
        assertEquals(StandaloneRecordingIntent.CONTINUE, host.replies.single().recordingIntent)
    }

    @Test
    fun `a yield cancels a Connect that has not started and leaves a ride on another Board alone`() {
        yieldFor()
        assertEquals(listOf("a"), host.cancelledConnects)
        assertEquals(StandaloneRecordingIntent.DEFAULT, host.replies.single().recordingIntent)

        startRide("b")
        yieldFor("r2")
        assertTrue(host.stops.isEmpty())
        assertEquals("r2", host.replies.last().requestId)
        assertEquals(WatchSessionState.CONNECTED, host.published.last().state)
    }

    @Test
    fun `a yield for another Board does not join the one being saved`() {
        startRide()
        yieldFor("r1", "a")
        yieldFor("r2", "b")
        assertEquals("r2", host.replies.single().requestId)
        assertNull(host.replies.single().openFault)

        finishRide()
        assertEquals("r1", host.replies.last().requestId)
        assertEquals("fault", host.replies.last().openFault?.id)
    }

    @Test
    fun `without a completion the watch offers Connect again after 20 s`() {
        startRide()
        yieldFor()
        finishRide()

        scheduler.advance(TAKEOVER_COMPLETE_TIMEOUT_MS - 1)
        assertNull(host.failure)
        scheduler.advance(1)

        assertNull(host.notice)
        assertEquals(PHONE_DID_NOT_CONNECT, host.failure)
    }

    @Test
    fun `a takeover the phone gave up offers Connect at once and its late yield is ignored`() {
        startRide()
        yieldFor()
        finishRide()
        complete(success = false)
        assertNull(host.notice)
        assertEquals(PHONE_DID_NOT_CONNECT, host.failure)

        startRide()
        complete(requestId = "r2", success = false)
        yieldFor("r2")
        assertTrue(host.stops.isEmpty())
    }

    @Test
    fun `a takeover cancelled while the ride is being saved leaves the watch free`() {
        startRide()
        yieldFor()
        complete(success = false)
        finishRide()

        assertTrue(host.replies.isEmpty())
        assertNull(host.notice)
        assertEquals(PHONE_DID_NOT_CONNECT, host.failure)
    }

    @Test
    fun `a watch still connecting says when the phone connected first`() {
        handover.rideStarted("a", "Board a")
        complete(requestId = "phone")
        assertEquals(1, host.stops.size)
        finishRide()

        assertEquals(StandaloneNotice(PHONE_CONNECTED_FIRST, overMirror = true), host.notice)
        assertNull(host.failure)
        scheduler.advance(PHONE_CONNECTED_FIRST_MS)
        assertNull(host.notice)
    }

    @Test
    fun `a completion for another session or a connected ride ends nothing`() {
        startRide()
        complete(requestId = "phone")
        handover.rideEnded()
        handover.rideStarted("a", "Board a")
        complete(requestId = "phone")

        assertTrue(host.stops.isEmpty())
    }

    @Test
    fun `a cancelled Connect is not started when its intent arrives`() {
        val pending = PendingConnect()
        val first = pending.request("a")
        pending.cancel("b")
        assertEquals("a", pending.take(first))
        assertNull(pending.take(first))

        val second = pending.request("a")
        pending.cancel("a")
        assertNull(pending.take(second))
        val stale = pending.request("a")
        val latest = pending.request("b")
        assertNull(pending.take(stale))
        assertEquals("b", pending.take(latest))
    }

    private class FakeStore : StandaloneHandoverStore {
        override var lastStatus: WatchSessionStatus? = null
        override var lastReply: SentReply? = null
    }

    private class FakeHost : StandaloneHandoverHost {
        val published = ArrayList<WatchSessionStatus>()
        val live = ArrayList<WatchSessionStatus>()
        val replies = ArrayList<YieldedReply>()
        val stops = ArrayList<(StandaloneFinishSummary?) -> Unit>()
        val cancelledConnects = ArrayList<String>()
        var notice: StandaloneNotice? = null
        var failure: String? = null
        var syncedOffsetMs: Long? = null

        override fun publish(status: WatchSessionStatus) { published += status }
        override fun sendLive(status: WatchSessionStatus) { live += status }
        override fun reply(nodeId: String, reply: YieldedReply) { replies += reply }
        override fun cancelPendingConnect(boardId: String) { cancelledConnects += boardId }
        override fun stopRide(onFinished: (StandaloneFinishSummary?) -> Unit) { stops += onFinished }
        override fun syncedClockOffsetMs(): Long? = syncedOffsetMs
        override fun showNotice(notice: StandaloneNotice?) { this.notice = notice }
        override fun showFailure(failure: String) { this.failure = failure }
    }
}
