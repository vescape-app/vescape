package expo.modules.vescapecore.diagnostics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class DiagnosticReporterTest {
  @Test
  fun configBlobPropertiesIncludeRawConfigOnlyForExplicitConfigFailures() {
    val properties = DiagnosticReporter.configBlobProperties(byteArrayOf(0x01, 0x2a, 0xff.toByte()))

    assertEquals(3, properties["raw_config_length"])
    assertEquals("012aff", properties["raw_config_hex"])
    assertFalse(DiagnosticReporter.configBlobProperties(null).containsKey("raw_config_hex"))
  }
}
