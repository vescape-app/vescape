import Foundation

internal let DEFAULT_MOVING_SPEED_THRESHOLD_CENTI_KMH = 300
internal let METRIC_AVG_SPEED = "avg_speed"
internal let METRIC_MAX_SPEED = "max_speed"
internal let METRIC_MAX_DUTY = "max_duty"
internal let EXCLUSION_REASON_LOW_SPEED = "low_speed"
internal let EXCLUSION_REASON_FREE_SPIN = "free_spin"
private let EXCLUSION_RANGE_MERGE_GAP_MS: Int64 = 2_000

internal struct MetricSanitizerConfig {
  var movingSpeedThresholdCentiKmh = DEFAULT_MOVING_SPEED_THRESHOLD_CENTI_KMH

  static func from(settings: [String: Any?]) -> MetricSanitizerConfig {
    MetricSanitizerConfig(
      movingSpeedThresholdCentiKmh: max(0, Int((((settings["movingSpeedThresholdKmh"] as? NSNumber)?.doubleValue ?? 3.0) * 100.0).rounded()))
    )
  }
}

internal struct SanitizedSample {
  let excludedFromAvgSpeed: Bool
  let excludedFromMaxSpeed: Bool
  let excludedFromMaxDuty: Bool
}

internal struct MetricExclusionRange {
  let boardId: String
  let reason: String
  let startMs: Int64
  let endMs: Int64
  let sampleCount: Int
}

internal struct SanitizationResult {
  let samples: [SanitizedSample]
  let exclusions: [MetricExclusionRange]
  let freeSpinCarry: FreeSpinCarry
}

private struct MetricExclusionSample {
  let capturedAtMs: Int64
  let boardId: String
  let reason: String
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/MetricSanitizer.kt
internal func sanitizeTelemetrySamples(
  _ samples: [BucketTelemetryPoint],
  config: MetricSanitizerConfig = MetricSanitizerConfig(),
  freeSpinCarry: FreeSpinCarry = FreeSpinCarry()
) -> SanitizationResult {
  var boards = freeSpinCarry.boards
  var sanitized: [SanitizedSample] = []
  var exclusionSamples: [MetricExclusionSample] = []

  for point in samples {
    let lowSpeed = abs(point.speedCentiKmh) < config.movingSpeedThresholdCentiKmh
    let key = point.boardId ?? ""
    let (state, freeSpin) = (boards[key] ?? FreeSpinState()).advance(point)
    boards[key] = state
    sanitized.append(
      SanitizedSample(
        excludedFromAvgSpeed: lowSpeed || freeSpin,
        excludedFromMaxSpeed: freeSpin,
        excludedFromMaxDuty: freeSpin
      )
    )
    if lowSpeed {
      exclusionSamples.append(MetricExclusionSample(capturedAtMs: point.capturedAtMs, boardId: key, reason: EXCLUSION_REASON_LOW_SPEED))
    }
    if freeSpin {
      exclusionSamples.append(MetricExclusionSample(capturedAtMs: point.capturedAtMs, boardId: key, reason: EXCLUSION_REASON_FREE_SPIN))
    }
  }
  return SanitizationResult(
    samples: sanitized,
    exclusions: collapseExclusionSamples(exclusionSamples),
    freeSpinCarry: FreeSpinCarry(boards: boards)
  )
}

internal struct FreeSpinCarry {
  var boards: [String: FreeSpinState] = [:]
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/sanitizers/FreeSpinMetricSanitizer.kt
internal struct FreeSpinState {
  var recent: [BucketTelemetryPoint] = []
  var latch: FreeSpinLatch?

  var previous: BucketTelemetryPoint? { recent.last }

