package expo.modules.vescapecore.protocol

import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_FW_VERSION
import app.vescape.core.protocol.COMM_GET_MCCONF
import app.vescape.core.protocol.REFLOAT_GET_INFO
import app.vescape.core.protocol.REFLOAT_MAGIC
import app.vescape.core.protocol.parseFwVersion
import app.vescape.core.protocol.parseRefloatGetAllData
import expo.modules.vescapecore.config.McconfDecodeResult
import expo.modules.vescapecore.config.McconfDecoder
import expo.modules.vescapecore.config.RefloatConfigEncoder
import expo.modules.vescapecore.config.RefloatConfigFieldDecoder
import app.vescape.core.config.RefloatConfigProtocol
import expo.modules.vescapecore.config.RefloatConfigSchema
import expo.modules.vescapecore.config.RefloatConfigWriteVerification
import expo.modules.vescapecore.config.RefloatConfigWriteVerifier
import expo.modules.vescapecore.config.RefloatFieldOverlay
import app.vescape.core.protocol.BoardTransport
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runners.model.MultipleFailureException
import java.util.concurrent.TimeUnit
import kotlin.math.abs

// @parity /modules/vescape-core/ios/protocol/FirmwareProtocolTests.swift
class FirmwareProtocolTest {
  @Test
  fun testFirmwarePairs() {
    val input = System.getenv("VESCAPE_FW_PROTOCOL_CASES")
    assumeTrue("Run bun run test:fw-protocol to start the Virtual Hub", input != null)
    val cases = JSONArray(input)
    check(cases.length() > 0) { "No firmware pairs configured" }
    val client = OkHttpClient.Builder()
      .callTimeout(5, TimeUnit.SECONDS)
      .build()
    val failures = mutableListOf<Throwable>()
    try {
      for (index in 0 until cases.length()) {
        val pair = cases.getJSONObject(index)
        val startNs = System.nanoTime()
        val deadlineNs = startNs + TimeUnit.SECONDS.toNanos(15)
        runCatching {
          checkPair(client, pair, deadlineNs)
          val seconds = (System.nanoTime() - startNs) / 1e9
          writeTestResult(pair.getString("resultPath"), seconds)
        }.onFailure { failures += AssertionError("${pair.getString("label")}: ${it.message}", it) }
      }
    } finally {
      client.dispatcher.executorService.shutdown()
      client.connectionPool.evictAll()
    }
    MultipleFailureException.assertEmpty(failures)
  }

  private fun checkPair(client: OkHttpClient, pair: JSONObject, deadlineNs: Long) {
    HubBoardLink(client, pair.getString("socketUrl"), deadlineNs).use { board ->
      val firmware = pair.getString("firmware")
      board.connect()
      checkHandshake(board, firmware, pair.getString("refloat"))
      checkMotorConfig(board, firmware)
      checkTelemetry(board, pair.getDouble("pitchDeg"))
      val schema = board.readSchema()
      checkConfigWrites(board, schema, firmware)
      val stateRequest = Request.Builder().url(pair.getString("stateUrl")).build()
      val stateCall = client.newCall(stateRequest)
      stateCall.timeout().deadlineNanoTime(deadlineNs)
      stateCall.execute().use { response ->
        check(response.code == 200) { "Could not read Virtual Board state" }
        val state = JSONObject(checkNotNull(response.body).string())
        val backend = state.getJSONObject("board").getJSONObject("backend")
        val lastWrite = backend.optString("lastConfigWrite", "nil")
        check(backend.getString("kind") == "emulated" && lastWrite == "rejected") {
          "Expected firmware to reject bad signature, got $lastWrite"
        }
      }
    }
    check(deadlineNs - System.nanoTime() > 0) { "Firmware pair exceeded its 15 s deadline" }
  }

