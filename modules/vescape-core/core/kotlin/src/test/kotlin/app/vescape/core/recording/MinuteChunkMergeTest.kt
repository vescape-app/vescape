package app.vescape.core.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/recording/MinuteChunkMergeTests.swift */
class MinuteChunkMergeTest {
  private fun sample(atMs: Long, speed: Long) =
    TelemetrySample(atMs, atMs / 2, null, 0, List(TELEMETRY_CHUNK_VALUE_COLUMNS) { speed })

  private fun fix(atMs: Long, latitudeE7: Int = 520_000_000) = RideTrackFix(atMs, latitudeE7, 210_000_000, 500, null, null, null)

  @Test fun telemetryIsSortedAndTheStoredSampleWinsATie() {
    val stored = listOf(sample(1_000, 1), sample(3_000, 1))
    val incoming = listOf(sample(4_000, 2), sample(3_000, 2), sample(2_000, 2), sample(2_000, 3))
    val merged = mergeTelemetrySamples(stored, incoming)
    assertEquals(listOf(1_000L to 1L, 2_000L to 2L, 3_000L to 1L, 4_000L to 2L), merged.map { it.capturedAtMs to it.values[0] })
    assertSame(merged, mergeTelemetrySamples(merged, incoming))
  }

  @Test fun phoneFixesWinWithinFiveSecondsAndWatchFixesFillGaps() {
    val phone = listOf(fix(0), fix(10_000))
    val watch = listOf(fix(21_000, 2), fix(4_999, 2), fix(5_000, 2), fix(10_000, 2), fix(15_000, 2), fix(15_001, 2))
    assertEquals(listOf(0L, 10_000L, 15_001L, 21_000L), mergeRideTrackFixes(phone, watch).map { it.fixAtMs })
    assertEquals(520_000_000, mergeRideTrackFixes(phone, watch).single { it.fixAtMs == 10_000L }.latitudeE7)
  }

  @Test fun repeatedAndSupersetMergesKeepEveryDecision() {
    val phone = listOf(fix(0), fix(1_000))
    val watch = (0L..30_000L step 500).map { fix(it, 2) }
    val merged = mergeRideTrackFixes(phone, watch)
    assertEquals(48, merged.count { it.latitudeE7 == 2 })
    assertSame(merged, mergeRideTrackFixes(merged, watch))
    assertSame(merged, mergeRideTrackFixes(merged, watch.reversed()))

    val partial = mergeRideTrackFixes(phone, watch.take(20))
    assertEquals(merged, mergeRideTrackFixes(partial, watch))
  }

  @Test fun unionKeepsFixesInsideThePhoneWindowAndTheStoredFixWinsATie() {
    val stored = listOf(fix(0), fix(10_000))
    val incoming = listOf(fix(12_000, 2), fix(10_000, 2), fix(1_000, 2))
    val union = unionRideTrackFixes(stored, incoming)
    assertEquals(listOf(fix(0), fix(1_000, 2), fix(10_000), fix(12_000, 2)), union)
    assertSame(union, unionRideTrackFixes(union, incoming))
    assertEquals(union.map { it.fixAtMs }, unionRideTrackFixes(incoming, stored).map { it.fixAtMs })
  }

  @Test fun emptySidesPassThrough() {
    assertEquals(listOf(fix(1), fix(2)), mergeRideTrackFixes(emptyList(), listOf(fix(2), fix(1))))
    assertEquals(listOf(fix(1)), mergeRideTrackFixes(listOf(fix(1)), emptyList()))
  }
}