  func advance(_ point: BucketTelemetryPoint) -> (FreeSpinState, Bool) {
    let anchor = recent.last { point.capturedAtMs - $0.capturedAtMs >= PAIR_MIN_GAP_MS }
    let pair = anchor.flatMap { SamplePair($0, point) }
    let nextRecent = appendRecent(recent, point)
    if var latch {
      latch.loadedStreak = pair?.loaded == true ? latch.loadedStreak + 1 : 0
      latch.steadySamples = nextSteadySamples(latch.steadySamples, pair: pair, point: point)
      let steadyRiding = isSteadyRiding(latch.steadySamples)
      let returned = abs(point.speedCentiKmh) <= latch.speedBeforeCentiKmh + RETURN_MARGIN_CENTI_KMH
      let stuck = pair.map { abs($0.currentA) < STUCK_CURRENT_A } ?? false
      let timedOut = point.capturedAtMs - latch.startedAtMs > FREE_SPIN_MAX_CARRY_GAP_MS && !stuck
      if !returned && latch.loadedStreak < LOADED_STREAK_TO_RELEASE && !steadyRiding && !timedOut {
        return (FreeSpinState(recent: nextRecent, latch: latch), true)
      }
    }
    if let anchor, pair?.spinUp == true {
      let latch = FreeSpinLatch(startedAtMs: point.capturedAtMs, speedBeforeCentiKmh: abs(anchor.speedCentiKmh))
      return (FreeSpinState(recent: nextRecent, latch: latch), true)
    }
    return (FreeSpinState(recent: nextRecent), false)
  }
}

internal struct FreeSpinSteadySample {
  let atMs: Int64
  let currentA: Double
}

internal struct FreeSpinLatch {
  let startedAtMs: Int64
  let speedBeforeCentiKmh: Int
  var loadedStreak = 0
  var steadySamples: [FreeSpinSteadySample] = []
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/sanitizers/FreeSpinMetricSanitizer.kt `freeSpinSettles`
internal func freeSpinSettles(previous: BucketTelemetryPoint, point: BucketTelemetryPoint) -> Bool {
  point.capturedAtMs - previous.capturedAtMs > FREE_SPIN_MAX_CARRY_GAP_MS || abs(point.speedCentiKmh) <= RETURN_MARGIN_CENTI_KMH
}

private let LOADED_EFFORT_A_PER_KMH_S = 6.5
private let SPIN_MIN_ACCEL_KMH_S = 10.0
private let SPIN_EFFORT_RATIO = 0.35
private let LOADED_EFFORT_RATIO = 0.7
private let LOADED_MIN_ACCEL_KMH_S = 2.0
private let LOADED_STREAK_TO_RELEASE = 3
private let RETURN_MARGIN_CENTI_KMH = 500
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/sanitizers/FreeSpinMetricSanitizer.kt `FREE_SPIN_MAX_CARRY_GAP_MS`
internal let FREE_SPIN_MAX_CARRY_GAP_MS: Int64 = 10_000
private let STUCK_CURRENT_A = 5.0
private let STEADY_WINDOW_MS: Int64 = 1_000
private let STEADY_MIN_CURRENT_A = 8.0
private let PAIR_MIN_GAP_MS: Int64 = 300
private let PAIR_MAX_GAP_MS: Int64 = 1_500

private func appendRecent(_ recent: [BucketTelemetryPoint], _ point: BucketTelemetryPoint) -> [BucketTelemetryPoint] {
  var updated = recent
  updated.append(point)
  let cutoffMs = point.capturedAtMs - PAIR_MIN_GAP_MS
  let newestAtOrBeforeCutoff = updated.lastIndex { $0.capturedAtMs <= cutoffMs }
  let startIndex = (newestAtOrBeforeCutoff ?? 0) > 0 ? newestAtOrBeforeCutoff! : 0
  return updated[startIndex...].filter {
    let gap = point.capturedAtMs - $0.capturedAtMs
    return gap >= 0 && gap <= PAIR_MAX_GAP_MS
  }
}

private func nextSteadySamples(
  _ previous: [FreeSpinSteadySample],
  pair: SamplePair?,
  point: BucketTelemetryPoint
) -> [FreeSpinSteadySample] {
  guard let pair, abs(pair.accelKmhS) < LOADED_MIN_ACCEL_KMH_S else { return [] }
  let sample = FreeSpinSteadySample(atMs: point.capturedAtMs, currentA: Double(abs(point.motorCurrentMa)) / 1_000.0)
  var updated = previous.last.map { point.capturedAtMs < $0.atMs } == true ? [] : previous
  updated.append(sample)
  var startIndex = 0
  while updated.count - startIndex >= 2 && point.capturedAtMs - updated[startIndex + 1].atMs >= STEADY_WINDOW_MS {
    startIndex += 1
  }
  return startIndex == 0 ? updated : Array(updated[startIndex...])
}

private func isSteadyRiding(_ samples: [FreeSpinSteadySample]) -> Bool {
  guard samples.count >= 2 else { return false }
  let spanMs = samples.last!.atMs - samples.first!.atMs
  guard spanMs >= STEADY_WINDOW_MS else { return false }
  var area = 0.0
  for i in 1..<samples.count {
    let dt = Double(samples[i].atMs - samples[i - 1].atMs)
    area += (samples[i - 1].currentA + samples[i].currentA) / 2.0 * dt
  }
  return area / Double(spanMs) >= STEADY_MIN_CURRENT_A
}

private struct SamplePair {
  let accelKmhS: Double
  let currentA: Double

