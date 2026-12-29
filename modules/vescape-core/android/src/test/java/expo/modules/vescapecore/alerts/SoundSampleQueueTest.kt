package expo.modules.vescapecore.alerts

import org.junit.Assert.assertEquals
import org.junit.Test

class SoundSampleQueueTest {
  @Test
  fun repeatedPendingPlaysDeduplicateToLatestCallback() {
    var clockMs = 1_000L
    val queue = SoundSampleQueue(maxAgeMs = 500L, nowMs = { clockMs })
    val played = mutableListOf<String>()
    val dropped = mutableListOf<String>()
    queue.enqueue(1, onDrop = { dropped += "first" }) { played += "first" }
    queue.enqueue(1, onDrop = { dropped += "second" }) { played += "second" }
    queue.enqueue(1, onDrop = { dropped += "third" }) { played += "third" }

    queue.complete(1, success = true)

    assertEquals(listOf("third"), played)
    assertEquals(listOf("first", "second"), dropped)
  }

  @Test
  fun expiredPendingPlayIsDroppedOnComplete() {
    var clockMs = 1_000L
    val queue = SoundSampleQueue(maxAgeMs = 500L, nowMs = { clockMs })
    val played = mutableListOf<String>()
    val dropped = mutableListOf<String>()
    queue.enqueue(1, onDrop = { dropped += "stale" }) { played += "stale" }

    clockMs += 501L
    queue.complete(1, success = true)

    assertEquals(emptyList<String>(), played)
    assertEquals(listOf("stale"), dropped)
  }

  @Test
  fun takePendingDropsExpiredEntriesAndKeepsFreshOnes() {
    var clockMs = 1_000L
    val queue = SoundSampleQueue(maxAgeMs = 500L, nowMs = { clockMs })
    val played = mutableListOf<String>()
    val dropped = mutableListOf<String>()
    queue.enqueue(1, onDrop = { dropped += "old" }) { played += "old" }
    clockMs += 400L
    queue.enqueue(2, onDrop = { dropped += "fresh" }) { played += "fresh" }
    clockMs += 200L

    queue.takePending().forEach { it() }

    assertEquals(listOf("fresh"), played)
    assertEquals(listOf("old"), dropped)
  }
}
