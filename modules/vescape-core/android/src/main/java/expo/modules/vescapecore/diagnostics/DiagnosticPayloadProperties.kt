package expo.modules.vescapecore.diagnostics

internal object DiagnosticPayloadProperties {
    fun configBlob(config: ByteArray?): Map<String, Any?> {
        if (config == null) return emptyMap()
        return mapOf(
            "raw_config_length" to config.size,
            "raw_config_hex" to config.joinToString("") { "%02x".format(it) },
        )
    }
}
