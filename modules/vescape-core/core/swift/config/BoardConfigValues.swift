import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt
public enum BoardConfigFreshness: String {
  case fresh
  case lastKnown = "last-known"
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt
public struct BoardConfigWriteBase {
  public let schema: RefloatConfigSchema
  public let rawConfig: [UInt8]
  public let packageSignature: UInt32

  public init(schema: RefloatConfigSchema, rawConfig: [UInt8], packageSignature: UInt32) {
    self.schema = schema
    self.rawConfig = rawConfig
    self.packageSignature = packageSignature
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt
public struct BoardConfigValues {
  public let boardId: String?
  public let refloatBaseVersion: String?
  public let capturedAtMs: Int64
  public let freshness: BoardConfigFreshness
  public let values: [String: Any]
  public let writeBase: BoardConfigWriteBase?
  public let schemaHash: String?
  public let schema: RefloatConfigSchema?
  public let refloatVersion: String?

  public init(
    boardId: String?,
    refloatBaseVersion: String?,
    capturedAtMs: Int64,
    freshness: BoardConfigFreshness,
    values: [String: Any],
    writeBase: BoardConfigWriteBase?,
    schemaHash: String? = nil,
    schema: RefloatConfigSchema? = nil,
    refloatVersion: String? = nil
  ) {
    self.boardId = boardId
    self.refloatBaseVersion = refloatBaseVersion
    self.capturedAtMs = capturedAtMs
    self.freshness = freshness
    self.values = values
    self.writeBase = writeBase
    self.schemaHash = schemaHash ?? writeBase?.schema.hash
    self.schema = schema ?? writeBase?.schema
    self.refloatVersion = refloatVersion
  }

  public func number(_ id: String) -> Double? {
    guard let number = values[id] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
    let double = number.doubleValue
    return double.isFinite ? double : nil
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `number`
  public func number(_ field: BoardConfigNumberField) -> Double? {
    number(field.id)
  }

  public func bool(_ id: String) -> Bool? {
    guard let number = values[id] as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return nil }
    return number.boolValue
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `flag`
  public func flag(_ field: BoardConfigFlagField) -> Bool? {
    if let flag = bool(field.id) { return flag }
    guard let number = number(field.id) else { return nil }
    return number != 0
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `withFlag`
  public func withFlag(_ field: BoardConfigFlagField, _ enabled: Bool) throws -> BoardConfigValues? {
    let schemaType = writeBase?.schema.fields.first { $0.id == field.id }?.type
    let type: RefloatConfigValueType
    if let schemaType {
      type = schemaType
    } else if bool(field.id) != nil {
      type = .bool
    } else if number(field.id) != nil {
      type = .int8
    } else {
      return nil
    }
    let value = encodeFlag(type, enabled)
    var next = values
    next[field.id] = value
    var base = writeBase
    if let writeBase, schemaType != nil {
      base = BoardConfigWriteBase(
        schema: writeBase.schema,
        rawConfig: try RefloatConfigEncoder.encode(
          schema: writeBase.schema, rawConfig: writeBase.rawConfig, fields: [field.id: value]),
        packageSignature: writeBase.packageSignature
      )
    }
    return BoardConfigValues(
      boardId: boardId,
      refloatBaseVersion: refloatBaseVersion,
      capturedAtMs: capturedAtMs,
      freshness: freshness,
      values: next,
      writeBase: base,
      schemaHash: schemaHash,
      schema: schema,
      refloatVersion: refloatVersion
    )
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `withLights`
  public func withLights(enabled: Bool, headlightsEnabled: Bool) throws -> BoardConfigValues? {
    try withFlag(.ledsOn, enabled)?.withFlag(.headlightsOn, headlightsEnabled)
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `toBridgeMap`
  /// @parity /modules/vescape-core/src/index.ts `BoardConfigValues`
  public func toBridgeMap() -> [String: Any?] {
    [
      "boardId": boardId,
      "refloatBaseVersion": refloatBaseVersion,
      "capturedAtMs": capturedAtMs,
      "freshness": freshness.rawValue,
      "values": values,
      "schemaHash": schemaHash,
      "schema": schema?.toBridgeMap(),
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

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `demotedToProvisional`
  public func demotedToProvisional() -> BoardConfigValues {
    guard freshness == .fresh else { return self }
    return BoardConfigValues(
      boardId: boardId,
      refloatBaseVersion: refloatBaseVersion,
      capturedAtMs: capturedAtMs,
      freshness: .lastKnown,
      values: values,
      writeBase: nil,
      schemaHash: schemaHash,
      schema: schema,
      refloatVersion: refloatVersion
    )
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/BoardConfigValues.kt `BoardConfigValues`
  public func withValues(_ values: [String: Any]) -> BoardConfigValues {
    BoardConfigValues(
      boardId: boardId,
      refloatBaseVersion: refloatBaseVersion,
      capturedAtMs: capturedAtMs,
      freshness: freshness,
      values: values,
      writeBase: writeBase,
      schemaHash: schemaHash,
      schema: schema,
      refloatVersion: refloatVersion
    )
  }

  public static func lastKnown(
    boardId: String?,
    refloatBaseVersion: String?,
    capturedAtMs: Int64,
    valuesJson: String,
    schemaHash: String? = nil,
    schema: RefloatConfigSchema? = nil
  ) throws -> BoardConfigValues {
    BoardConfigValues(
      boardId: boardId,
      refloatBaseVersion: refloatBaseVersion,
      capturedAtMs: capturedAtMs,
      freshness: .lastKnown,
      values: try decodeValuesJson(valuesJson),
      writeBase: nil,
      schemaHash: schemaHash,
      schema: schema
    )
  }

  private static func decodeValuesJson(_ json: String) throws -> [String: Any] {
    guard let data = json.data(using: .utf8) else {
      throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Cached Board Config JSON is not UTF-8"))
    }
    guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Cached Board Config JSON is not an object"))
    }
    var values: [String: Any] = [:]
    for (id, raw) in object {
      if let number = raw as? NSNumber {
        if CFGetTypeID(number) == CFBooleanGetTypeID() {
          values[id] = number.boolValue
        } else if number.doubleValue.isFinite {
          values[id] = number.doubleValue
        }
      }
    }
    return values
  }
}
