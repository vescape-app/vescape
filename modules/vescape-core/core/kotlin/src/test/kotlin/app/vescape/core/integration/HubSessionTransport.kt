package app.vescape.core.integration

import app.vescape.core.connection.SessionTransport
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.protocol.VescPacketCodec
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.URI
import java.net.http.HttpClient
import java.net.http.WebSocket
import java.nio.ByteBuffer
import java.util.concurrent.CompletableFuture
import java.util.concurrent.CompletionStage
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

internal class ExecutorScheduler(
    private val executor: ScheduledExecutorService,
    private val onError: (Throwable) -> Unit,
) : Scheduler {
    override fun post(block: () -> Unit): Cancellable = postDelayed(0L, block)

    override fun postDelayed(delayMs: Long, block: () -> Unit): Cancellable {
        val task = executor.schedule({ guarded(block) }, delayMs, TimeUnit.MILLISECONDS)
        return Cancellable { task.cancel(false) }
    }

    private fun guarded(block: () -> Unit) {
        try {
            block()
        } catch (error: Throwable) {
            onError(error)
        }
    }
}

/**
 * @parity /modules/vescape-core/core/swift/integration/CoreSessionHubTests.swift `HubSessionTransport`
 */
internal class HubSessionTransport(
    socketUrl: URI,
    private val scheduler: Scheduler,
    private val listener: SessionTransportListener,
) : SessionTransport {
    private val socket: CompletableFuture<WebSocket> = HttpClient.newHttpClient()
        .newWebSocketBuilder()
        .buildAsync(socketUrl, Inbound())
    private var sending: CompletableFuture<WebSocket> = socket.thenCompose { it.sendText(HELLO, true) }
    private var wantLink = false
    private var linked = false
    private var link = 0
    private var closed = false

    override fun connect(deviceId: String) {
        link += 1
        linked = false
        wantLink = true
        sendText("connect")
    }

    override fun disconnect(intentional: Boolean) {
        val wasActive = linked || wantLink
        link += 1
        linked = false
        wantLink = false
        if (wasActive) sendText("disconnect")
    }

    override fun close() {
        if (closed) return
        closed = true
        link += 1
        linked = false
        wantLink = false
        send { it.sendClose(WebSocket.NORMAL_CLOSURE, "") }
    }

    override fun sendPayload(payload: ByteArray, tag: String?): Boolean {
        if (!linked) return false
        val frame = ByteBuffer.wrap(VescPacketCodec.encode(payload))
        send { it.sendBinary(frame, true) }
        return true
    }

    override fun sendRemoteInput(payload: ByteArray, urgent: Boolean): Boolean = sendPayload(payload)

    private fun sendText(type: String) = send { it.sendText(JSONObject().put("type", type).toString(), true) }

    private fun send(operation: (WebSocket) -> CompletableFuture<WebSocket>) {
        sending = sending.thenCompose(operation)
    }

    private fun onText(text: String) {
        val message = JSONObject(text)
        when (message.optString("type")) {
            "ready" -> {
                if (!wantLink) return
                linked = true
                val current = link
                dispatch(current) { it.onTransportConnected() }
                dispatch(current) { it.onTransportSubscribing() }
                dispatch(current) { it.onTransportReady() }
            }
            "lost" -> {
                if (!linked && !wantLink) return
                link += 1
                linked = false
                wantLink = false
                val status = if (message.has("status")) message.getInt("status") else null
                listener.onTransportDisconnected(false, status, message.optString("message", "Virtual Board link lost"))
            }
        }
    }

    private fun onBinary(bytes: ByteArray) {
        if (!linked) return
        dispatch(link) { it.onTransportBytes(bytes) }
    }

    private fun onSocketLost(reason: String) {
        if (closed) return
        closed = true
        if (!linked && !wantLink) return
        link += 1
        linked = false
        wantLink = false
        listener.onTransportFailure("virtual_hub_unreachable", reason)
    }

    private fun dispatch(queuedOn: Int, call: (SessionTransportListener) -> Unit) {
        scheduler.post { if (link == queuedOn) call(listener) }
    }

    private inner class Inbound : WebSocket.Listener {
        private val text = StringBuilder()
        private val binary = ByteArrayOutputStream()

        override fun onText(webSocket: WebSocket, data: CharSequence, last: Boolean): CompletionStage<*>? {
            text.append(data)
            if (last) {
                val message = text.toString()
                text.setLength(0)
                scheduler.post { onText(message) }
            }
            webSocket.request(1)
            return null
        }

        override fun onBinary(webSocket: WebSocket, data: ByteBuffer, last: Boolean): CompletionStage<*>? {
            val chunk = ByteArray(data.remaining())
            data.get(chunk)
            binary.write(chunk)
            if (last) {
                val bytes = binary.toByteArray()
                binary.reset()
                scheduler.post { onBinary(bytes) }
            }
            webSocket.request(1)
            return null
        }

        override fun onClose(webSocket: WebSocket, statusCode: Int, reason: String): CompletionStage<*>? {
            scheduler.post { onSocketLost("Virtual Hub closed the socket ($statusCode $reason)") }
            return null
        }

        override fun onError(webSocket: WebSocket, error: Throwable) {
            scheduler.post { onSocketLost(error.message ?: error.javaClass.simpleName) }
        }
    }

    private companion object {
        const val HELLO = """{"type":"hello","platform":"jvm"}"""
    }
}
