package expo.modules.vescapecore.telemetry.sanitizers

import expo.modules.vescapecore.telemetry.BucketTelemetryPoint
import expo.modules.vescapecore.telemetry.EXCLUSION_REASON_FREE_SPIN
import expo.modules.vescapecore.telemetry.UNKNOWN_TELEMETRY_BOARD_ID
import kotlin.math.abs

/**
 * @parity /modules/vescape-core/ios/telemetry/MetricSanitizer.swift `FreeSpinState`
 */
internal class FreeSpinMetricSanitizer(carry: FreeSpinCarry) : MetricSampleSanitizer {
  private val boards = carry.boards.toMutableMap()

  val carry: FreeSpinCarry get() = FreeSpinCarry(boards.toMap())

  override fun sanitize(point: BucketTelemetryPoint): MetricSanitizerOutput {
    val (state, freeSpin) = (boards[point.boardId] ?: FreeSpinState()).advance(point)
    boards[point.boardId] = state
    if (!freeSpin) return MetricSanitizerOutput()

    return MetricSanitizerOutput(
      excludedFromAvgSpeed = true,
      excludedFromMaxSpeed = true,
      excludedFromMaxDuty = true,
      exclusions = listOf(
        MetricExclusionSample(
          capturedAtMs = point.capturedAtMs,
          boardId = point.boardId ?: UNKNOWN_TELEMETRY_BOARD_ID,
          reason = EXCLUSION_REASON_FREE_SPIN,
        ),
      ),
    )
  }
}

internal data class FreeSpinCarry(val boards: Map<String?, FreeSpinState> = emptyMap())

internal data class FreeSpinState(
  val recent: List<BucketTelemetryPoint> = emptyList(),
  val latch: FreeSpinLatch? = null,
) {
  val previous: BucketTelemetryPoint? get() = recent.lastOrNull()
}

internal data class FreeSpinSteadySample(
  val atMs: Long,
  val currentA: Double,
)

internal data class FreeSpinLatch(
  val startedAtMs: Long,
  val speedBeforeCentiKmh: Int,
  val loadedStreak: Int = 0,
  val steadySamples: List<FreeSpinSteadySample> = emptyList(),
)

private const val LOADED_EFFORT_A_PER_KMH_S = 6.5
private const val SPIN_MIN_ACCEL_KMH_S = 10.0
private const val SPIN_EFFORT_RATIO = 0.35
private const val LOADED_EFFORT_RATIO = 0.7
private const val LOADED_MIN_ACCEL_KMH_S = 2.0
private const val LOADED_STREAK_TO_RELEASE = 3
private const val RETURN_MARGIN_CENTI_KMH = 500
/** @parity /modules/vescape-core/ios/telemetry/MetricSanitizer.swift `FREE_SPIN_MAX_CARRY_GAP_MS` */
internal const val FREE_SPIN_MAX_CARRY_GAP_MS = 10_000L
private const val STUCK_CURRENT_A = 5.0
private const val STEADY_WINDOW_MS = 1_000L
private const val STEADY_MIN_CURRENT_A = 8.0
private const val PAIR_MIN_GAP_MS = 300L
private const val PAIR_MAX_GAP_MS = 1_500L

internal fun FreeSpinState.advance(point: BucketTelemetryPoint): Pair<FreeSpinState, Boolean> {
  val anchor = recent.lastOrNull { point.capturedAtMs - it.capturedAtMs >= PAIR_MIN_GAP_MS }
  val pair = anchor?.let { SamplePair.of(it, point) }
  val nextRecent = appendRecent(recent, point)
  latch?.let { latch ->
    val streak = if (pair?.loaded == true) latch.loadedStreak + 1 else 0
    val steadySamples = nextSteadySamples(latch.steadySamples, pair, point)
    val steadyRiding = isSteadyRiding(steadySamples)
    val returned = abs(point.speedCentiKmh) <= latch.speedBeforeCentiKmh + RETURN_MARGIN_CENTI_KMH
    val stuck = pair != null && abs(pair.currentA) < STUCK_CURRENT_A
    val timedOut = point.capturedAtMs - latch.startedAtMs > FREE_SPIN_MAX_CARRY_GAP_MS && !stuck
    if (!returned && streak < LOADED_STREAK_TO_RELEASE && !steadyRiding && !timedOut) {
      return FreeSpinState(nextRecent, latch.copy(loadedStreak = streak, steadySamples = steadySamples)) to true
    }
  }
  if (anchor != null && pair?.spinUp == true) {
    return FreeSpinState(nextRecent, FreeSpinLatch(point.capturedAtMs, abs(anchor.speedCentiKmh))) to true
  }
  return FreeSpinState(nextRecent) to false
}

