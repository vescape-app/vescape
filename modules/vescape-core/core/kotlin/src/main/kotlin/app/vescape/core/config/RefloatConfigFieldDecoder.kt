package app.vescape.core.config

import app.vescape.core.protocol.VescNumeric

// @parity /modules/vescape-core/core/swift/config/RefloatConfigFieldDecoder.swift
object RefloatConfigFieldDecoder {
  fun decodeFieldMap(schema: RefloatConfigSchema, rawConfig: ByteArray): Map<String, Any> {
    val values = mutableMapOf<String, Any>()
    for (field in schema.fields) {
      if (field.offset < 0 || rawConfig.size < field.offset + field.type.byteSize) continue
      val value = try {
        readFieldValue(rawConfig, field)
      } catch (_: Exception) {
        continue
      }
      when (value) {
        is Double -> if (value.isFinite()) values[field.id] = value
        else -> values[field.id] = value
      }
    }
    return values
  }

  fun readFieldValue(
    bytes: ByteArray,
    field: RefloatConfigSchemaField,
    offset: Int = field.offset,
  ): Any = when (field.type) {
    RefloatConfigValueType.FLOAT32 -> Float.fromBits(VescNumeric.int32(bytes, offset)).toDouble()
    RefloatConfigValueType.FLOAT32_SCALED -> VescNumeric.int32(bytes, offset).toDouble() / requireScale(field)
    RefloatConfigValueType.FLOAT32_AUTO -> VescNumeric.float32Auto(bytes, offset)
    RefloatConfigValueType.FLOAT16_SCALED -> VescNumeric.int16(bytes, offset).toDouble() / requireScale(field)
    RefloatConfigValueType.INT32 -> VescNumeric.int32(bytes, offset).toDouble()
    RefloatConfigValueType.UINT32 -> VescNumeric.uint32(bytes, offset).toDouble()
    RefloatConfigValueType.INT16 -> VescNumeric.int16(bytes, offset).toDouble()
    RefloatConfigValueType.UINT16 -> VescNumeric.uint16(bytes, offset).toDouble()
    RefloatConfigValueType.INT8 -> bytes[offset].toDouble()
    RefloatConfigValueType.UINT8 -> (bytes[offset].toInt() and 0xff).toDouble()
    RefloatConfigValueType.BOOL -> (bytes[offset].toInt() and 0xff) != 0
  }

  // @parity /modules/vescape-core/core/swift/config/RefloatConfigFieldDecoder.swift `normalizeRevisionRawBytes`
  fun normalizeRevisionRawBytes(schema: RefloatConfigSchema, rawConfig: ByteArray): ByteArray {
    val normalized = rawConfig.copyOf()
    for (field in schema.fields) {
      if (field.id != "meta.is_default" && field.id !in BoardConfigChangeNotice.VOLATILE_FIELDS) continue
      val end = field.offset + field.type.byteSize
      if (field.offset < 0 || rawConfig.size < end) continue
      normalized.fill(0, field.offset, end)
    }
    return normalized
  }

  private fun requireScale(field: RefloatConfigSchemaField): Double {
    val scale = field.scale
      ?: throw IllegalArgumentException("CONFIG_DECODE_FAILED: missing scale for ${field.id}")
    if (!scale.isFinite() || scale <= 0.0) {
      throw IllegalArgumentException("CONFIG_DECODE_FAILED: invalid scale $scale for ${field.id}")
    }
    return scale
  }
}
