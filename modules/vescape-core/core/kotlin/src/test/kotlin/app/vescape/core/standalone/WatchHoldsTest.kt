package app.vescape.core.standalone

import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/standalone/WatchHoldsTests.swift */
class WatchHoldsTest {
  private val scheduler = TestScheduler()
  private val changes = mutableListOf<String>()
  private val holds = WatchHolds(scheduler, scheduler::currentTimeMs) { boardId ->
    changes += boardId + if (holdOf(boardId) == null) " free" else " held"
  }

  private fun holdOf(boardId: String): WatchHold? = holds.holdOf(boardId)

  private fun status(
    session: String = "s1",
    board: String = "A",
    at: Long = 1L,
    state: WatchSessionState = WatchSessionState.CONNECTED,
  ) = WatchSessionStatus(
    sessionId = session, boardId = board, state = state, recording = true, sinceMs = 0L, updatedAtMs = at,
  )

  @Test
  fun `a hold lasts 90 s from the phone receipt whatever the watch clock says`() {
    holds.received("w", status(at = 9_000_000_000L))
    scheduler.advance(60_000)
    holds.received("w", status(at = 9_000_000_001L))

    scheduler.advance(WATCH_HOLD_TTL_MS - 1)
    assertEquals("s1", holdOf("A")?.status?.sessionId)
    scheduler.advance(1)

    assertNull(holdOf("A"))
    assertEquals(listOf("A held", "A held", "A free"), changes)
    assertEquals(0, scheduler.pendingCount)
  }

  @Test
  fun `a duplicate or older status does not extend the hold`() {
    holds.received("w", status(at = 5))
    scheduler.advance(80_000)
    assertFalse(holds.received("w", status(at = 5)))
    assertFalse(holds.received("w", status(at = 4)))

    scheduler.advance(10_000)
    assertNull(holdOf("A"))
  }

  @Test
  fun `an ended session never holds again`() {
    holds.received("w", status(at = 5))
    holds.received("w", status(at = 1, state = WatchSessionState.ENDED))
    assertNull(holdOf("A"))

    assertFalse(holds.received("w", status(at = 6)))
    assertNull(holdOf("A"))
    assertEquals(listOf("A held", "A free"), changes)
  }

  @Test
  fun `the end of an old session keeps the new one`() {
    holds.received("w", status("s1"))
    holds.received("w", status("s2"))
    holds.received("w", status("s1", at = 9, state = WatchSessionState.ENDED))
    assertFalse(holds.received("w", status("s1", at = 10)))

    assertEquals("s2", holdOf("A")?.status?.sessionId)
  }

  @Test
  fun `a watch that moves to another Board frees the first`() {
    holds.received("w", status("s1", "A"))
    holds.received("w", status("s2", "B"))

    assertEquals(listOf("A held", "A free", "B held"), changes)
  }

  @Test
  fun `two watches hold a Board until the last one lets go`() {
    holds.received("w1", status("s1"))
    scheduler.advance(30_000)
    holds.received("w2", status("s2"))
    assertEquals("w2", holdOf("A")?.sourceId)

    holds.received("w2", status("s2", at = 2, state = WatchSessionState.ENDED))
    assertEquals("w1", holdOf("A")?.sourceId)
    scheduler.advance(60_000)
    assertNull(holdOf("A"))
  }

  @Test
  fun `a replayed status never makes a hold and asks for a live one unless it ended`() {
    assertTrue(holds.replayed("w", status()))
    assertNull(holdOf("A"))

    holds.received("w", status(at = 2))
    assertFalse(holds.replayed("w", status(at = 3)))
    assertFalse(holds.replayed("w", status(state = WatchSessionState.ENDED)))
    assertNull(holdOf("A"))
    assertFalse(holds.replayed("w", status(at = 3)))
  }

  @Test
  fun `a restored hold keeps its first receipt time`() {
    scheduler.advance(200_000)
    holds.restore(
      listOf(
        WatchHold("w1", status("s1", "A"), 150_000L),
        WatchHold("w2", status("s2", "B"), 100_000L),
        WatchHold("w3", status("s3", "C"), 300_000L),
      ),
    )

    assertEquals(listOf("A"), holds.current.map { it.status.boardId })
    scheduler.advance(40_000)
    assertNull(holdOf("A"))
  }
}
