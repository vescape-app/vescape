package expo.modules.vescapecore.telemetry

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.ZoneId
import expo.modules.vescapecore.database.TelemetryMinuteBucketEntity

class ProfileStatsRepositoryTest {
  private val utc = ZoneId.of("UTC")

  @Test
  fun returnsEmptyStatsForNoBuckets() {
    val result = computeProfileStatsForBuckets(emptyList(), emptyList(), month = null, zoneId = utc)

    assertNull(result["distanceM"])
    assertEquals(0, result["rideCount"])
    assertEquals(0L, result["rideTimeMs"])
    assertEquals(0.0, result["topSpeedKmh"])
    assertEquals(0.0, result["avgSpeedKmh"])
    assertNull(result["longestRideM"])
    assertNull(result["batteryUsedWh"])
    assertNull(result["batteryRegenWh"])
  }

  @Test
  fun aggregatesTotalStatsFromBoardBucketsOnly() {
    val buckets = listOf(
      bucket(start = 1_714_521_600_000L, end = 1_714_521_660_000L, firstOdo = 100_000L, lastOdo = 112_000L, maxSpeed = 2_500, avgSpeed = 1_000, avgSpeedSamples = null, avgSpeedSum = null, used = 1_500L, regen = 100L),
      bucket(start = 1_714_521_660_001L, end = 1_714_521_720_000L, firstOdo = 112_000L, lastOdo = 120_000L, maxSpeed = 3_500, avgSpeed = 2_000, avgSpeedSamples = null, avgSpeedSum = null, used = 2_500L, regen = 300L),
    )

    val result = computeProfileStatsForBuckets(buckets, emptyList(), month = null, zoneId = utc)

    assertEquals(200.0, result["distanceM"] as Double, 0.0001)
    assertEquals(1, result["rideCount"])
    assertEquals(120_000L, result["rideTimeMs"])
    assertEquals(35.0, result["topSpeedKmh"] as Double, 0.0001)
    assertEquals(15.0, result["avgSpeedKmh"] as Double, 0.01)
    assertEquals(200.0, result["longestRideM"] as Double, 0.0001)
    assertEquals(4.0, result["batteryUsedWh"] as Double, 0.0001)
    assertEquals(0.4, result["batteryRegenWh"] as Double, 0.0001)
  }

  @Test
  fun avgSpeedUsesPrecomputedCutoffAwareSamplesWhenAvailable() {
    val buckets = listOf(
      bucket(start = 1_714_521_600_000L, end = 1_714_521_660_000L, firstOdo = 0L, lastOdo = 10_000L, avgSpeed = 400, avgSpeedSamples = 0, avgSpeedSum = 0L),
      bucket(start = 1_714_521_660_001L, end = 1_714_521_720_000L, firstOdo = 10_000L, lastOdo = 20_000L, avgSpeed = 1_000, avgSpeedSamples = 2, avgSpeedSum = 3_000L),
    )

    val result = computeProfileStatsForBuckets(buckets, emptyList(), month = null, zoneId = utc)

    assertEquals(15.0, result["avgSpeedKmh"] as Double, 0.0001)
  }

  @Test
  fun splitsSessionsByGapAndFiltersByCalendarMonth() {
    val may = ProfileStatsMonth(year = 2024, month = 5)
    val buckets = listOf(
      bucket(start = 1_714_521_600_000L, end = 1_714_521_660_000L, firstOdo = 0L, lastOdo = 10_000L),
      bucket(start = 1_714_524_060_000L, end = 1_714_524_120_000L, firstOdo = 10_000L, lastOdo = 15_000L),
      bucket(start = 1_717_459_200_000L, end = 1_717_459_260_000L, firstOdo = 0L, lastOdo = 9_000L),
    )

    val mayStats = computeProfileStatsForBuckets(buckets, emptyList(), month = may, zoneId = utc)
    val months = computeProfileStatMonthsForBuckets(buckets, emptyList(), zoneId = utc)

    assertEquals(2, mayStats["rideCount"])
    assertEquals(150.0, mayStats["distanceM"] as Double, 0.0001)
    assertEquals(listOf(ProfileStatsMonth(2024, 6), ProfileStatsMonth(2024, 5)), months)
  }

