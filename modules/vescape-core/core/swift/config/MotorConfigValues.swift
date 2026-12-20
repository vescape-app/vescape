import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/MotorConfigValues.kt
public struct MotorConfigValues {
  public let boardId: String?
  public let signature: UInt32
  public let firmware: String
  public let capturedAtMs: Int64
  public let freshness: BoardConfigFreshness
  public let values: [String: Double]

  public init(
    boardId: String?,
    signature: UInt32,
    firmware: String,
    capturedAtMs: Int64,
    freshness: BoardConfigFreshness,
    values: [String: Double]
  ) {
    self.boardId = boardId
    self.signature = signature
    self.firmware = firmware
    self.capturedAtMs = capturedAtMs
    self.freshness = freshness
    self.values = values
  }

  public func number(_ id: String) -> Double? {
    guard let value = values[id], value.isFinite else { return nil }
    return value
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/MotorConfigValues.kt `demotedToLastKnown`
  public func demotedToLastKnown() -> MotorConfigValues {
    guard freshness == .fresh else { return self }
    return MotorConfigValues(
      boardId: boardId,
      signature: signature,
      firmware: firmware,
      capturedAtMs: capturedAtMs,
      freshness: .lastKnown,
      values: values
    )
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/MotorConfigValues.kt `toBridgeMap`
  public func toBridgeMap() -> [String: Any?] {
    [
      "boardId": boardId,
      "signature": signature,
      "firmware": firmware,
      "capturedAtMs": capturedAtMs,
      "freshness": freshness.rawValue,
      "values": values,
    ]
  }

  public func valuesJson() throws -> String {
    guard JSONSerialization.isValidJSONObject(values) else {
      throw CocoaError(.propertyListWriteInvalid)
    }
    let data = try JSONSerialization.data(withJSONObject: values)
    guard let json = String(data: data, encoding: .utf8) else {
      throw CocoaError(.fileWriteInapplicableStringEncoding)
    }
    return json
  }

  public static func lastKnown(
    boardId: String?,
    signature: UInt32,
    firmware: String,
    capturedAtMs: Int64,
    valuesJson: String
  ) throws -> MotorConfigValues {
    MotorConfigValues(
      boardId: boardId,
      signature: signature,
      firmware: firmware,
      capturedAtMs: capturedAtMs,
      freshness: .lastKnown,
      values: try decodeValuesJson(valuesJson)
    )
  }

  private static func decodeValuesJson(_ json: String) throws -> [String: Double] {
    guard let data = json.data(using: .utf8) else {
      throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Cached Motor Config JSON is not UTF-8"))
    }
    guard let parsed = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Cached Motor Config JSON is not an object"))
    }
    var values: [String: Double] = [:]
    for (id, raw) in parsed {
      if let number = raw as? NSNumber, number.doubleValue.isFinite { values[id] = number.doubleValue }
    }
    return values
  }
}
