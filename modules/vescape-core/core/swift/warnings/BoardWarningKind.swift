import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/warnings/BoardWarningKind.kt
/// @parity /modules/vescape-core/src/index.ts `BoardWarningKind`
public enum BoardWarningKind: String, CaseIterable, Sendable {
  case cellSpread = "cell-spread"
  case batteryConfigMismatch = "battery-config-mismatch"
  case footpadDisabled = "footpad-disabled"
  case lvPushbackLow = "lv-pushback-low"
  case hvPushbackHigh = "hv-pushback-high"
  case dutyPushbackHigh = "duty-pushback-high"

  public static let retiredWire = ["moving-fault-disabled"]
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/warnings/BoardWarningKind.kt `BoardWarningSeverity`
/// @parity /modules/vescape-core/src/index.ts `BoardWarningSeverity`
public enum BoardWarningSeverity: String, Sendable {
  case warn
  case critical

  public struct InvalidWire: Error {}

  public static func fromWire(_ value: String) throws -> BoardWarningSeverity {
    guard let severity = BoardWarningSeverity(rawValue: value) else { throw InvalidWire() }
    return severity
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/warnings/BoardWarningKind.kt `boardWarningPayload`
enum BoardWarningPayload {
  static func round4(_ value: Double) -> Double { (value * 10_000).rounded() / 10_000 }

  static func json(_ fields: [String: Any]) throws -> String {
    guard JSONSerialization.isValidJSONObject(fields) else {
      throw CocoaError(.propertyListWriteInvalid)
    }
    let data = try JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])
    guard let string = String(data: data, encoding: .utf8) else {
      throw CocoaError(.fileWriteInapplicableStringEncoding)
    }
    return string
  }
}
