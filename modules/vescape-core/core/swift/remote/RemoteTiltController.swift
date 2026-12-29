
import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt `REMOTE_TILT_REPEAT_MS`
private let REMOTE_TILT_REPEAT_MS: Int64 = 100

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt `REMOTE_TILT_CANCEL_FULL_RANGE_MS`
let REMOTE_TILT_CANCEL_FULL_RANGE_MS: Int64 = 600

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt `REMOTE_TILT_RELEASE_DELAY_MS`
let REMOTE_TILT_RELEASE_DELAY_MS: Int64 = 2_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt `REMOTE_TILT_MIN_RETURN_M`
private let REMOTE_TILT_MIN_RETURN_M = 1.0

/// @parity /modules/vescape-core/src/index.ts `RemoteTiltPhase`
/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt `RemoteTiltPhase`
public enum RemoteTiltPhase: String {
  case idle
  case holding
  case decaying
  case locked

  public var wireValue: String { rawValue }
}

/// @parity /modules/vescape-core/src/index.ts `RemoteTiltDecay`
/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt `RemoteTiltDecayProgress`
public struct RemoteTiltDecayProgress: Equatable {
  public let delayMs: Int64
  public let elapsedMs: Int64
  public let totalMs: Int64
}

/// @parity /modules/vescape-core/src/index.ts `RemoteTiltDistanceDecay`
/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt `RemoteTiltDistanceProgress`
public struct RemoteTiltDistanceProgress: Equatable {
  public let delayMs: Int64
  public let travelledM: Double
  public let totalM: Double
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/remote/RemoteTiltController.kt
@MainActor
public final class RemoteTiltController {
  private enum Stream {
    case hold(value: Int)
    case decay(from: Int, delaySteps: Int, steps: Int, elapsedSteps: Int)
    case distanceDecay(from: Int, delaySteps: Int, totalM: Double, travelledM: Double)

    var value: Int {
      switch self {
      case .hold(let value):
        return value
      case .decay(let from, _, let steps, let elapsedSteps):
        return easeToCenter(from: from, progress: Double(elapsedSteps) / Double(steps))
      case .distanceDecay(let from, _, let totalM, let travelledM):
        return easeToCenter(from: from, progress: travelledM / totalM)
      }
    }

    var finished: Bool {
      switch self {
      case .hold: return false
      case .decay(_, _, let steps, let elapsedSteps): return elapsedSteps >= steps
      case .distanceDecay(_, _, let totalM, let travelledM): return travelledM >= totalM
      }
    }

    func advanced(travelledM stepM: Double) -> Stream {
      switch self {
      case .hold:
        return self
      case .decay(let from, let delaySteps, let steps, let elapsedSteps):
        let waiting = delaySteps > 0
        return .decay(
          from: from, delaySteps: waiting ? delaySteps - 1 : 0, steps: steps,
          elapsedSteps: waiting ? elapsedSteps : elapsedSteps + 1)
      case .distanceDecay(let from, let delaySteps, let totalM, let travelledM):
        let waiting = delaySteps > 0
        return .distanceDecay(
          from: from, delaySteps: waiting ? delaySteps - 1 : 0, totalM: totalM,
          travelledM: waiting ? travelledM : travelledM + stepM)
      }
    }
  }

  private let transport: () -> BoardTransport?
  private let send: (_ payload: [UInt8], _ urgent: Bool) -> Bool
  private let speedKmh: () -> Double?
  private let scheduler: Scheduler

  private var stream: Stream?
  private var repeatWork: Cancellable?
  private var locked = false
  public private(set) var isCancelling = false

  public init(
    transport: @escaping () -> BoardTransport?,
    send: @escaping (_ payload: [UInt8], _ urgent: Bool) -> Bool,
    speedKmh: @escaping () -> Double? = { nil },
    scheduler: Scheduler = MainQueueScheduler()
  ) {
    self.transport = transport
    self.send = send
    self.speedKmh = speedKmh
    self.scheduler = scheduler
  }

  public var currentValue: Int { stream?.value ?? REMOTE_TILT_CENTER }

  public var phase: RemoteTiltPhase {
    guard let stream else { return .idle }
    if locked { return .locked }
    if case .hold = stream { return .holding }
    return .decaying
  }

