package app.vescape.core.connection

private const val PAYLOAD_PREFIX_BYTES = 32

/** @parity /modules/vescape-core/core/swift/connection/TelemetryParseFailures.swift */
class TelemetryParseFailures(
    private val record: (message: String, extra: Map<String, Any?>) -> Unit,
) {
    var count: Int = 0
        private set

    fun capture(payload: ByteArray) {
        count += 1
        if (count > 1) return
        record(
            "Invalid Refloat telemetry payload",
            payloadProperties(payload) + mapOf("telemetry_parse_failed_count" to count),
        )
    }

    fun flush(reason: String) {
        if (count <= 0) return
        record(
            "Telemetry parse failures aggregated",
            mapOf("reason" to reason, "telemetry_parse_failed_count" to count),
        )
        count = 0
    }

    companion object {
        fun payloadProperties(payload: ByteArray): Map<String, Any?> = mapOf(
            "payload_size" to payload.size,
            "command_byte" to payload.getOrNull(0)?.toInt()?.and(0xff),
            "mode_byte" to payload.getOrNull(3)?.toInt()?.and(0xff),
            "payload_prefix_hex" to payload.take(PAYLOAD_PREFIX_BYTES).joinToString("") { "%02x".format(it) },
        )
    }
}
