package expo.modules.vescapecore.protocol

import expo.modules.vescapecore.config.McconfDecodeResult
import expo.modules.vescapecore.config.McconfDecoder
import expo.modules.vescapecore.config.RefloatConfigBytes
import expo.modules.vescapecore.config.RefloatConfigEncoder
import expo.modules.vescapecore.config.RefloatConfigFieldDecoder
import expo.modules.vescapecore.config.RefloatConfigProtocol
import expo.modules.vescapecore.config.RefloatConfigProtocolResult
import expo.modules.vescapecore.config.RefloatConfigSchema
import expo.modules.vescapecore.config.RefloatConfigSchemaParser
import expo.modules.vescapecore.config.RefloatConfigWriteVerification
import expo.modules.vescapecore.config.RefloatConfigWriteVerifier
import expo.modules.vescapecore.config.RefloatFieldOverlay
import expo.modules.vescapecore.connection.BoardTransport
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runners.model.MultipleFailureException
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.LinkedBlockingQueue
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
          writeResult(File(pair.getString("resultPath")), seconds)
        }.onFailure { failures += AssertionError("${pair.getString("label")}: ${it.message}", it) }
      }
    } finally {
      client.dispatcher.executorService.shutdown()
      client.connectionPool.evictAll()
    }
    MultipleFailureException.assertEmpty(failures)
  }

  private fun writeResult(result: File, seconds: Double) {
    val path = result.absoluteFile.toPath()
    val temp = Files.createTempFile(path.parent, path.fileName.toString(), ".tmp")
    try {
      temp.toFile().writeText(seconds.toString())
      Files.move(temp, path, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    } finally {
      Files.deleteIfExists(temp)
    }
  }

  private fun checkPair(client: OkHttpClient, pair: JSONObject, deadlineNs: Long) {
    BoardConnection(client, pair.getString("socketUrl"), deadlineNs).use { board ->
      val firmware = pair.getString("firmware")
      board.connect()
      checkHandshake(board, firmware, pair.getString("refloat"))
      checkMotorConfig(board, firmware)
      checkTelemetry(board, pair.getDouble("pitchDeg"))
      val schema = readSchema(board)
      checkConfigWrites(board, schema)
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

  private fun checkHandshake(board: BoardConnection, firmware: String, refloat: String) {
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
    val infoV1 = decoded(RefloatConfigProtocol.parseGetInfoResponse(v1))
    val infoV2 = decoded(RefloatConfigProtocol.parseGetInfoResponse(v2))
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

  private fun checkMotorConfig(board: BoardConnection, firmware: String) {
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

  private fun checkTelemetry(board: BoardConnection, pitchDeg: Double) {
    val request = RefloatConfigProtocol.buildGetAllData(BoardTransport.Direct, version = 3)
    val reply = board.request(request, "ALLDATA mode 3")
    check(reply.size >= 55 && reply[3] == 3.toByte()) { "Could not decode ALLDATA mode 3" }
    val value = checkNotNull(parseRefloatGetAllData(reply, avgLatency = null, packetAt = 0, location = null)) {
      "Could not decode ALLDATA mode 3"
    }
    check(abs(value.pitch - pitchDeg) <= 0.1) { "ALLDATA pitch ${value.pitch}, expected $pitchDeg" }
    check(value.batteryVoltage > 0 && value.totalOdometer != null) { "Missing ALLDATA voltage or total odometer" }
  }

  private fun readSchema(board: BoardConnection): RefloatConfigSchema {
    val sliceBytes = 400
    val buffer = ByteArrayOutputStream()
    var total = sliceBytes
    do {
      val offset = buffer.size()
      val length = minOf(sliceBytes, total - offset)
      val request = RefloatConfigProtocol.buildGetCustomConfigXml(BoardTransport.Direct, 0, length, offset)
      val reply = board.request(request, "GET_CUSTOM_CONFIG_XML at $offset")
      val chunk = decoded(RefloatConfigProtocol.parseCustomConfigXmlResponse(reply))
      check(chunk.confInd == 0 && chunk.offset == offset && chunk.chunk.isNotEmpty() &&
        chunk.chunk.size == minOf(length, chunk.totalLength - offset)) { "Invalid confxml slice at $offset" }
      check(chunk.totalLength > 4 && (offset == 0 || chunk.totalLength == total)) { "Invalid confxml total length" }
      total = chunk.totalLength
      buffer.write(chunk.chunk)
    } while (buffer.size() < total)
    val blob = buffer.toByteArray()
    check(blob.size == total) { "Incomplete confxml download" }
    check(blob.size >= 6 && blob[4] == 0x78.toByte() && VescNumeric.uint16(blob, 4) % 31 == 0) {
      "Expected zlib-compressed confxml after the length header"
    }
    val schema = RefloatConfigSchemaParser.parse(blob)
    check(schema.rawXml.toByteArray(Charsets.UTF_8).size.toLong() == VescNumeric.uint32(blob, 0)) {
      "Inflated confxml has the wrong length"
    }
    return schema
  }

  private fun checkConfigWrites(board: BoardConnection, schema: RefloatConfigSchema) {
    fun read(): RefloatConfigBytes {
      val request = RefloatConfigProtocol.buildGetCustomConfig(BoardTransport.Direct, 0)
      val reply = board.request(request, "GET_CUSTOM_CONFIG")
      val config = decoded(RefloatConfigProtocol.parseCustomConfigResponse(reply))
      check(config.confInd == 0) { "Unexpected custom config index" }
      return config
    }

    fun write(bytes: ByteArray, signature: Long) {
      val request = RefloatConfigProtocol.buildSetCustomConfig(BoardTransport.Direct, 0, signature, bytes)
      val reply = board.request(request, "SET_CUSTOM_CONFIG")
      decoded(RefloatConfigProtocol.parseSetCustomConfigResponse(reply))
    }

    val original = read()
    val schemaBytes = schema.fields.lastOrNull()?.let { it.offset + it.type.byteSize }
    check(original.config.size == schemaBytes) { "Custom config byte count disagrees with confxml schema" }
    val values = RefloatConfigFieldDecoder.decodeFieldMap(schema, original.config)
    val kp = values["kp"]
    check(values.size == schema.fields.size && kp is Double) { "Could not decode custom config fields" }
    val updated = RefloatConfigEncoder.encode(schema, original.config, mapOf("kp" to kp + 0.35), RefloatFieldOverlay.empty)
    check(!updated.contentEquals(original.config)) { "Expected a change to the kp wire value" }
    write(updated, original.packageSignature)
    val afterGood = read()
    check(afterGood.packageSignature == original.packageSignature) { "Custom config signature changed after write" }
    val verification = RefloatConfigWriteVerifier.verify(schema, updated, afterGood.config)
    if (verification is RefloatConfigWriteVerification.Failure) error(verification.message)
    write(original.config, original.packageSignature xor 1L)
    val afterBad = read()
    check(afterBad.packageSignature == original.packageSignature && afterBad.config.contentEquals(afterGood.config)) {
      "Bad-signature write changed custom config"
    }
  }

  private fun <T> decoded(result: RefloatConfigProtocolResult<T>): T = when (result) {
    is RefloatConfigProtocolResult.Success -> result.value
    is RefloatConfigProtocolResult.Failure -> error(result.message)
  }

  private class BoardConnection(
    client: OkHttpClient,
    url: String,
    private val deadlineNs: Long,
  ) : WebSocketListener(), Closeable {
    private val messages = LinkedBlockingQueue<Any>()
    private val frames = VescPacketReassembler()
    private val socket = client.newWebSocket(Request.Builder().url(url).build(), this)

    override fun onMessage(webSocket: WebSocket, text: String) {
      messages.add(text)
    }

    override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
      messages.add(bytes)
    }

    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
      messages.add(t)
    }

    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
      messages.add(IllegalStateException("WebSocket closed ($code): $reason"))
    }

    override fun close() {
      socket.cancel()
    }

    fun connect() {
      check(socket.send("""{"type":"hello","platform":"android"}""")) { "Could not send hello" }
      check(socket.send("""{"type":"connect"}""")) { "Could not send connect" }
      while (true) {
        val message = receive()
        check(message is String) { "Received VESC data before link ready" }
        if (messageType(message) == "ready") return
      }
    }

    fun request(payload: ByteArray, label: String): ByteArray {
      try {
        check(socket.send(VescPacketCodec.encode(payload).toByteString())) { "Could not send VESC packet" }
        while (true) {
          when (val message = receive()) {
            is ByteString -> {
              val packets = frames.feed(message.toByteArray())
              if (packets.isEmpty()) continue
              check(packets.size == 1 && packets[0].firstOrNull() == payload.first()) { "Unexpected VESC reply" }
              return packets[0]
            }
            is String -> messageType(message)
          }
        }
      } catch (error: Exception) {
        throw IllegalStateException("$label: ${error.message}", error)
      }
    }

    private fun receive(): Any {
      val remainingNs = deadlineNs - System.nanoTime()
      check(remainingNs > 0) { "Firmware pair exceeded its 15 s deadline" }
      val message = checkNotNull(messages.poll(minOf(remainingNs, TimeUnit.SECONDS.toNanos(5)), TimeUnit.NANOSECONDS)) {
        "Timed out waiting for WebSocket data"
      }
      if (message is Throwable) throw message
      return message
    }

    private fun messageType(text: String): String {
      val type = JSONObject(text).optString("type")
      check(type != "lost") { "Link lost: $text" }
      return type
    }
  }
}
