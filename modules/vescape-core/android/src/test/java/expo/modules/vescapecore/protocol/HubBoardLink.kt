package expo.modules.vescapecore.protocol

import app.vescape.core.protocol.VescNumeric
import app.vescape.core.protocol.VescPacketCodec
import app.vescape.core.protocol.VescPacketReassembler
import app.vescape.core.config.RefloatConfigBytes
import app.vescape.core.config.RefloatConfigProtocol
import app.vescape.core.config.RefloatConfigProtocolResult
import expo.modules.vescapecore.config.RefloatConfigSchema
import expo.modules.vescapecore.config.RefloatConfigSchemaParser
import app.vescape.core.protocol.BoardTransport
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * @parity /modules/vescape-core/ios/protocol/HubBoardLink.swift `writeTestResult`
 */
internal fun writeTestResult(path: String, seconds: Double) {
    val target = File(path).absoluteFile.toPath()
    val temp = Files.createTempFile(target.parent, target.fileName.toString(), ".tmp")
    try {
        temp.toFile().writeText(seconds.toString())
        Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
    } finally {
        Files.deleteIfExists(temp)
    }
}

/**
 * @parity /modules/vescape-core/ios/protocol/HubBoardLink.swift `HubBoardLink`
 */
internal class HubBoardLink(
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
                        check(packets.size == 1 && packets[0].firstOrNull() == payload.first()) {
                            "Unexpected VESC reply"
                        }
                        return packets[0]
                    }
                    is String -> messageType(message)
                }
            }
        } catch (error: Exception) {
            throw IllegalStateException("$label: ${error.message}", error)
        }
    }

    fun readSchema(): RefloatConfigSchema {
        val sliceBytes = 400
        val buffer = ByteArrayOutputStream()
        var total = sliceBytes
        do {
            val offset = buffer.size()
            val length = minOf(sliceBytes, total - offset)
            val request = RefloatConfigProtocol.buildGetCustomConfigXml(BoardTransport.Direct, 0, length, offset)
            val reply = request(request, "GET_CUSTOM_CONFIG_XML at $offset")
            val chunk = decoded(RefloatConfigProtocol.parseCustomConfigXmlResponse(reply))
            check(
                chunk.confInd == 0 && chunk.offset == offset && chunk.chunk.isNotEmpty() &&
                    chunk.chunk.size == minOf(length, chunk.totalLength - offset),
            ) { "Invalid confxml slice at $offset" }
            check(chunk.totalLength > 4 && (offset == 0 || chunk.totalLength == total)) {
                "Invalid confxml total length"
            }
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

    fun readConfig(): RefloatConfigBytes {
        val request = RefloatConfigProtocol.buildGetCustomConfig(BoardTransport.Direct, 0)
        val config = decoded(RefloatConfigProtocol.parseCustomConfigResponse(request(request, "GET_CUSTOM_CONFIG")))
        check(config.confInd == 0) { "Unexpected custom config index" }
        return config
    }

    fun writeConfig(bytes: ByteArray, signature: Long) {
        val request = RefloatConfigProtocol.buildSetCustomConfig(BoardTransport.Direct, 0, signature, bytes)
        decoded(RefloatConfigProtocol.parseSetCustomConfigResponse(request(request, "SET_CUSTOM_CONFIG")))
    }

    fun writeRejectedConfig(bytes: ByteArray, signature: Long, firmware: String) {
        if (firmware.substringBefore('.').toIntOrNull()?.let { it < 8 } != false) {
            writeConfig(bytes, signature)
            return
        }
        val request = RefloatConfigProtocol.buildSetCustomConfig(BoardTransport.Direct, 0, signature, bytes)
        check(socket.send(VescPacketCodec.encode(request).toByteString())) { "Could not send VESC packet" }
        readConfig()
    }

    private fun receive(): Any {
        val remainingNs = deadlineNs - System.nanoTime()
        check(remainingNs > 0) { "Board link exceeded its deadline" }
        val message = checkNotNull(
            messages.poll(minOf(remainingNs, TimeUnit.SECONDS.toNanos(5)), TimeUnit.NANOSECONDS),
        ) { "Timed out waiting for WebSocket data" }
        if (message is Throwable) throw message
        return message
    }

    private fun messageType(text: String): String {
        val type = JSONObject(text).optString("type")
        check(type != "lost") { "Link lost: $text" }
        return type
    }

    companion object {
        fun <T> decoded(result: RefloatConfigProtocolResult<T>): T = when (result) {
            is RefloatConfigProtocolResult.Success -> result.value
            is RefloatConfigProtocolResult.Failure -> error(result.message)
        }
    }
}
