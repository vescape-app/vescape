import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/TelemetryParseFailures.kt
public final class TelemetryParseFailures {
  private static let payloadPrefixBytes = 32

  private let record: (String, [String: Any?]) -> Void
  public private(set) var count = 0

  public init(record: @escaping (_ message: String, _ extra: [String: Any?]) -> Void) {
    self.record = record
  }

  public func capture(_ payload: [UInt8]) {
    count += 1
    guard count == 1 else { return }
    var extra = Self.payloadProperties(payload)
    extra["telemetry_parse_failed_count"] = count
    record("Invalid Refloat telemetry payload", extra)
  }

  public func flush(reason: String) {
    guard count > 0 else { return }
    record("Telemetry parse failures aggregated", ["reason": reason, "telemetry_parse_failed_count": count])
    count = 0
  }

  public static func payloadProperties(_ payload: [UInt8]) -> [String: Any?] {
    [
      "payload_size": payload.count,
      "command_byte": payload.first.map { Int($0) },
      "mode_byte": payload.count > 3 ? Int(payload[3]) : nil,
      "payload_prefix_hex": payload.prefix(payloadPrefixBytes).map { String(format: "%02x", $0) }.joined(),
    ]
  }
}
