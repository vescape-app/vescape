package app.vescape.core.config

// @parity /modules/vescape-core/core/swift/config/RefloatConfigDecoder.swift
class RefloatConfigDecodeException(message: String) : Exception(message)

object RefloatConfigDecoder {
  fun decodeFieldMap(schema: RefloatConfigSchema, rawConfig: ByteArray): Map<String, Any> =
    RefloatConfigFieldDecoder.decodeFieldMap(schema, rawConfig)

  fun decodeBoardConfigValues(
    schema: RefloatConfigSchema,
    configBytes: RefloatConfigBytes,
    boardId: String?,
    refloatBaseVersion: String?,
    capturedAt: Long,
    refloatVersion: String? = null,
  ): BoardConfigValues {
    val requiredLength = schema.fields.maxOfOrNull { it.offset + it.type.byteSize } ?: 0
    if (configBytes.config.size < requiredLength) {
      throw RefloatConfigDecodeException(
        "CONFIG_DECODE_FAILED: config length ${configBytes.config.size} < $requiredLength",
      )
    }
    return BoardConfigValues(
      boardId = boardId,
      refloatBaseVersion = refloatBaseVersion,
      capturedAtMs = capturedAt,
      freshness = BoardConfigFreshness.FRESH,
      values = decodeFieldMap(schema, configBytes.config),
      writeBase = BoardConfigWriteBase(
        schema = schema,
        rawConfig = configBytes.config,
        packageSignature = configBytes.packageSignature,
      ),
      refloatVersion = refloatVersion,
    )
  }
}
