package app.vescape.core.standalone

import app.vescape.core.faults.VescFaultOccurrence
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/standalone/WatchTakeoverTests.swift */
class WatchTakeoverTest {
  private val scheduler = TestScheduler()
  private val log = mutableListOf<String>()
  private var linkedBoardId: String? = null
  private var canScan = true
  private var requests = 0
  private var adopted: YieldedReply? = null
  private var finishAdoption: (() -> Unit)? = null

  private val host = object : WatchTakeoverHost {
    override fun isLinked(boardId: String) = linkedBoardId == boardId
    override fun requestStatus(sourceId: String) { log += "status? $sourceId" }
    override fun sendYield(sourceId: String, request: YieldRequest) {
      log += "yield $sourceId ${request.requestId} ${request.sessionId} ${request.boardId}"
    }
    override fun sendComplete(sourceId: String, message: TakeoverComplete) {
      log += "complete $sourceId ${message.requestId} ${message.sessionId} ${message.reason ?: "ok"}"
    }
    override fun adopt(boardId: String, reply: YieldedReply, onAdopted: () -> Unit) {
      log += "adopt $boardId"
      adopted = reply
      finishAdoption = onAdopted
    }
    override fun startScan(boardId: String): Boolean {
      log += "scan $boardId"
      return canScan
    }
    override fun connect(boardId: String, recordingIntent: StandaloneRecordingIntent) {
      log += "connect $boardId ${recordingIntent.wire}"
    }
    override fun unanswered(boardId: String) { log += "unanswered $boardId" }
    override fun holdChanged(boardId: String, held: Boolean) { log += if (held) "held $boardId" else "free $boardId" }
    override fun holdsStored(holds: List<WatchHold>) = Unit
    override fun sessionChanged(session: WatchSession?) = Unit
  }

  private val takeover = WatchTakeover(scheduler, scheduler::currentTimeMs, { "r${++requests}" }, host)

  private fun status(
    session: String = "s1",
    board: String = "A",
    at: Long = 1L,
    state: WatchSessionState = WatchSessionState.CONNECTED,
  ) = WatchSessionStatus(
    sessionId = session, boardId = board, state = state, recording = true, sinceMs = 0L, updatedAtMs = at,
  )

  private fun reply(id: String = "r1") = YieldedReply(
    requestId = id,
    recordingIntent = StandaloneRecordingIntent.CONTINUE,
    watchClockMs = 1_000L,
    openFault = VescFaultOccurrence("f", "A", 9, 400L, 900L, null, false),
  )

  private fun taken(): MutableList<String> = log.toMutableList().also { log.clear() }

  private fun requested() {
    takeover.received("w", status())
    assertEquals(WatchTakeoverStart.STARTED, takeover.takeOver("A"))
    log.clear()
  }

  @Test
  fun `a takeover adopts the watch ride before it scans and connects`() {
    takeover.received("w", status())
    takeover.takeOver("A")
    assertEquals(listOf("held A", "yield w r1 s1 A"), taken())
    assertEquals(WatchSession("A", WatchSessionState.CONNECTED, recording = true, takingOver = true), takeover.session)

    takeover.replied("w", reply(), phoneNowMs = 6_000L)
    assertEquals(listOf("held A", "adopt A"), taken())
    assertEquals(5_400L, adopted?.openFault?.occurredAtMs)
    takeover.boardNearby("A")
    assertEquals(emptyList<String>(), taken())

    finishAdoption?.invoke()
    assertEquals("A", takeover.scanningBoardId)
    takeover.boardNearby("B")
    takeover.boardNearby("A")
    assertEquals(listOf("scan A", "connect A continue", "free A"), taken())
    assertNull(takeover.session)

    takeover.phoneConnected("A")
    assertEquals(listOf("complete w r1 s1 ok"), taken())
    assertEquals(0, scheduler.pendingCount)
  }

  @Test
  fun `a known clock offset is used instead of the estimate`() {
    requested()
    takeover.replied("w", reply().copy(clockOffsetMs = 100L), phoneNowMs = 6_000L)
    assertEquals(500L, adopted?.openFault?.occurredAtMs)
  }

  @Test
  fun `the Board stays held when the end of the watch ride arrives before the reply`() {
    requested()
    takeover.received("w", status(at = 2, state = WatchSessionState.ENDED))

    assertTrue(takeover.isHeld("A"))
    assertEquals(listOf("held A"), taken())
  }

  @Test
  fun `a repeated tap and a repeated reply change nothing`() {
    requested()
    assertEquals(WatchTakeoverStart.RUNNING, takeover.takeOver("A"))
    takeover.replied("w", reply(), 0L)
    takeover.replied("w", reply(), 0L)
    assertEquals(listOf("held A", "adopt A"), taken())

    finishAdoption?.invoke()
    takeover.boardNearby("A")
    log.clear()
    assertEquals(WatchTakeoverStart.RUNNING, takeover.takeOver("A"))
    assertEquals(emptyList<String>(), taken())
  }

