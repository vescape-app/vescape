import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigFieldDecoder.kt
public enum RefloatConfigFieldDecoder {
  public static func decodeFieldMap(schema: RefloatConfigSchema, rawConfig: [UInt8]) -> [String: Any] {
    var values: [String: Any] = [:]
    for field in schema.fields {
      guard field.offset >= 0, rawConfig.count >= field.offset + field.type.byteSize else { continue }
      // intentional-suppression: one malformed field must not discard other decoded fields
      guard let value = try? readFieldValue(rawConfig, field) else { continue }
      if let double = value as? Double {
        if double.isFinite { values[field.id] = double }
        continue
      }
      values[field.id] = value
    }
    return values
  }

  public static func readFieldValue(
    _ bytes: [UInt8],
    _ field: RefloatConfigSchemaField,
    offset: Int? = nil
  ) throws -> Any {
    let pos = offset ?? field.offset
    switch field.type {
    case .float32:
      return Double(Float(bitPattern: VescNumeric.uint32(bytes, pos)))
    case .float32Scaled:
      let scale = try requireScale(field)
      return Double(VescNumeric.int32(bytes, pos)) / scale
    case .float32Auto:
      return VescNumeric.float32Auto(bytes, pos)
    case .float16Scaled:
      let scale = try requireScale(field)
      return Double(VescNumeric.int16(bytes, pos)) / scale
    case .int32:
      return Double(VescNumeric.int32(bytes, pos))
    case .uint32:
      return Double(VescNumeric.uint32(bytes, pos))
    case .int16:
      return Double(VescNumeric.int16(bytes, pos))
    case .uint16:
      return Double(VescNumeric.uint16(bytes, pos))
    case .int8:
      return Double(Int8(bitPattern: bytes[pos]))
    case .uint8:
      return Double(bytes[pos])
    case .bool:
      return bytes[pos] != 0
    }
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/config/RefloatConfigFieldDecoder.kt `normalizeRevisionRawBytes`
  public static func normalizeRevisionRawBytes(_ schema: RefloatConfigSchema, _ rawConfig: [UInt8]) -> [UInt8] {
    var normalized = rawConfig
    for field in schema.fields where field.id == "meta.is_default" || BoardConfigChangeNotice.volatileFields.contains(field.id) {
      let end = field.offset + field.type.byteSize
      guard field.offset >= 0, rawConfig.count >= end else { continue }
      for i in field.offset..<end { normalized[i] = 0 }
    }
    return normalized
  }

  private static func requireScale(_ field: RefloatConfigSchemaField) throws -> Double {
    guard let scale = field.scale else {
      throw NSError(domain: "RefloatConfigFieldDecoder", code: 1, userInfo: [NSLocalizedDescriptionKey: "CONFIG_DECODE_FAILED: missing scale for \(field.id)"])
    }
    guard scale.isFinite, scale > 0 else {
      throw NSError(domain: "RefloatConfigFieldDecoder", code: 2, userInfo: [NSLocalizedDescriptionKey: "CONFIG_DECODE_FAILED: invalid scale \(scale) for \(field.id)"])
    }
    return scale
  }
}