  public var decayProgress: RemoteTiltDecayProgress? {
    guard case .decay(_, let delaySteps, let steps, let elapsedSteps) = stream else { return nil }
    return RemoteTiltDecayProgress(
      delayMs: Int64(delaySteps) * REMOTE_TILT_REPEAT_MS,
      elapsedMs: Int64(elapsedSteps) * REMOTE_TILT_REPEAT_MS,
      totalMs: Int64(steps) * REMOTE_TILT_REPEAT_MS
    )
  }

  public var distanceProgress: RemoteTiltDistanceProgress? {
    guard case .distanceDecay(_, let delaySteps, let totalM, let travelledM) = stream else { return nil }
    return RemoteTiltDistanceProgress(
      delayMs: Int64(delaySteps) * REMOTE_TILT_REPEAT_MS,
      travelledM: travelledM,
      totalM: totalM
    )
  }

  @discardableResult
  public func hold(_ value: Int) -> Bool {
    let started = start(.hold(value: clampTilt(value)))
    if started { locked = false }
    return started
  }

  @discardableResult
  public func lock(_ value: Int) -> Bool {
    let started = start(.hold(value: clampTilt(value)))
    locked = started
    return started
  }

  @discardableResult
  public func release(_ value: Int, durationMs: Int64, delayMs: Int64 = 0) -> Bool {
    let steps = Int(durationMs / REMOTE_TILT_REPEAT_MS)
    if steps <= 0 { return stop() }
    let delaySteps = Int(delayMs / REMOTE_TILT_REPEAT_MS)
    let started = start(.decay(from: clampTilt(value), delaySteps: delaySteps, steps: steps, elapsedSteps: 0))
    if started { locked = false }
    return started
  }

  @discardableResult
  public func releaseOverDistance(_ value: Int, distanceM: Double, delayMs: Int64 = 0) -> Bool {
    guard distanceM.isFinite, distanceM >= REMOTE_TILT_MIN_RETURN_M else { return stop() }
    let delaySteps = Int(delayMs / REMOTE_TILT_REPEAT_MS)
    let started = start(
      .distanceDecay(from: clampTilt(value), delaySteps: delaySteps, totalM: distanceM, travelledM: 0))
    if started { locked = false }
    return started
  }

  @discardableResult
  public func cancel() -> Bool {
    let value = currentValue
    let distance = abs(value - REMOTE_TILT_CENTER)
    if distance == 0 { return stop() }
    let durationMs =
      Int64(distance) * REMOTE_TILT_CANCEL_FULL_RANGE_MS / Int64(255 - REMOTE_TILT_CENTER)
    let started = release(value, durationMs: durationMs)
    isCancelling = started && stream != nil
    return started
  }

  @discardableResult
  public func stop() -> Bool {
    let wasActive = stream != nil
    clear()

    if let transport = transport() {
      _ = send(buildRemoteTiltCommand(transport: transport, value: REMOTE_TILT_CENTER), true)
    }
    return wasActive
  }

  private func clampTilt(_ value: Int) -> Int { min(max(value, 0), 255) }

  private func start(_ next: Stream) -> Bool {
    guard let transport = transport() else { return false }

    let alreadyStreaming = repeatWork != nil
    stream = next
    isCancelling = false
    if alreadyStreaming { return true }

    let sent = send(buildRemoteTiltCommand(transport: transport, value: next.value), false)
    scheduleRepeat()
    return sent
  }

  private func scheduleRepeat() {
    repeatWork = scheduler.postDelayed(REMOTE_TILT_REPEAT_MS) { [weak self] in
      guard let self else { return }
      guard let stream = self.stream, let transport = self.transport() else {
        self.clear()
        return
      }
      let next = stream.advanced(travelledM: self.metresPerStep())
      self.stream = next
      _ = self.send(buildRemoteTiltCommand(transport: transport, value: next.value), false)
      if next.finished {
        self.clear()
        return
      }
      self.scheduleRepeat()
    }
  }

  private func metresPerStep() -> Double {
    abs(speedKmh() ?? 0) / 3.6 * Double(REMOTE_TILT_REPEAT_MS) / 1000
  }

  private func clear() {
    stream = nil
    locked = false
    isCancelling = false
    repeatWork?.cancel()
    repeatWork = nil
  }
}

private func easeToCenter(from: Int, progress: Double) -> Int {
  Int((Double(from) + Double(REMOTE_TILT_CENTER - from) * min(1, progress)).rounded())
}