private fun appendRecent(
  recent: List<BucketTelemetryPoint>,
  point: BucketTelemetryPoint,
): List<BucketTelemetryPoint> {
  val updated = recent + point
  val cutoffMs = point.capturedAtMs - PAIR_MIN_GAP_MS
  val newestAtOrBeforeCutoff = updated.indexOfLast { it.capturedAtMs <= cutoffMs }
  val startIndex = if (newestAtOrBeforeCutoff > 0) newestAtOrBeforeCutoff else 0
  return updated.drop(startIndex).filter { point.capturedAtMs - it.capturedAtMs in 0L..PAIR_MAX_GAP_MS }
}

private fun nextSteadySamples(
  previous: List<FreeSpinSteadySample>,
  pair: SamplePair?,
  point: BucketTelemetryPoint,
): List<FreeSpinSteadySample> {
  if (pair == null || abs(pair.accelKmhS) >= LOADED_MIN_ACCEL_KMH_S) return emptyList()
  val sample = FreeSpinSteadySample(point.capturedAtMs, abs(point.motorCurrentMa) / 1_000.0)
  val base = if (previous.isNotEmpty() && point.capturedAtMs < previous.last().atMs) emptyList() else previous
  val updated = base + sample
  var startIndex = 0
  while (updated.size - startIndex >= 2 && point.capturedAtMs - updated[startIndex + 1].atMs >= STEADY_WINDOW_MS) {
    startIndex++
  }
  return if (startIndex == 0) updated else updated.drop(startIndex)
}

private fun isSteadyRiding(samples: List<FreeSpinSteadySample>): Boolean {
  if (samples.size < 2) return false
  val spanMs = samples.last().atMs - samples.first().atMs
  if (spanMs < STEADY_WINDOW_MS) return false
  var area = 0.0
  for (i in 1 until samples.size) {
    val dt = samples[i].atMs - samples[i - 1].atMs
    area += (samples[i - 1].currentA + samples[i].currentA) / 2.0 * dt
  }
  return area / spanMs >= STEADY_MIN_CURRENT_A
}

/** @parity /modules/vescape-core/ios/telemetry/MetricSanitizer.swift `freeSpinSettles` */
internal fun freeSpinSettles(previous: BucketTelemetryPoint, point: BucketTelemetryPoint): Boolean =
  point.capturedAtMs - previous.capturedAtMs > FREE_SPIN_MAX_CARRY_GAP_MS || abs(point.speedCentiKmh) <= RETURN_MARGIN_CENTI_KMH

private class SamplePair private constructor(
  val accelKmhS: Double,
  val currentA: Double,
) {
  val spinUp: Boolean
    get() = accelKmhS >= SPIN_MIN_ACCEL_KMH_S &&
      currentA < SPIN_EFFORT_RATIO * LOADED_EFFORT_A_PER_KMH_S * accelKmhS

  val loaded: Boolean
    get() = abs(accelKmhS) >= LOADED_MIN_ACCEL_KMH_S &&
      accelKmhS * currentA > 0 &&
      abs(currentA) >= LOADED_EFFORT_RATIO * LOADED_EFFORT_A_PER_KMH_S * abs(accelKmhS)

  companion object {
    fun of(previous: BucketTelemetryPoint, point: BucketTelemetryPoint): SamplePair? {
      val gapMs = point.capturedAtMs - previous.capturedAtMs
      if (gapMs < PAIR_MIN_GAP_MS || gapMs > PAIR_MAX_GAP_MS) return null
      val direction = if (point.speedCentiKmh >= 0) 1 else -1
      return SamplePair(
        accelKmhS = (abs(point.speedCentiKmh) - abs(previous.speedCentiKmh)) / 100.0 / (gapMs / 1_000.0),
        currentA = (previous.motorCurrentMa + point.motorCurrentMa) / 2.0 / 1_000.0 * direction,
      )
    }
  }
}
