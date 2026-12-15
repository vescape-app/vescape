package expo.modules.vescapecore.virtualboard

import android.content.Context
import android.os.Handler
import android.util.Log
import androidx.annotation.MainThread
import app.vescape.core.battery.ExternalBatteryError
import app.vescape.core.battery.ExternalBatteryTransport
import app.vescape.core.battery.ExternalBatteryTransportListener
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import okhttp3.Request
import okhttp3.WebSocket
import okio.ByteString.Companion.toByteString
import org.json.JSONException
import org.json.JSONObject

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualBatteries`
 */
internal object VirtualBatteries {
    fun create(context: Context, handler: Handler, deviceId: String): ExternalBatteryTransport? =
        if (deviceId.startsWith(VIRTUAL_BATTERY_ID_PREFIX)) RemoteVirtualBattery(context, handler, deviceId) else null

    fun scan(context: Context, handler: Handler, onDevice: (VirtualHubDevice) -> Unit): VirtualHubScan? =
        VirtualHubClient(context, handler, VirtualHubDeviceKind.BATTERY, onDevice, onDeviceLost = {})
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/RemoteVirtualBattery.swift
 */
@MainThread
internal class RemoteVirtualBattery(
    context: Context,
    private val handler: Handler,
    private val deviceId: String,
    private val sockets: WebSocket.Factory = virtualHubHttp,
) : ExternalBatteryTransport {
    private val context = context.applicationContext
    private var listener: ExternalBatteryTransportListener? = null
    private var socket: WebSocket? = null
    private var ready = false

    override fun connect(listener: ExternalBatteryTransportListener) {
        disconnect()
        this.listener = listener
        val url = VirtualHubStore.endpoint(context, "battery")?.newBuilder()?.addQueryParameter("id", deviceId)?.build()
            ?: return onLost("no Virtual Hub address", null)
        socket = sockets.newWebSocket(Request.Builder().url(url).build(), socketListener)
    }

    override fun write(payload: ByteArray) {
        socket?.send(payload.toByteString())
    }

    override fun readRssi() {
        socket?.send(JSONObject(mapOf("type" to "rssi")).toString())
    }

    override fun disconnect() {
        listener = null
        ready = false
        socket?.cancel()
        socket = null
    }

    private fun onText(text: String) {
        val message = try {
            JSONObject(text)
        } catch (error: JSONException) {
            Log.w(VESC_SESSION_TAG, "virtual battery message unreadable: ${error.message}")
            return
        }
        when (message.optString("type")) {
            "ready" -> {
                ready = true
                listener?.onTransportReady()
            }
            "rssi" -> listener?.onTransportRssi(message.optInt("rssi"))
        }
    }

    private fun onLost(reason: String, @Suppress("UNUSED_PARAMETER") code: Int?) {
        Log.w(VESC_SESSION_TAG, "virtual battery lost id=$deviceId reason=$reason")
        val closing = listener
        val error = if (ready) ExternalBatteryError.DISCONNECTED else ExternalBatteryError.CONNECT_FAILED
        disconnect()
        closing?.onTransportClosed(error)
    }

    private val socketListener = VirtualHubSocketListener(
        handler,
        isCurrent = { it === socket },
        onText = ::onText,
        onBinary = { listener?.onTransportBytes(it) },
        onLost = ::onLost,
    )
}
