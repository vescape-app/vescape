package app.vescape.core.faults

import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultOccurrenceTrackerTests.swift
 */
class VescFaultOccurrenceTrackerTest {
  private class FakeStore : VescFaultStore {
    val rows = LinkedHashMap<String, VescFaultOccurrence>()

    override suspend fun getForBoard(boardId: String) =
      rows.values.filter { it.boardId == boardId }.sortedByDescending { it.occurredAtMs }

    override suspend fun getAll() = rows.values.toList()

    var openLiveFailsOnce = false

    var afterOpenLive: (suspend () -> Unit)? = null
    var afterWrite: (suspend () -> Unit)? = null

    override suspend fun openLive(boardId: String): VescFaultOccurrence? {
      if (openLiveFailsOnce) {
        openLiveFailsOnce = false
        error("store read failed")
      }
      val open = rows.values
        .filter { it.boardId == boardId && it.clearedAtMs == null }
        .maxByOrNull { it.occurredAtMs }
      afterOpenLive.also { afterOpenLive = null }?.invoke()
      return open
    }

    var writesFail = false
    var failNextWriteOnly = false
    var writes = 0

    override suspend fun upsert(occurrence: VescFaultOccurrence) {
      if (failNextWriteOnly) {
        failNextWriteOnly = false
        error("store write failed")
      }
      if (writesFail) error("store write failed")
      writes += 1
      val existing = rows[occurrence.id]
      rows[occurrence.id] = existing?.copy(
        lastObservedAtMs = occurrence.lastObservedAtMs,
        clearedAtMs = occurrence.clearedAtMs,
      ) ?: occurrence
      afterWrite.also { afterWrite = null }?.invoke()
    }

    override suspend fun setDismissed(id: String, dismissed: Boolean): Boolean {
      val row = rows[id] ?: return false
      rows[id] = row.copy(dismissed = dismissed)
      return true
    }
  }

  private val store = FakeStore()
  private var clock = 1_000L
  private var ids = 0
  private val readErrors = mutableListOf<String>()
  private val tracker = VescFaultOccurrenceTracker(
    store = store,
    now = { clock },
    newId = { "id-${++ids}" },
    onReadError = { op, _ -> readErrors += op },
  )

  private fun faults() = store.rows.values.toList()

  private fun <T> runSync(block: suspend () -> T): T {
    var result: Result<T>? = null
    block.startCoroutine(
      Continuation(EmptyCoroutineContext) { outcome -> result = outcome },
    )
    return checkNotNull(result).getOrThrow()
  }

  @Test
  fun oneActivationCreatesOneOccurrenceWithAnObservedTime() = runSync {
    val opened = mutableListOf<VescFaultOccurrence>()
    tracker.onOccurrenceOpened = { opened += it }

    tracker.onActiveFault("board", 9)

    val fault = faults().single()
    assertEquals(9, fault.code)
    assertEquals(1_000L, fault.occurredAtMs)
    assertNull(fault.clearedAtMs)
    assertTrue(!fault.dismissed)
    assertEquals(listOf(fault), opened)
  }

  @Test
  fun repeatedFramesForTheSameCodeStayOneOccurrence() = runSync {
    tracker.onActiveFault("board", 9)
    repeat(50) {
      clock += 30
      tracker.onActiveFault("board", 9)
    }

    val fault = faults().single()
    assertTrue(fault.lastObservedAtMs > fault.occurredAtMs)
    assertNull(fault.clearedAtMs)
  }

  @Test
  fun normalFrameClosesTheOpenOccurrence() = runSync {
    tracker.onActiveFault("board", 9)
    clock = 5_000
    tracker.onFaultCleared("board")

    assertEquals(5_000L, faults().single().clearedAtMs)
  }

  @Test
  fun directCodeChangeClosesOldAndOpensNew() = runSync {
    tracker.onActiveFault("board", 9)
    clock = 4_000
    tracker.onActiveFault("board", 6)

    val all = faults()
    assertEquals(2, all.size)
    assertNotEquals(all[0].id, all[1].id)
    assertEquals(4_000L, all[0].clearedAtMs)
    assertEquals(6, all[1].code)
    assertNull(all[1].clearedAtMs)
  }

  @Test
  fun restartMidFaultAdoptsOpenOccurrenceAndRetriesFailedHydration() = runSync {
    tracker.onActiveFault("board", 9)

    val restarted = VescFaultOccurrenceTracker(
      store = store,
      now = { clock },
      newId = { "id-${++ids}" },
      onReadError = { op, _ -> readErrors += op },
    )
    store.openLiveFailsOnce = true
    clock = 8_000
    restarted.onActiveFault("board", 9)
    assertEquals(1, faults().size)
    assertEquals(listOf("vesc_fault_open_read"), readErrors)

    clock = 9_000
    restarted.onActiveFault("board", 9)
    assertEquals(1, faults().size)
    assertEquals("id-1", faults().single().id)
    assertEquals(9_000L, faults().single().lastObservedAtMs)
  }

  @Test
  fun collectionOffStopsNewOccurrencesButKeepsEvidenceDismissible() = runSync {
    tracker.onActiveFault("board", 9)
    val existing = faults().single().id

    tracker.collectionEnabled = false
    clock = 6_000
    tracker.onActiveFault("board", 6)
    tracker.onFaultCleared("board")

    assertEquals(1, faults().size)
    assertNull(faults().single().clearedAtMs)

    tracker.setDismissed(existing, true)
    assertTrue(faults().single().dismissed)
  }