  @Test
  fun hidesSessionsWithNoMovingSamples() {
    val buckets = listOf(
      bucket(start = 1_714_521_600_000L, end = 1_714_521_660_000L, firstOdo = 0L, lastOdo = 0L, avgSpeedSamples = 0, avgSpeedSum = 0L),
    )

    val result = computeProfileStatsForBuckets(buckets, emptyList(), month = null, zoneId = utc)

    assertEquals(0, result["rideCount"])
    assertEquals(0L, result["rideTimeMs"])
    assertEquals(emptyList<ProfileStatsMonth>(), computeProfileStatMonthsForBuckets(buckets, emptyList(), zoneId = utc))
  }

  @Test
  fun rideTimeUsesMovingWindowNotWallClock() {
    val buckets = listOf(
      bucket(start = 1_714_521_600_000L, end = 1_714_521_660_000L, firstOdo = 0L, lastOdo = 5_000L, avgSpeedSamples = 1, firstMoving = 1_714_521_630_000L, lastMoving = 1_714_521_660_000L),
      bucket(start = 1_714_521_660_001L, end = 1_714_521_720_000L, firstOdo = 5_000L, lastOdo = 6_000L, avgSpeedSamples = 0, avgSpeedSum = 0L),
    )

    val result = computeProfileStatsForBuckets(buckets, emptyList(), month = null, zoneId = utc)

    assertEquals(1, result["rideCount"])
    assertEquals(30_000L, result["rideTimeMs"])
  }

  @Test
  fun ridesSplitOnlyWhenTheStopExceedsTheRideSplitGap() {
    val start = 1_714_521_600_000L
    val buckets = listOf(
      bucket(start = start, end = start + 60_000L, firstOdo = 0L, lastOdo = 10_000L),
      bucket(start = start + 756_000L, end = start + 816_000L, firstOdo = 10_000L, lastOdo = 20_000L),
    )

    val default = computeProfileStatsForBuckets(buckets, emptyList(), month = null, zoneId = utc)
    val tightened = computeProfileStatsForBuckets(
      buckets,
      emptyList(),
      month = null,
      zoneId = utc,
      gapMs = 5 * 60_000L,
    )

    assertEquals(1, default["rideCount"])
    assertEquals(2, tightened["rideCount"])
  }

  @Test
  fun rideAggregateOwnsStableRoutePreviewPoints() {
    val start = 1_714_521_600_000L
    val sessions = groupRideSessions(
      buckets = listOf(
        bucket(start, start + 60_000L, 0L, 1_000L, latitudeE7 = 520_000_000, longitudeE7 = 180_000_000),
        bucket(start + 60_001L, start + 120_000L, 1_000L, 2_000L, latitudeE7 = 521_000_000, longitudeE7 = 181_000_000),
      ),
      markers = emptyList(),
      gapMs = DEFAULT_RIDE_SPLIT_GAP_MINUTES * 60_000L,
    )

    assertEquals(1, sessions.size)
    assertEquals(listOf(RideRoutePoint(52.0, 18.0), RideRoutePoint(52.1, 18.1)), sessions.single().routePoints)
  }

  /** @parity /modules/vescape-core/ios/telemetry/RideHistoryGroupingTests.swift `testRecordingMonthsIncludeContinuingRideStartButExcludeOtherHistory` */
  @Test fun recordingMonthsIncludeContinuingRideStartButExcludeOtherHistory() {
    val boundary = java.time.Instant.parse("2026-01-01T00:00:00Z").toEpochMilli()
    val sessions = groupRideSessions(
      listOf(
        bucket(boundary - 90L * 86_400_000, boundary - 90L * 86_400_000 + 10_000, 0, 100),
        bucket(boundary - 60_000, boundary - 30_000, 0, 100),
        bucket(boundary + 30_000, boundary + 60_000, 100, 200),
        bucket(boundary + 120_000, boundary + 150_000, 0, 100).copy(boardId = "other"),
        bucket(boundary + 10_000_000, boundary + 10_010_000, 0, 100),
      ), emptyList(), DEFAULT_RIDE_SPLIT_GAP_MINUTES * 60_000L,
    )
    assertEquals(
      setOf(ProfileStatsMonth(2025, 12), ProfileStatsMonth(2026, 1)),
      recordingMonthsForSessions(sessions, "board-1", boundary - 100L * 86_400_000, boundary + 90_000, utc).toSet(),
    )
    assertEquals(
      listOf(ProfileStatsMonth(2025, 12)),
      recordingMonthsForSessions(sessions, "board-1", boundary, boundary + 90_000, ZoneId.of("America/Los_Angeles")),
    )
    assertEquals(emptyList<ProfileStatsMonth>(), recordingMonthsForSessions(sessions, "missing", boundary, boundary + 90_000, utc))
    assertEquals(emptyList<ProfileStatsMonth>(), recordingMonthsForSessions(sessions, "board-1", boundary + 500_000, boundary + 600_000, utc))
  }

