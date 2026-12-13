import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/TelemetryMetrics.kt
public struct TelemetryMetricDef: Sendable {
  public let controlId: String
  public let unit: String
  public let decimals: Int
  public let alertAbove: Bool
  public let alertRearmMargin: Double

  public func formatValue(_ value: Double) -> String {
    String(format: "%.\(decimals)f", value)
  }
}

private let telemetryMetricDefs: [TelemetryMetricDef] = [
  .init(controlId: "speed", unit: "km/h", decimals: 0, alertAbove: true, alertRearmMargin: 3.0),
  .init(controlId: "battery", unit: "V", decimals: 1, alertAbove: false, alertRearmMargin: 10.0),
  .init(controlId: "duty", unit: "%", decimals: 0, alertAbove: true, alertRearmMargin: 5.0),
  .init(controlId: "motor-temp", unit: "°C", decimals: 0, alertAbove: true, alertRearmMargin: 3.0),
  .init(controlId: "motor-current", unit: "A", decimals: 0, alertAbove: true, alertRearmMargin: 5.0),
  .init(controlId: "controller-temp", unit: "°C", decimals: 0, alertAbove: true, alertRearmMargin: 3.0),
  .init(controlId: "batt-current", unit: "A", decimals: 0, alertAbove: true, alertRearmMargin: 5.0),
  .init(controlId: "imu", unit: "°", decimals: 1, alertAbove: true, alertRearmMargin: 2.0),
]

public let telemetryMetricByControlId: [String: TelemetryMetricDef] = Dictionary(
  uniqueKeysWithValues: telemetryMetricDefs.map { ($0.controlId, $0) }
)
