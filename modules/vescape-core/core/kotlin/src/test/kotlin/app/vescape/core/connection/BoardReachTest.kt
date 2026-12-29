package app.vescape.core.connection

import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/connection/BoardReachTests.swift */
class BoardReachTest {
  private val scheduler = TestScheduler()
  private val published = mutableListOf<BoardsInReach>()
  private val reach = BoardReach(scheduler, scheduler::currentTimeMs, published::add)
  private val a = LinkedBoard("A", "AA:01")
  private val b = LinkedBoard("B", "BB:02")
  private val c = LinkedBoard("C", "CC:03")
  private val virtual = LinkedBoard("V", "vb:v", announcesOnce = true)

  @Test
  fun `a linked Board is in reach until 30 s after its last advertisement`() {
    reach.setBoards(listOf(a), "A")
    reach.seen("aa:01", -60)
    reach.seen("ff:09", -40)
    scheduler.advance(20_000)
    reach.seen("AA:01", -70)

    scheduler.advance(REACH_EXPIRY_MS - 1)
    assertEquals(BoardsInReach(listOf("A")), reach.current)
    scheduler.advance(1)
    assertEquals(BoardsInReach(), reach.current)
    assertEquals(0, scheduler.pendingCount)
  }

  @Test
  fun `advertisements and signal changes publish nothing`() {
    reach.setBoards(listOf(a), "A")
    repeat(100) {
      reach.seen("AA:01", -90 + it % 40)
      scheduler.advance(1_000)
    }
    assertEquals(listOf(BoardsInReach(listOf("A"))), published)
  }

  @Test
  fun `the strongest other Board is offered and kept while it stays in reach`() {
    reach.setBoards(listOf(a, b, c), "A")
    reach.seen("BB:02", -80)
    scheduler.advance(200)
    reach.seen("CC:03", -50)
    assertEquals(null, reach.current.switchBoardId)
    scheduler.advance(SWITCH_CHOICE_MS - 200)
    assertEquals("C", reach.current.switchBoardId)

    val offered = published.size
    repeat(60) {
      reach.seen("BB:02", if (it % 2 == 0) -30 else -95)
      reach.seen("CC:03", -90)
      scheduler.advance(1_000)
    }
    assertEquals(offered, published.size)

    repeat(30) {
      reach.seen("BB:02", -80)
      scheduler.advance(1_000)
    }
    assertEquals(BoardsInReach(listOf("B"), "B"), reach.current)
  }

  @Test
  fun `no switch is offered while the selected Board is in reach`() {
    reach.setBoards(listOf(a, b), "A")
    reach.seen("BB:02", -40)
    scheduler.advance(SWITCH_CHOICE_MS)
    assertEquals("B", reach.current.switchBoardId)

    reach.seen("AA:01", -90)
    assertEquals(BoardsInReach(listOf("A", "B")), reach.current)

    scheduler.advance(20_000)
    reach.seen("BB:02", -40)
    scheduler.advance(10_000)
    assertEquals(BoardsInReach(listOf("B"), "B"), reach.current)
  }

  @Test
  fun `selecting another Board chooses the offer again`() {
    reach.setBoards(listOf(a, b), "A")
    reach.seen("BB:02", -40)
    scheduler.advance(SWITCH_CHOICE_MS)

    reach.setBoards(listOf(a, b), "B")
    assertEquals(BoardsInReach(listOf("B")), reach.current)
  }

  @Test
  fun `a deleted or relinked Board leaves reach until its new link is seen`() {
    reach.setBoards(listOf(a, b), "A")
    reach.seen("AA:01", -60)
    reach.seen("BB:02", -60)

    reach.setBoards(listOf(a.copy(bleId = "AA:99")), "A")
    assertEquals(BoardsInReach(), reach.current)
    reach.seen("AA:01", -60)
    reach.seen("BB:02", -60)
    assertEquals(BoardsInReach(), reach.current)
    reach.seen("AA:99", -60)
    assertEquals(BoardsInReach(listOf("A")), reach.current)
  }

  @Test
  fun `a Virtual Board stays until it is withdrawn, also without Bluetooth`() {
    reach.setBoards(listOf(a, virtual), "V")
    reach.seen("vb:v", -60)
    reach.seen("AA:01", -60)
    scheduler.advance(10 * 60_000)
    assertEquals(BoardsInReach(listOf("V")), reach.current)

    reach.radioLost()
    assertEquals(BoardsInReach(listOf("V")), reach.current)
    reach.withdrawn("vb:v")
    assertEquals(BoardsInReach(), reach.current)
  }

  @Test
  fun `losing Bluetooth takes every real Board out of reach`() {
    reach.setBoards(listOf(a, b), "A")
    reach.seen("AA:01", -60)
    reach.seen("BB:02", -60)

    reach.radioLost()
    assertEquals(BoardsInReach(), reach.current)
    assertEquals(0, scheduler.pendingCount)
  }
}
