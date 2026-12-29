package expo.modules.vescapecore.telemetry.sanitizers

import expo.modules.vescapecore.telemetry.BucketTelemetryPoint
import expo.modules.vescapecore.telemetry.EXCLUSION_REASON_FREE_SPIN
import expo.modules.vescapecore.telemetry.SanitizationResult
import expo.modules.vescapecore.telemetry.sanitizeTelemetrySamples
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/ios/telemetry/FreeSpinTests.swift */
class FreeSpinMetricSanitizerTest {
  private val spinUp = listOf(sample(0, 20.0, 10.0), sample(500, 40.0, 5.0))

  @Test
  fun spinUpOnLittleCurrentIsExcludedFromEverySpeedMetric() {
    val result = sanitize(spinUp)

    assertEquals(listOf(false, true), result.freeSpin())
    val spin = result.samples[1]
    assertTrue(spin.excludedFromAvgSpeed && spin.excludedFromMaxSpeed && spin.excludedFromMaxDuty)
    val range = result.exclusions.single { it.reason == EXCLUSION_REASON_FREE_SPIN }
    assertEquals(500L, range.startMs)
  }

  @Test
  fun theSameClimbWithARiderOnBoardIsKept() {
    val result = sanitize(listOf(sample(0, 20.0, 100.0), sample(500, 40.0, 120.0)))

    assertEquals(listOf(false, false), result.freeSpin())
  }

  @Test
  fun spinUpWhileRidingBackwardsIsExcluded() {
    val result = sanitize(listOf(sample(0, -20.0, -10.0), sample(500, -40.0, -5.0)))

    assertEquals(listOf(false, true), result.freeSpin())
  }

  @Test
  fun samplesTooFarApartAreNotReadAsAClimb() {
    val result = sanitize(listOf(sample(0, 20.0, 5.0), sample(1_600, 45.0, 5.0)))

    assertEquals(listOf(false, false), result.freeSpin())
  }

  @Test
  fun steadySpinningAfterASpinUpStaysExcludedUntilThreeLoadedSamples() {
    val result = sanitize(
      spinUp + listOf(
        sample(1_000, 40.0, 10.0),
        sample(1_500, 40.0, 10.0),
        sample(2_000, 38.0, -60.0),
        sample(2_500, 36.0, -60.0),
        sample(3_000, 34.0, -60.0),
        sample(3_500, 34.0, 10.0),
      ),
    )

    assertEquals(listOf(false, true, true, true, true, true, false, false), result.freeSpin())
  }

  @Test
  fun oneLoadedLookingSampleDoesNotEndTheSpin() {
    val result = sanitize(
      spinUp + listOf(
        sample(1_000, 38.0, -60.0),
        sample(1_500, 38.0, 10.0),
        sample(2_000, 36.0, -60.0),
      ),
    )

    assertEquals(listOf(false, true, true, true, true), result.freeSpin())
  }

  @Test
  fun spinEndsWhenSpeedReturnsToWhereItStarted() {
    val result = sanitize(spinUp + listOf(sample(1_000, 30.0, 0.0), sample(1_500, 24.0, 0.0)))

    assertEquals(listOf(false, true, true, false), result.freeSpin())
  }

  @Test
  fun spinTimesOutAfterTenSecondsWhileTheMotorWorks() {
    val result = sanitize(spinUp + (1..12).map { sample(500L + it * 1_000L, 40.0, 6.0) })

    assertTrue(result.freeSpin().subList(1, 11).all { it })
    assertEquals(listOf(false, false), result.freeSpin().takeLast(2))
  }

  @Test
  fun steadyRidingAfterASpinReleasesTheLatchWellUnderTimeout() {
    val atTwoHz = sanitize(spinUp + (1..6).map { sample(500L + it * 500L, 40.0, 10.0) })
    assertEquals(listOf(false, true, true, true, false, false, false, false), atTwoHz.freeSpin())

    val atTenHz = sanitize(spinUp + (1..25).map { sample(500L + it * 100L, 40.0, 10.0) })
    val firstReleasedAtMs = atTenHz.samples.indices.first { it >= 2 && !atTenHz.samples[it].excludedFromMaxSpeed }
    assertTrue(500L + (firstReleasedAtMs - 1) * 100L <= 2_000L)

    val coastThenSteady = sanitize(
      spinUp +
        (1..6).map { sample(500L + it * 500L, 40.0, 2.0) } +
        (7..10).map { sample(500L + it * 500L, 40.0, 12.0) },
    )
    assertTrue(coastThenSteady.freeSpin().subList(1, 8).all { it })
    assertEquals(listOf(false, false), coastThenSteady.freeSpin().takeLast(2))
  }

