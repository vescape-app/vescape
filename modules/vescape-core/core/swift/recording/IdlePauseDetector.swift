import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/IdlePauseDetector.kt `IDLE_PAUSE_POLL_INTERVAL_MS`
public let IDLE_PAUSE_POLL_INTERVAL_MS: Int64 = 1_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/IdlePauseDetector.kt `IdlePauseTransition`
public enum IdlePauseTransition: Equatable, Sendable {
  case paused
  case resumed
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/IdlePauseDetector.kt `isRefloatEngaged`
public func isRefloatEngaged(state: Int) -> Bool { (1...3).contains(state & 0x0f) }

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/IdlePauseDetector.kt `effectivePollIntervalMs`
public func effectivePollIntervalMs(
  configuredPollIntervalMs: Int64,
  idlePaused: Bool,
  appVisible: Bool,
  imuSeriesFocused: Bool
) -> Int64 {
  let configured = max(0, configuredPollIntervalMs)
  guard idlePaused, !(appVisible && imuSeriesFocused) else { return configured }
  return max(IDLE_PAUSE_POLL_INTERVAL_MS, configured)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/IdlePauseDetector.kt `IdlePauseDetector`
@MainActor
public final class IdlePauseDetector {
  private var paused = false

  public var isPaused: Bool { paused }

  public init() {}

  public func onSample(state: Int) -> IdlePauseTransition? {
    let nextPaused = !isRefloatEngaged(state: state)
    guard nextPaused != paused else { return nil }
    paused = nextPaused
    return paused ? .paused : .resumed
  }

  public func reset() {
    paused = false
  }
}