  @Test
  fun `a reply from another watch or for another request is ignored`() {
    requested()
    takeover.replied("other", reply(), 0L)
    takeover.replied("w", reply("r9"), 0L)

    assertEquals(emptyList<String>(), taken())
  }

  @Test
  fun `the request is repeated with one id and then reported unanswered`() {
    requested()
    scheduler.advance(YIELD_TIMEOUT_MS - 1)
    assertEquals(List(2) { "yield w r1 s1 A" }, taken())
    scheduler.advance(1)

    assertEquals(listOf("held A", "unanswered A"), taken())
    assertEquals(false, takeover.session?.takingOver)
    takeover.replied("w", reply(), 0L)
    takeover.replied("w", reply(), 0L)
    assertEquals(listOf("complete w r1 s1 timed_out"), taken())
  }

  @Test
  fun `an unreachable watch is reported at once but a lost repeat is not`() {
    requested()
    takeover.yieldNotSent("r1")
    assertEquals(listOf("held A", "unanswered A"), taken())

    takeover.takeOver("A")
    scheduler.advance(YIELD_RESEND_MS)
    log.clear()
    takeover.yieldNotSent("r2")
    takeover.yieldNotSent("r1")
    assertEquals(emptyList<String>(), taken())
  }

  @Test
  fun `a watch ride that ended without a reply is taken over with the phone settings`() {
    requested()
    takeover.received("w", status(at = 2, state = WatchSessionState.ENDED))
    log.clear()
    scheduler.advance(YIELD_TIMEOUT_MS)
    scheduler.advance(TAKEOVER_SCAN_MS)

    assertEquals(listOf("scan A", "connect A default", "free A"), taken().drop(2))
  }

  @Test
  fun `the Board is connected after the scan time and at once without a scan`() {
    requested()
    takeover.replied("w", reply(), 0L)
    finishAdoption?.invoke()
    scheduler.advance(TAKEOVER_SCAN_MS - 1)
    assertEquals(listOf("held A", "adopt A", "scan A"), taken())
    scheduler.advance(1)
    assertEquals(listOf("connect A continue", "free A"), taken())

    canScan = false
    takeover.received("w", status("s2"))
    assertEquals(WatchTakeoverStart.STARTED, takeover.takeOver("A"))
    log.clear()
    takeover.replied("w", reply("r2"), 0L)
    finishAdoption?.invoke()
    assertEquals(listOf("held A", "adopt A", "scan A", "connect A continue", "free A"), taken())
  }

  @Test
  fun `a cancelled takeover tells the watch and ignores what follows`() {
    requested()
    takeover.replied("w", reply(), 0L)
    log.clear()

    assertEquals("A", takeover.cancel())
    assertEquals(listOf("free A", "complete w r1 s1 cancelled"), taken())
    finishAdoption?.invoke()
    assertNull(takeover.cancel())
    assertEquals(emptyList<String>(), taken())
  }

  @Test
  fun `a phone session that ends before it connects tells the watch`() {
    requested()
    takeover.replied("w", reply(), 0L)
    finishAdoption?.invoke()
    takeover.boardNearby("A")
    log.clear()

    takeover.phoneSessionEnded("A")
    takeover.phoneSessionEnded("A")
    assertEquals(listOf("complete w r1 s1 not_connected"), taken())
  }

  @Test
  fun `only a held Board can be taken over and one at a time`() {
    assertEquals(WatchTakeoverStart.NOT_HELD, takeover.takeOver("A"))
    takeover.received("w1", status("s1", "A"))
    takeover.received("w2", status("s2", "B"))
    takeover.takeOver("A")

    assertEquals(WatchTakeoverStart.BUSY, takeover.takeOver("B"))
  }

  @Test
  fun `a phone that connects first tells the watch and keeps no hold`() {
    takeover.received("w", status(state = WatchSessionState.CONNECTING))
    linkedBoardId = "A"
    log.clear()
    takeover.phoneConnected("A")
    assertEquals(listOf("free A", "complete w r1 s1 ok"), taken())

    takeover.received("w", status(at = 2, state = WatchSessionState.RECONNECTING))
    takeover.received("w", status(at = 3, state = WatchSessionState.CONNECTED))
    assertEquals(listOf("complete w r2 s1 ok"), taken())
    assertFalse(takeover.isHeld("A"))
  }

  @Test
  fun `a stored status only asks the watch for a live one`() {
    takeover.replayed("w", status())
    assertEquals(listOf("status? w"), taken())
    assertFalse(takeover.isHeld("A"))
  }

  @Test
  fun `the hold expiry is announced once and a hold is announced on every status`() {
    takeover.received("w", status(at = 1))
    takeover.received("w", status(at = 2))
    scheduler.advance(WATCH_HOLD_TTL_MS)

    assertEquals(listOf("held A", "held A", "free A"), taken())
  }

  @Test
  fun `the shown watch session prefers the selected Board`() {
    takeover.received("w1", status("s1", "A"))
    scheduler.advance(1)
    takeover.received("w2", status("s2", "B"))
    assertEquals("B", takeover.session?.boardId)
    takeover.selectedBoardId = "A"
    assertEquals("A", takeover.session?.boardId)
  }
}