  @Test
  fun shortSampleWobbleAt100MsIsNotASpin() {
    val wobble = (0..20).map { i ->
      sample(i * 100L, if (i % 2 == 0) 20.0 else 21.0, 5.0)
    }

    val result = sanitize(wobble)

    assertTrue(result.freeSpin().none { it })
  }

  @Test
  fun wheelHeldAtTheSpeedLimitInTheAirStaysExcludedPastTheTimeout() {
    val result = sanitize(spinUp + (1..30).map { sample(500L + it * 1_000L, 40.0, 1.0) })

    assertTrue(result.freeSpin().drop(1).all { it })
  }

  @Test
  fun aSpinCrossingTwoBatchesStaysExcluded() {
    val first = sanitize(spinUp)
    val second = sanitizeTelemetrySamples(
      listOf(sample(1_000, 40.0, 10.0), sample(1_500, 40.0, 10.0)),
      freeSpinCarry = first.freeSpinCarry,
    )

    assertEquals(listOf(true, true), second.freeSpin())
  }

  @Test
  fun aSpinWindowCrossingAFlushBoundaryIsStillDetected() {
    val first = sanitize(listOf(sample(0, 20.0, 10.0), sample(100, 20.0, 10.0), sample(200, 20.0, 10.0)))
    val second = sanitizeTelemetrySamples(
      listOf(sample(300, 40.0, 5.0), sample(400, 40.0, 1.0)),
      freeSpinCarry = first.freeSpinCarry,
    )

    assertEquals(listOf(false, false, false), first.freeSpin())
    assertEquals(listOf(true, true), second.freeSpin())
  }

  @Test
  fun fullRateAndTwoHzSubsetAgreeOnSharedSamples() {
    val fullRate = (0..90).map { i ->
      val atMs = i * 100L
      when {
        atMs <= 2_000L -> sample(atMs, if (i % 2 == 0) 20.0 else 21.0, 5.0)
        atMs <= 2_500L -> sample(atMs, 20.0 + (atMs - 2_000L) / 500.0 * 20.0, 5.0)
        atMs <= 4_000L -> sample(atMs, 40.0, 1.0)
        else -> sample(atMs, 40.0, 12.0)
      }
    }
    val twoHz = fullRate.filter { it.capturedAtMs % 500L == 0L }

    val fullResult = sanitize(fullRate)
    val twoHzResult = sanitize(twoHz)

    val fullShared = fullRate.indices
      .filter { fullRate[it].capturedAtMs % 500L == 0L }
      .map { fullResult.samples[it].excludedFromMaxSpeed }
    assertTrue(twoHzResult.freeSpin().any { it })
    assertEquals(twoHzResult.freeSpin(), fullShared)
  }

  @Test
  fun boardsAreReadSeparately() {
    val result = sanitize(
      listOf(
        sample(0, 20.0, 10.0, board = "a"),
        sample(250, 0.0, 0.0, board = "b"),
        sample(500, 40.0, 5.0, board = "a"),
        sample(750, 0.0, 0.0, board = "b"),
      ),
    )

    assertEquals(listOf(false, false, true, false), result.freeSpin())
  }

  private fun sanitize(samples: List<BucketTelemetryPoint>) = sanitizeTelemetrySamples(samples)

  private fun SanitizationResult.freeSpin() = samples.map { it.excludedFromMaxSpeed }

  private fun sample(atMs: Long, speedKmh: Double, motorCurrentA: Double, board: String = "board-1") =
    BucketTelemetryPoint(
      capturedAtMs = atMs,
      boardId = board,
      speedCentiKmh = (speedKmh * 100).toInt(),
      batteryVoltageMv = 80_000,
      motorCurrentMa = (motorCurrentA * 1_000).toInt(),
      batteryCurrentMa = 0,
      dutyPermille = 500,
      odometerCm = null,
    )
}