  private fun checkHandshake(board: HubBoardLink, firmware: String, refloat: String) {
    val fw = board.request(byteArrayOf(COMM_FW_VERSION.toByte()), "FW_VERSION")
    val version = checkNotNull(parseFwVersion(fw)) { "Missing VESC version" }
    if (firmware.isNotEmpty()) {
      check(version.substringBefore(" · ") == "FW $firmware") { "Unexpected VESC version $version" }
    }
    val v1 = board.request(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), REFLOAT_MAGIC.toByte(), REFLOAT_GET_INFO.toByte()),
      "REFLOAT_GET_INFO v1",
    )
    val v2 = board.request(RefloatConfigProtocol.buildGetInfo(BoardTransport.Direct), "REFLOAT_GET_INFO v2")
    val infoV1 = HubBoardLink.decoded(RefloatConfigProtocol.parseGetInfoResponse(v1))
    val infoV2 = HubBoardLink.decoded(RefloatConfigProtocol.parseGetInfoResponse(v2))
    val baseV2 = checkNotNull(RefloatConfigProtocol.normalizeBaseVersion(infoV2.version)) {
      "Invalid Refloat INFO v2 version ${infoV2.version}"
    }
    val parts = baseV2.split(".")
    check(parts.size == 3 && v2.getOrNull(3) == 2.toByte()) { "Expected Refloat INFO v2, got ${infoV2.version}" }
    check(infoV1.version == "Float/Refloat ${parts.take(2).joinToString(".")}") {
      "Unexpected Refloat INFO v1 version ${infoV1.version}"
    }
    if (refloat.isNotEmpty()) {
      check(baseV2 == refloat) { "Expected Refloat $refloat, got ${infoV2.version}" }
    }
  }

  private fun checkMotorConfig(board: HubBoardLink, firmware: String) {
    val reply = board.request(byteArrayOf(COMM_GET_MCCONF.toByte()), "GET_MCCONF")
    when (val decoded = McconfDecoder.decode(reply.copyOfRange(1, reply.size))) {
      is McconfDecodeResult.Decoded -> {
        if (firmware.isNotEmpty()) {
          val expected = "release_" + firmware.replace('.', '_')
          check(decoded.firmware == expected) { "Expected MCCONF layout $expected, got ${decoded.firmware}" }
        }
        check(decoded.values.isNotEmpty() && decoded.values.values.all(Double::isFinite)) {
          "Invalid MCCONF values"
        }
      }
      is McconfDecodeResult.UnknownSignature ->
        error("Unknown MCCONF signature ${decoded.signature} (${decoded.byteCount} bytes)")
      is McconfDecodeResult.Malformed -> error("Invalid MCCONF: ${decoded.reason}")
    }
  }

  private fun checkTelemetry(board: HubBoardLink, pitchDeg: Double) {
    val request = RefloatConfigProtocol.buildGetAllData(BoardTransport.Direct, version = 3)
    val reply = board.request(request, "ALLDATA mode 3")
    check(reply.size >= 55 && reply[3] == 3.toByte()) { "Could not decode ALLDATA mode 3" }
    val value = checkNotNull(parseRefloatGetAllData(reply, avgLatency = null, packetAt = 0, location = null)) {
      "Could not decode ALLDATA mode 3"
    }
    check(abs(value.pitch - pitchDeg) <= 0.1) { "ALLDATA pitch ${value.pitch}, expected $pitchDeg" }
    check(value.batteryVoltage > 0 && value.totalOdometer != null) { "Missing ALLDATA voltage or total odometer" }
  }

  private fun checkConfigWrites(board: HubBoardLink, schema: RefloatConfigSchema, firmware: String) {
    val original = board.readConfig()
    val schemaBytes = schema.fields.lastOrNull()?.let { it.offset + it.type.byteSize }
    check(original.config.size == schemaBytes) { "Custom config byte count disagrees with confxml schema" }
    val values = RefloatConfigFieldDecoder.decodeFieldMap(schema, original.config)
    val kp = values["kp"]
    check(values.size == schema.fields.size && kp is Double) { "Could not decode custom config fields" }
    val updated = RefloatConfigEncoder.encode(schema, original.config, mapOf("kp" to kp + 0.35), RefloatFieldOverlay.empty)
    check(!updated.contentEquals(original.config)) { "Expected a change to the kp wire value" }
    board.writeConfig(updated, original.packageSignature)
    val afterGood = board.readConfig()
    check(afterGood.packageSignature == original.packageSignature) { "Custom config signature changed after write" }
    val verification = RefloatConfigWriteVerifier.verify(schema, updated, afterGood.config)
    if (verification is RefloatConfigWriteVerification.Failure) error(verification.message)
    board.writeRejectedConfig(original.config, original.packageSignature xor 1L, firmware)
    val afterBad = board.readConfig()
    check(afterBad.packageSignature == original.packageSignature && afterBad.config.contentEquals(afterGood.config)) {
      "Bad-signature write changed custom config"
    }
  }
}
