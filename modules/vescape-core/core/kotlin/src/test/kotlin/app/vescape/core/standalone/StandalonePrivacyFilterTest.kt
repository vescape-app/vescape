package app.vescape.core.standalone

import app.vescape.core.location.PrivacyZone
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TELEMETRY_CHUNK_VALUE_COLUMNS
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TelemetrySample
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/standalone/StandalonePrivacyFilterTests.swift */
class StandalonePrivacyFilterTest {
  private val zone = PrivacyZone(520_000_000, 210_000_000, 200)

  private fun fix(atMs: Long, latitudeE7: Int) = RideTrackFix(atMs, latitudeE7, 210_000_000, null, null, null, null)

  private fun StandalonePrivacyFilter.kept(vararg atMs: Long) = atMs.filter {
    keeps(TelemetrySample(it, 0, null, TELEMETRY_FLAG_KEYFRAME, List(TELEMETRY_CHUNK_VALUE_COLUMNS) { null }))
  }

  @Test
  fun `a sample follows its nearest fix within fifteen seconds and a tie hides it`() {
    val filter = StandalonePrivacyFilter(
      listOf(fix(140_000, 530_000_000), fix(100_000, 520_000_000), fix(120_000, 530_000_000), fix(150_000, 520_000_000)),
      listOf(zone),
    )
    assertEquals(
      listOf(84_999L, 110_001L, 144_999L, 165_001L),
      filter.kept(84_999, 85_000, 100_000, 110_000, 110_001, 144_999, 145_000, 165_000, 165_001),
    )
  }

  @Test
  fun `samples without a hidden fix stay`() {
    assertTrue(StandalonePrivacyFilter(emptyList(), listOf(zone)).kept(100_000).isNotEmpty())
    assertTrue(StandalonePrivacyFilter(listOf(fix(100_000, 530_000_000)), listOf(zone)).kept(100_000).isNotEmpty())
  }
}
