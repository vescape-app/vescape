/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/BatteryReading.kt
public struct BatteryReading: Equatable, Sendable {
  public let capturedAtMs: Int64
  public let cellVoltages: [Double]
}
