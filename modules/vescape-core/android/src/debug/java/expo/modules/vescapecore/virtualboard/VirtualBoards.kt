package expo.modules.vescapecore.virtualboard

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.MainThread
import androidx.annotation.WorkerThread
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.protocol.VescPacketCodec
import expo.modules.vescapecore.reconnect.ReconnectScanMatch
import expo.modules.vescapecore.replay.ReplayLocation
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject

private const val LINK_LOST_STATUS = 8
private const val REOPEN_DELAY_MS = 1_000L
private const val MAX_REOPEN_DELAY_MS = 15_000L
private const val NORMAL_CLOSURE = 1000
private const val APP_REPLACED_CLOSE = 4409
private const val BOARD_REMOVED_CLOSE = 4404
private const val HTTP_NOT_FOUND = 404

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualBoards`
 */
internal object VirtualBoards {
    fun settings(context: Context): VirtualHubSettings = VirtualHubStore.settings(context)

    fun setMetroHost(context: Context, host: String?): VirtualHubSettings = VirtualHubStore.setMetroHost(context, host)

    fun setOverrideUrl(context: Context, url: String?): VirtualHubSettings? = VirtualHubStore.setOverrideUrl(context, url)

    fun create(
        context: Context,
        deviceId: String,
        handler: Handler,
        listener: SessionTransportListener,
        dispatchListener: ((() -> Unit) -> Unit),
        onLocation: (ReplayLocation) -> Unit,
    ): VirtualBoardLink? = RemoteVirtualBoard(context, deviceId, handler, listener, dispatchListener, onLocation)

    fun scan(
        context: Context,
        handler: Handler,
        onDevice: (VirtualHubDevice) -> Unit,
        onDeviceLost: (String) -> Unit,
    ): VirtualHubScan? = VirtualHubClient(context, handler, onDevice, onDeviceLost)
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/RemoteVirtualBoard.swift
 */
internal class RemoteVirtualBoard(
    context: Context,
    private val deviceId: String,
    private val handler: Handler,
    private val listener: SessionTransportListener,
    private val dispatchListener: ((() -> Unit) -> Unit),
    private val onLocation: (ReplayLocation) -> Unit,
    private val sockets: WebSocket.Factory = virtualHubHttp,
) : VirtualBoardLink {
    private val context = context.applicationContext
    private var socket: WebSocket? = null
    private var socketOpen = false
    private var socketAnnounced = false
    private var closed = false
    private var wantLink = false
    private var reopenDelayMs = REOPEN_DELAY_MS

    @Volatile
    private var linked = false
    private var link = 0
    private var scan: Pair<String, (ReconnectScanMatch) -> Unit>? = null

    override fun connect(deviceId: String) {
        onHandler {
            val wasActive = linked || wantLink
            link += 1
            linked = false
            wantLink = true
            if (wasActive) sendText("disconnect")
            sendText("connect")
        }
    }

    override fun sendPayload(payload: ByteArray, tag: String?): Boolean {
        if (!linked) return false
        return socket?.send(VescPacketCodec.encode(payload).toByteString()) ?: false
    }

    override fun sendRemoteInput(payload: ByteArray, urgent: Boolean): Boolean = sendPayload(payload)

    override fun disconnect(intentional: Boolean) {
        onHandler {
            val wasActive = linked || wantLink
            link += 1
            linked = false
            wantLink = false
            if (wasActive) sendText("disconnect")
        }
    }

    override fun hasScanner(): Boolean = true

    override fun startScan(
        targetId: String,
        onFound: (ReconnectScanMatch) -> Unit,
        onFailed: (errorCode: Int) -> Unit,
    ): Boolean {
        onHandler {
            scan = targetId to onFound
            sendText("scan")
        }
        return true
    }

    override fun stopScan() {
        onHandler {
            scan = null
            sendText("stop-scan")
        }
    }

    override fun close() {
        onHandler {
            closed = true
            link += 1
            linked = false
            wantLink = false
            scan = null
            socket?.close(NORMAL_CLOSURE, null)
            socket = null
        }
    }

    @MainThread
    private fun openSocket() {
        if (closed || socket != null) return
        val url = VirtualHubStore.endpoint(context, "board")?.newBuilder()?.addQueryParameter("id", deviceId)?.build()
        if (url == null) {
            scheduleReopen()
            return
        }
        if (!socketAnnounced) Log.d(VESC_SESSION_TAG, "virtual board socket open id=$deviceId url=${url.host}:${url.port}")
        socketAnnounced = true
        socket = sockets.newWebSocket(Request.Builder().url(url).build(), socketListener)
    }

    @MainThread
    private fun scheduleReopen() {
        if (closed) return
        handler.postDelayed({ openSocket() }, reopenDelayMs)
        reopenDelayMs = (reopenDelayMs * 2).coerceAtMost(MAX_REOPEN_DELAY_MS)
    }

    @MainThread
    private fun sendText(type: String, extra: Map<String, Any?> = emptyMap()) {
        if (!socketOpen) return
        socket?.send(JSONObject(extra + ("type" to type)).toString())
    }

    @MainThread
    private fun onSocketOpen() {
        socketOpen = true
        reopenDelayMs = REOPEN_DELAY_MS
        sendText("hello", mapOf("platform" to "android"))
        if (wantLink) sendText("connect")
        if (scan != null) sendText("scan")
    }

    @MainThread
    private fun onSocketLost(reason: String, code: Int? = null) {
        if (socketOpen) Log.w(VESC_SESSION_TAG, "virtual board socket lost id=$deviceId reason=$reason")
        socketOpen = false
        socket = null
        when (code) {
            APP_REPLACED_CLOSE -> goneFor("Virtual Board taken over by another app")
            BOARD_REMOVED_CLOSE, HTTP_NOT_FOUND -> goneFor("Virtual Board removed from the Virtual Hub")
            else -> {
                if (linked || wantLink) loseLink(LINK_LOST_STATUS)
                scheduleReopen()
            }
        }
    }

    @MainThread
    private fun goneFor(message: String) {
        Log.w(VESC_SESSION_TAG, "virtual board $deviceId gone: $message")
        closed = true
        scan = null
        link += 1
        linked = false
        wantLink = false
        val current = link
        dispatch(current) { onTransportFailure(VirtualBoardError.GONE, message) }
    }

    @MainThread
    private fun loseLink(status: Int) {
        link += 1
        linked = false
        wantLink = false
        dispatch(link) { onTransportDisconnected(intentional = false, status = status, message = null) }
    }

    @MainThread
    private fun onText(text: String) {
        val message = try {
            JSONObject(text)
        } catch (error: Exception) {
            Log.w(VESC_SESSION_TAG, "virtual board message unreadable: ${error.message}")
            return
        }
        when (message.optString("type")) {
            "ready" -> if (wantLink) {
                linked = true
                val current = link
                dispatch(current) { onTransportConnected() }
                dispatch(current) { onTransportSubscribing() }
                dispatch(current) { onTransportReady() }
            }
            "lost" -> if (linked || wantLink) loseLink(message.optInt("status", LINK_LOST_STATUS))
            "found" -> scan?.let { (targetId, onFound) ->
                scan = null
                onFound(ReconnectScanMatch(targetId, rssi = message.optInt("rssi").takeIf { message.has("rssi") }))
            }
            "fix" -> message.optJSONObject("fix")?.let { fix -> onLocation(fix.toLocation()) }
        }
    }

    @MainThread
    private fun onBinary(bytes: ByteArray) {
        if (linked) dispatch(link) { onTransportBytes(bytes) }
    }

    private fun dispatch(queuedOn: Int, call: SessionTransportListener.() -> Unit) {
        dispatchListener { if (link == queuedOn) listener.call() }
    }

    private fun onHandler(block: () -> Unit) {
        if (Looper.myLooper() == handler.looper) block() else handler.post(block)
    }

    private fun isCurrent(ws: WebSocket): Boolean = ws === socket

    private val socketListener = object : WebSocketListener() {
        @WorkerThread
        override fun onOpen(webSocket: WebSocket, response: Response) {
            handler.post { if (isCurrent(webSocket)) onSocketOpen() }
        }

        @WorkerThread
        override fun onMessage(webSocket: WebSocket, text: String) {
            handler.post { if (isCurrent(webSocket)) onText(text) }
        }

        @WorkerThread
        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            val chunk = bytes.toByteArray()
            handler.post { if (isCurrent(webSocket)) onBinary(chunk) }
        }

        @WorkerThread
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(NORMAL_CLOSURE, null)
        }

        @WorkerThread
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            handler.post { if (isCurrent(webSocket)) onSocketLost("closed $code", code) }
        }

        @WorkerThread
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            val status = response?.code
            handler.post { if (isCurrent(webSocket)) onSocketLost(t.message ?: "failure", status) }
        }
    }

    init {
        onHandler { openSocket() }
    }
}

private fun JSONObject.optNumber(key: String): Double? =
    if (has(key) && !isNull(key)) optDouble(key).takeIf { !it.isNaN() } else null

private fun JSONObject.toLocation(): ReplayLocation = ReplayLocation(
    t = 0L,
    latitude = getDouble("latitude"),
    longitude = getDouble("longitude"),
    speedMps = optNumber("speedMps")?.toFloat(),
    bearingDeg = optNumber("bearingDeg")?.toFloat(),
    accuracyM = optNumber("accuracyM")?.toFloat(),
    altitudeM = optNumber("altitudeM"),
)