  @Test
  fun failedCloseOnCodeChangeDoesNotOpenReplacement() = runSync {
    tracker.onActiveFault("board", 9)

    store.failNextWriteOnly = true
    clock = 5_000
    runCatching { tracker.onActiveFault("board", 6) }

    assertEquals(1, faults().size)
    assertEquals(9, faults().single().code)
    assertNull(faults().single().clearedAtMs)

    clock = 6_000
    tracker.onActiveFault("board", 6)
    val all = faults()
    assertEquals(2, all.size)
    assertEquals(6_000L, all.first { it.code == 9 }.clearedAtMs)
    assertNull(all.first { it.code == 6 }.clearedAtMs)
  }

  @Test
  fun refreshReadsTheFaultAnIngestStoredOrClosed() = runSync {
    tracker.onActiveFault("board", 9)
    val first = faults().single()
    store.rows[first.id] = first.copy(clearedAtMs = 2_000)
    tracker.refresh("board")

    clock = 3_000
    tracker.onActiveFault("board", 9)
    assertEquals(2, faults().size)
    assertEquals(2_000L, store.rows.getValue(first.id).clearedAtMs)

    val ingested = first.copy(id = "watch", boardId = "other", occurredAtMs = 2_500, lastObservedAtMs = 2_500)
    tracker.onFaultCleared("other")
    store.rows[ingested.id] = ingested
    tracker.refresh("other")
    clock = 4_000
    tracker.onActiveFault("other", 9)
    assertEquals(listOf("watch"), faults().filter { it.boardId == "other" }.map { it.id })
  }

  private fun watchFault(code: Int, occurredAtMs: Long) = VescFaultOccurrence("watch", "board", code, occurredAtMs, occurredAtMs, null, false)

  @Test
  fun refreshKeepsAnOngoingFaultWhenAnIngestStoredANewerOne() = runSync {
    tracker.onActiveFault("board", 9)
    store.rows["watch"] = watchFault(6, 2_000)
    tracker.refresh("board")

    clock = 3_000
    tracker.onActiveFault("board", 9)
    assertEquals(listOf("id-1", "watch"), faults().map { it.id })
    assertEquals(3_000L, store.rows.getValue("id-1").lastObservedAtMs)
    assertNull(store.rows.getValue("watch").clearedAtMs)
    assertEquals("id-1", tracker.openFaultId("board"))

    tracker.collectionEnabled = false
    assertNull(tracker.openFaultId("board"))
  }

  @Test
  fun refreshDuringHydrationDiscardsTheStaleRead() = runSync {
    store.rows["watch"] = watchFault(9, 500)
    store.afterOpenLive = {
      store.rows["watch"] = watchFault(9, 500).copy(clearedAtMs = 600)
      tracker.refresh("board")
    }

    tracker.onActiveFault("board", 9)
    assertEquals(600L, store.rows.getValue("watch").clearedAtMs)
    assertEquals("id-1", tracker.openFaultId("board"))
  }

  @Test
  fun anOccurrenceIsOwnedWhileItsFirstWriteRunsAndAClearDropsOnlyItsOwn() = runSync {
    var ownedDuringWrite: String? = null
    store.afterWrite = { ownedDuringWrite = tracker.openFaultId("board") }
    tracker.onActiveFault("board", 9)
    assertEquals("id-1", ownedDuringWrite)

    clock = 2_000
    store.afterWrite = {
      store.rows["watch"] = watchFault(6, 1_900)
      tracker.refresh("board")
      tracker.onActiveFault("board", 6)
    }
    tracker.onFaultCleared("board")
    assertEquals(2_000L, store.rows.getValue("id-1").clearedAtMs)
    assertEquals("watch", tracker.openFaultId("board"))
  }

  private fun watchFault(code: Int = 9, clearedAtMs: Long? = null) = VescFaultOccurrence(
    id = "watch",
    boardId = "board",
    code = code,
    occurredAtMs = 500L,
    lastObservedAtMs = 900L,
    clearedAtMs = clearedAtMs,
    dismissed = false,
  )

  @Test
  fun anAdoptedWatchFaultContinuesAsOneOccurrence() = runSync {
    tracker.adopt(watchFault())
    assertEquals("watch", tracker.openFaultId("board"))

    clock = 3_000L
    tracker.onActiveFault("board", 9)
    store.upsert(watchFault().copy(lastObservedAtMs = 3_000L))
    tracker.refresh("board")
    clock = 5_000L
    tracker.onActiveFault("board", 9)

    val fault = faults().single()
    assertEquals("watch", fault.id)
    assertEquals(5_000L, fault.lastObservedAtMs)
    assertNull(fault.clearedAtMs)

    clock = 6_000L
    tracker.onFaultCleared("board")
    assertEquals(6_000L, faults().single().clearedAtMs)
  }

  @Test
  fun anAdoptedFaultClosesTheFaultThePhoneStillHeldOpen() = runSync {
    tracker.onActiveFault("board", 9)
    clock = 8_000L
    tracker.adopt(watchFault(code = 4))

    assertEquals(listOf(1_000L, null), faults().map { it.clearedAtMs })
    assertEquals("watch", tracker.openFaultId("board"))
  }

  @Test
  fun anAdoptedFaultThatIsAlreadyClosedIsNotReopened() = runSync {
    tracker.adopt(watchFault(clearedAtMs = 950L))
    assertNull(tracker.openFaultId("board"))

    tracker.onActiveFault("board", 9)
    assertEquals(listOf("watch", "id-1"), faults().map { it.id })
  }

  @Test
  fun aDisabledCollectionAdoptsNothing() = runSync {
    tracker.collectionEnabled = false
    tracker.adopt(watchFault())
    assertTrue(faults().isEmpty())
  }
}
