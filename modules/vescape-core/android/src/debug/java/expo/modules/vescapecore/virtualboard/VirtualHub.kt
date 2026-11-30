package expo.modules.vescapecore.virtualboard

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import androidx.annotation.WorkerThread
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import java.util.concurrent.TimeUnit
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject

private const val PREFS_NAME = "vescape_virtual_hub"
private const val KEY_DEFAULT_URL = "defaultUrl"
private const val KEY_OVERRIDE_URL = "overrideUrl"
private const val HUB_PORT = 7878
private const val EMULATOR_HOST_LOOPBACK = "10.0.2.2"
private const val HUB_RETRY_MS = 2_000L
private const val PING_INTERVAL_SECONDS = 5L
private const val NORMAL_CLOSURE = 1000
private val LOOPBACK_HOSTS = setOf("localhost", "127.0.0.1", "::1", "[::1]")

internal val virtualHubHttp: OkHttpClient by lazy {
    OkHttpClient.Builder()
        .pingInterval(PING_INTERVAL_SECONDS, TimeUnit.SECONDS)
        .build()
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualHub.swift `VirtualHubStore`
 * @platform-diff An Android Emulator reaches the Mac's loopback at 10.0.2.2, so a loopback Metro
 * host maps there; the iOS Simulator shares the Mac's loopback.
 */
internal object VirtualHubStore {
    @AnyThread
    fun settings(context: Context): VirtualHubSettings {
        val prefs = prefs(context)
        val defaultUrl = prefs.getString(KEY_DEFAULT_URL, null)
        val overrideUrl = prefs.getString(KEY_OVERRIDE_URL, null)
        return VirtualHubSettings(
            available = true,
            url = overrideUrl ?: defaultUrl,
            defaultUrl = defaultUrl,
            overrideUrl = overrideUrl,
        )
    }

    @AnyThread
    fun url(context: Context): String? = settings(context).url

    @AnyThread
    fun setMetroHost(context: Context, host: String?): VirtualHubSettings {
        val defaultUrl = host?.trim()?.takeIf { it.isNotEmpty() }?.let { "http://${reachableHost(it)}:$HUB_PORT" }
        prefs(context).edit().putString(KEY_DEFAULT_URL, defaultUrl).apply()
        return settings(context)
    }

    @AnyThread
    fun setOverrideUrl(context: Context, url: String?): VirtualHubSettings {
        val overrideUrl = url?.trim()?.trimEnd('/')?.takeIf { it.isNotEmpty() }
        prefs(context).edit().putString(KEY_OVERRIDE_URL, overrideUrl).apply()
        return settings(context)
    }

    @AnyThread
    fun endpoint(context: Context, path: String): HttpUrl? = url(context)?.let { "$it$path".toHttpUrlOrNull() }

    private fun reachableHost(host: String): String =
        if (host.lowercase() in LOOPBACK_HOSTS && isEmulator()) EMULATOR_HOST_LOOPBACK else host

    private fun isEmulator(): Boolean =
        Build.FINGERPRINT.startsWith("generic") ||
            Build.FINGERPRINT.contains("emulator") ||
            Build.HARDWARE == "goldfish" ||
            Build.HARDWARE == "ranchu" ||
            Build.PRODUCT.contains("sdk")

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualHub.swift `VirtualHubClient`
 */
internal class VirtualHubClient(
    context: Context,
    private val handler: Handler,
    private val onDevice: (VirtualHubDevice) -> Unit,
    private val sockets: WebSocket.Factory = virtualHubHttp,
) : VirtualHubScan {
    private val context = context.applicationContext
    private var socket: WebSocket? = null
    private var active = true
    private var reachable = false

    init {
        onHandler { open() }
    }

    override fun stop() {
        onHandler {
            active = false
            socket?.close(NORMAL_CLOSURE, null)
            socket = null
        }
    }

    @MainThread
    private fun open() {
        if (!active || socket != null) return
        val url = VirtualHubStore.endpoint(context, "/hub")
        if (url == null) {
            retry()
            return
        }
        socket = sockets.newWebSocket(Request.Builder().url(url).build(), socketListener)
    }

    @MainThread
    private fun retry() {
        if (active) handler.postDelayed({ open() }, HUB_RETRY_MS)
    }

    @MainThread
    private fun onOpen() {
        if (!reachable) Log.d(VESC_SESSION_TAG, "virtual hub reachable")
        reachable = true
    }

    @MainThread
    private fun onLost(reason: String) {
        socket = null
        if (reachable) Log.w(VESC_SESSION_TAG, "virtual hub lost reason=$reason")
        reachable = false
        retry()
    }

    @MainThread
    private fun onText(text: String) {
        val message = try {
            JSONObject(text)
        } catch (error: Exception) {
            Log.w(VESC_SESSION_TAG, "virtual hub message unreadable: ${error.message}")
            return
        }
        if (message.optString("type") != "advertise") return
        val board = message.optJSONObject("board") ?: return
        val id = board.optString("id")
        if (!isVirtualBoardId(id) || !board.optBoolean("powered", true)) return
        onDevice(VirtualHubDevice(id = id, name = board.optString("name", id), rssi = board.optInt("rssi", -60)))
    }

    private fun onHandler(block: () -> Unit) {
        if (Looper.myLooper() == handler.looper) block() else handler.post(block)
    }

    private fun isCurrent(ws: WebSocket): Boolean = ws === socket

    private val socketListener = object : WebSocketListener() {
        @WorkerThread
        override fun onOpen(webSocket: WebSocket, response: Response) {
            handler.post { if (isCurrent(webSocket)) onOpen() }
        }

        @WorkerThread
        override fun onMessage(webSocket: WebSocket, text: String) {
            handler.post { if (isCurrent(webSocket)) onText(text) }
        }

        @WorkerThread
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(NORMAL_CLOSURE, null)
        }

        @WorkerThread
        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            handler.post { if (isCurrent(webSocket)) onLost("closed $code") }
        }

        @WorkerThread
        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            handler.post { if (isCurrent(webSocket)) onLost(t.message ?: "failure") }
        }
    }
}
