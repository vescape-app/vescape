import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/ReconnectPolicy.kt
public enum ReconnectPolicy {
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/ReconnectPolicy.kt `nextRetry`
  public static func failureRetryDelayMs(attempt: Int, appForeground: Bool) -> Int {
    if !appForeground && attempt > slowAfterAttempts { return slowIdleMs }
    return min(attempt * 500, 5000)
  }

  public static let rescanWindowMs = 4000
  public static let foregroundIdleMs = 2000
  public static let backgroundIdleMs = 12000

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/ReconnectPolicy.kt `RECONNECT_SLOW_AFTER_ATTEMPTS`
  public static let slowAfterAttempts = 12
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/ReconnectPolicy.kt `RECONNECT_SLOW_BACKOFF_MS`
  public static let slowIdleMs = 30000

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/ReconnectPolicy.kt `nextRetry`
  public static func rescanIdleMs(attempt: Int, appForeground: Bool) -> Int {
    if appForeground { return foregroundIdleMs }
    return attempt > slowAfterAttempts ? slowIdleMs : backgroundIdleMs
  }
}
