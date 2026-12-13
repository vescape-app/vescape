package app.vescape.core.connection

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class TelemetryParseFailuresTest {
    private data class Recorded(val message: String, val extra: Map<String, Any?>)

    private val recorded = mutableListOf<Recorded>()
    private val failures = TelemetryParseFailures { message, extra -> recorded += Recorded(message, extra) }

    @Test
    fun `reports the first failure once with payload shape and aggregates the rest on flush`() {
        repeat(5) { failures.capture(ByteArray(40) { it.toByte() }) }

        assertEquals(1, recorded.size)
        assertEquals("Invalid Refloat telemetry payload", recorded[0].message)
        assertEquals(1, recorded[0].extra["telemetry_parse_failed_count"])
        assertEquals(40, recorded[0].extra["payload_size"])
        assertEquals(0, recorded[0].extra["command_byte"])
        assertEquals(3, recorded[0].extra["mode_byte"])
        assertEquals(64, (recorded[0].extra["payload_prefix_hex"] as String).length)

        failures.flush("reconnect")

        assertEquals(2, recorded.size)
        assertEquals("Telemetry parse failures aggregated", recorded[1].message)
        assertEquals("reconnect", recorded[1].extra["reason"])
        assertEquals(5, recorded[1].extra["telemetry_parse_failed_count"])
        assertEquals(0, failures.count)
    }

    @Test
    fun `flush without failures records nothing and the next failure reports again`() {
        failures.flush("stop")
        assertTrue(recorded.isEmpty())

        failures.capture(ByteArray(2))
        failures.flush("reconnect")
        failures.capture(ByteArray(2))

        assertEquals(3, recorded.size)
        assertEquals(1, recorded[2].extra["telemetry_parse_failed_count"])
    }
}
