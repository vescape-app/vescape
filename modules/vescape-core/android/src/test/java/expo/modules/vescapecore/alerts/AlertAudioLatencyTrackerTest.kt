package expo.modules.vescapecore.alerts

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTrackerTests.swift */
class AlertAudioLatencyTrackerTest {
  @Test
  fun summarizesPercentilesCountsAndResets() {
    val tracker = AlertAudioLatencyTracker()
    assertNull(tracker.snapshotAndReset("speaker", 20L))

    for (ms in listOf(5L, 10L, 15L, 20L, 120L)) {
      tracker.recordPlay("arc/geiger.hard", AudioLatencyKind.TICK, AudioLatencyTier.CRITICAL, ms, "ready", "speaker", 20L, true)
    }
    tracker.recordPlay("arc/severity.warning", AudioLatencyKind.BEEP, AudioLatencyTier.CRITICAL, 12L, "ready", "speaker", 20L, true)
    tracker.recordVoiceOverrun("voice/speed", AudioLatencyTier.CRITICAL, overrunMs = 4L, prepMs = 8L, audioRoute = "speaker", outputLatencyMs = 20L, cacheHit = true)
    tracker.recordVoiceOverrun("voice/dutyCycle", AudioLatencyTier.CRITICAL, overrunMs = 130L, prepMs = 210L, audioRoute = "speaker", outputLatencyMs = 20L, cacheHit = false)
    tracker.recordStaleVoiceDrop()

    val summary = tracker.snapshotAndReset("speaker", 20L)
    assertNotNull(summary)
    summary!!
    assertEquals(LatencyBucketSummary(count = 5, p50Ms = 15L, p95Ms = 120L, maxMs = 120L), summary.criticalTick)
    assertEquals(LatencyBucketSummary(count = 1, p50Ms = 12L, p95Ms = 12L, maxMs = 12L), summary.criticalBeep)
    assertEquals(LatencyBucketSummary(count = 2, p50Ms = 4L, p95Ms = 130L, maxMs = 130L), summary.criticalVoiceOverrun)
    assertEquals(1, summary.staleDrops)
    assertEquals(1, summary.criticalCacheHits)
    assertEquals(1, summary.criticalColdDecodes)
    assertEquals("speaker", summary.audioRoute)
    assertEquals(20L, summary.outputLatencyMs)
    assertNull(tracker.snapshotAndReset("speaker", 20L))
  }

  @Test
  fun reportsOutliersAtTierThresholdAndDedupesPerSession() {
    val tracker = AlertAudioLatencyTracker()
    assertNull(tracker.recordPlay("arc/geiger.hard", AudioLatencyKind.TICK, AudioLatencyTier.CRITICAL, 99L, "ready", "bt_a2dp"))
    val first = tracker.recordPlay("arc/geiger.hard", AudioLatencyKind.TICK, AudioLatencyTier.CRITICAL, 100L, "ready", "bt_a2dp")
    assertNotNull(first)
    assertTrue(first!!.reportCriticalToSentry)
    assertNull(tracker.recordPlay("arc/geiger.hard", AudioLatencyKind.TICK, AudioLatencyTier.CRITICAL, 140L, "ready", "bt_a2dp"))

    val secondSoundSameKind = tracker.recordPlay("arc/geiger.soft", AudioLatencyKind.TICK, AudioLatencyTier.CRITICAL, 150L, "ready", "bt_a2dp")
    assertNotNull(secondSoundSameKind)
    assertFalse(secondSoundSameKind!!.reportCriticalToSentry)

    assertNull(tracker.recordPlay("arc/severity.info", AudioLatencyKind.BEEP, AudioLatencyTier.LAZY, 149L, "ready", "bt_a2dp"))
    val lazyOutlier = tracker.recordPlay("arc/severity.info", AudioLatencyKind.BEEP, AudioLatencyTier.LAZY, 150L, "ready", "bt_a2dp")
    assertNotNull(lazyOutlier)
    assertFalse(lazyOutlier!!.reportCriticalToSentry)
  }
}
