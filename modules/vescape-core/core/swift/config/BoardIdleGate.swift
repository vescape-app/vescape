import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardIdleGate.kt `BoardRideState`
public struct BoardRideState: Equatable {
  public let state: Int
  public let switchState: Int
  public let receivedAtMs: Int64

  public init(state: Int, switchState: Int, receivedAtMs: Int64) {
    self.state = state
    self.switchState = switchState
    self.receivedAtMs = receivedAtMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardIdleGate.kt
public enum BoardIdleGate {
  private static let handtestSwitchBit = 0x08

  public static func freshSinceMs(_ referenceMs: Int64) -> Int64 {
    referenceMs - BoardSessionEngine.telemetryStaleMs
  }

  public static func blockReason(_ rideState: BoardRideState?, freshSinceMs: Int64) -> String? {
    guard let rideState, rideState.receivedAtMs >= freshSinceMs else {
      return "No fresh telemetry shows the board idle"
    }
    if isRefloatEngaged(state: rideState.state) { return "Board is engaged (state \(rideState.state))" }
    if rideState.switchState & handtestSwitchBit != 0 { return "Board is in handtest" }
    return nil
  }
}
