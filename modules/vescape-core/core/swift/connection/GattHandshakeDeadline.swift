import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/GattHandshakeDeadline.kt
public final class GattHandshakeDeadline {
  public private(set) var timeoutMs: Int64 = 2_000

  public init() {}

  public func timedOut() {
    timeoutMs = min(timeoutMs + 2_000, 6_000)
  }

  public func reset() {
    timeoutMs = 2_000
  }
}
