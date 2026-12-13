package expo.modules.vescapecore.config

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

// @parity /modules/vescape-core/ios/config/McconfDecoderTests.swift
class McconfDecoderTest {
  private val boardBlob: ByteArray = run {
    var dir: File? = File(System.getProperty("user.dir")!!).absoluteFile
    while (dir != null && !File(dir, BOARD_BLOB).isFile) dir = dir.parentFile
    File(requireNotNull(dir) { "$BOARD_BLOB not found above ${System.getProperty("user.dir")}" }, BOARD_BLOB).readBytes()
  }

  @Test
  fun `real board blob decodes to the values VESC Tool showed`() {
    val result = McconfDecoder.decode(boardBlob)
    val decoded = result as? McconfDecodeResult.Decoded
      ?: error("expected a decode, got $result")

    assertEquals(1065524471L, decoded.signature)
    assertEquals("release_6_05", decoded.firmware)

    assertEquals(70.0, decoded.values["l_temp_fet_start"]!!, 0.001)
    assertEquals(80.0, decoded.values["l_temp_fet_end"]!!, 0.001)
    assertEquals(80.0, decoded.values["l_temp_motor_start"]!!, 0.001)
    assertEquals(90.0, decoded.values["l_temp_motor_end"]!!, 0.001)

    assertEquals(160.0, decoded.values["l_current_max"]!!, 0.001)
    assertEquals(-160.0, decoded.values["l_current_min"]!!, 0.001)
    assertEquals(70.0, decoded.values["l_in_current_max"]!!, 0.001)
    assertEquals(240.0, decoded.values["l_abs_current_max"]!!, 0.001)
    assertEquals(54.0, decoded.values["l_battery_cut_start"]!!, 0.001)
    assertEquals(50.0, decoded.values["l_battery_cut_end"]!!, 0.001)

    assertEquals(8192.0, decoded.values["m_encoder_counts"]!!, 0.001)
    assertEquals(50.0, decoded.values["m_fault_stop_time_ms"]!!, 0.001)
    assertEquals(3380.0, decoded.values["m_ntc_motor_beta"]!!, 0.001)
    assertEquals(30.0, decoded.values["si_motor_poles"]!!, 0.001)
    assertEquals(0.306, decoded.values["si_wheel_diameter"]!!, 0.001)
    assertEquals(20.0, decoded.values["si_battery_cells"]!!, 0.001)
    assertEquals(45.0, decoded.values["bms.t_limit_start"]!!, 0.001)
    assertEquals(2.9, decoded.values["bms.vmin_limit_start"]!!, 0.001)
  }

  @Test
  fun `unknown signature decodes nothing rather than guessing`() {
    val blob = ByteArray(477)
    blob[0] = 0xDE.toByte()
    blob[1] = 0xAD.toByte()
    blob[2] = 0xBE.toByte()
    blob[3] = 0xEF.toByte()

    val result = McconfDecoder.decode(blob)
    val unknown = result as? McconfDecodeResult.UnknownSignature
      ?: error("expected UnknownSignature, got $result")
    assertEquals(0xDEADBEEFL, unknown.signature)
  }

  @Test
  fun `a blob shorter than its layout is malformed, not partially decoded`() {
    val truncated = boardBlob.copyOf(120)
    assertTrue(McconfDecoder.decode(truncated) is McconfDecodeResult.Malformed)
  }

  @Test
  fun `a blob longer than its layout is malformed, not prefix-decoded`() {
    val oversized = boardBlob.copyOf(boardBlob.size + 8)
    assertTrue(McconfDecoder.decode(oversized) is McconfDecodeResult.Malformed)
  }

  @Test
  fun `every layout has ascending offsets that fit its declared length`() {
    for ((signature, layout) in McconfLayouts.bySignature) {
      assertEquals(signature, layout.signature)
      var expected = 4
      for (field in layout.fields) {
        assertEquals("${layout.firmware} ${field.id}", expected, field.offset)
        expected += field.type.byteSize
      }
      assertEquals(layout.firmware, layout.totalBytes, expected)
    }
  }

  private companion object {
    const val BOARD_BLOB = "shared/fixtures/mcconf/thor301-release_6_05.bin"
  }
}