  init?(_ previous: BucketTelemetryPoint, _ point: BucketTelemetryPoint) {
    let gapMs = point.capturedAtMs - previous.capturedAtMs
    guard gapMs >= PAIR_MIN_GAP_MS, gapMs <= PAIR_MAX_GAP_MS else { return nil }
    let direction = point.speedCentiKmh >= 0 ? 1.0 : -1.0
    accelKmhS = Double(abs(point.speedCentiKmh) - abs(previous.speedCentiKmh)) / 100.0 / (Double(gapMs) / 1_000.0)
    currentA = Double(previous.motorCurrentMa + point.motorCurrentMa) / 2.0 / 1_000.0 * direction
  }

  var spinUp: Bool {
    accelKmhS >= SPIN_MIN_ACCEL_KMH_S && currentA < SPIN_EFFORT_RATIO * LOADED_EFFORT_A_PER_KMH_S * accelKmhS
  }

  var loaded: Bool {
    abs(accelKmhS) >= LOADED_MIN_ACCEL_KMH_S && accelKmhS * currentA > 0
      && abs(currentA) >= LOADED_EFFORT_RATIO * LOADED_EFFORT_A_PER_KMH_S * abs(accelKmhS)
  }
}

private func collapseExclusionSamples(_ samples: [MetricExclusionSample]) -> [MetricExclusionRange] {
  guard !samples.isEmpty else { return [] }
  let sorted = samples.sorted {
    if $0.boardId != $1.boardId { return $0.boardId < $1.boardId }
    if $0.reason != $1.reason { return $0.reason < $1.reason }
    return $0.capturedAtMs < $1.capturedAtMs
  }
  var ranges: [MetricExclusionRange] = []
  var current = sorted[0]
  var start = current.capturedAtMs
  var end = start
  var count = 1

  func flush() {
    ranges.append(MetricExclusionRange(boardId: current.boardId, reason: current.reason, startMs: start, endMs: end, sampleCount: count))
  }

  for sample in sorted.dropFirst() {
    if sample.boardId == current.boardId && sample.reason == current.reason && sample.capturedAtMs - end <= EXCLUSION_RANGE_MERGE_GAP_MS {
      end = sample.capturedAtMs
      count += 1
    } else {
      flush()
      current = sample
      start = sample.capturedAtMs
      end = sample.capturedAtMs
      count = 1
    }
  }
  flush()
  return ranges
}
