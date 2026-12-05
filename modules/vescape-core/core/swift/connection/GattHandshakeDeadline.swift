import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/GattHandshakeDeadline.kt
final class GattHandshakeDeadline {
  private(set) var timeoutMs: Int64 = 2_000

  func timedOut() {
    timeoutMs = min(timeoutMs + 2_000, 6_000)
  }

  func reset() {
    timeoutMs = 2_000
  }
}