  /** @parity /modules/vescape-core/ios/telemetry/RideHistoryGroupingTests.swift `testRebuiltMonthsCoverTheWindowsAndTheRidesTheyTouch` */
  @Test fun rebuiltMonthsCoverTheWindowsAndTheRidesTheyTouch() {
    val boundary = java.time.Instant.parse("2026-01-01T00:00:00Z").toEpochMilli()
    val day = 86_400_000L
    val sessions = groupRideSessions(
      listOf(
        bucket(boundary - 90 * day, boundary - 90 * day + 10_000, 0, 100),
        bucket(boundary - 60_000, boundary - 30_000, 0, 100),
        bucket(boundary + 30_000, boundary + 60_000, 100, 200),
      ), emptyList(), DEFAULT_RIDE_SPLIT_GAP_MINUTES * 60_000L,
    )
    fun months(vararg windows: RideSummariesWindow) = rebuiltMonthsForSessions(sessions, windows.toList(), utc).toSet()
    val december = ProfileStatsMonth(2025, 12)
    val january = ProfileStatsMonth(2026, 1)
    assertEquals(setOf(december, january), months(RideSummariesWindow(boundary, boundary + 60_000)))
    assertEquals(setOf(january), months(RideSummariesWindow(boundary + 5 * day, boundary + 5 * day + 60_000)))
    assertEquals(setOf(december), months(RideSummariesWindow(boundary - 5 * day, boundary - 5 * day + 60_000)))
    assertEquals(
      setOf(ProfileStatsMonth(2025, 10), january),
      months(RideSummariesWindow(boundary - 90 * day, boundary - 90 * day + 60_000), RideSummariesWindow(boundary + 5 * day, boundary + 6 * day)),
    )
  }

  private fun bucket(
    start: Long,
    end: Long,
    firstOdo: Long?,
    lastOdo: Long?,
    maxSpeed: Int = 1_000,
    avgSpeed: Int = 1_000,
    avgSpeedSamples: Int? = 1,
    avgSpeedSum: Long? = avgSpeed.toLong(),
    used: Long = 0L,
    regen: Long = 0L,
    firstMoving: Long? = null,
    lastMoving: Long? = null,
    latitudeE7: Int? = null,
    longitudeE7: Int? = null,
  ) = TelemetryMinuteBucketEntity(
    bucketStartMs = start - (start % TELEMETRY_BUCKET_SIZE_MS),
    boardId = "board-1",
    sampleCount = 1,
    firstSampleAtMs = start,
    lastSampleAtMs = end,
    sumAbsSpeedCentiKmh = avgSpeed.toLong(),
    movingSpeedSampleCount = avgSpeedSamples,
    sumMovingAbsSpeedCentiKmh = avgSpeedSum,
    maxAbsSpeedCentiKmh = maxSpeed,
    minBatteryVoltageMv = 50_000,
    maxMotorCurrentAbsMa = 0,
    maxBatteryCurrentAbsMa = 0,
    batteryUsedWhMilli = used,
    batteryRegenWhMilli = regen,
    maxDutyAbsPermille = 0,
    firstOdometerCm = firstOdo,
    lastOdometerCm = lastOdo,
    gpsPointCount = 0,
    preciseGpsPointCount = 0,
    gpsDistanceCm = 999_999L,
    maxGpsSpeedCentiMps = 9_999,
    firstMovingAtMs = firstMoving,
    lastMovingAtMs = lastMoving,
    firstLatitudeE7 = latitudeE7,
    firstLongitudeE7 = longitudeE7,
  )
}
