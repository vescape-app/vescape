package expo.modules.vescapecore.virtualboard

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import androidx.annotation.WorkerThread
import expo.modules.vescapecore.replay.ReplayLocation
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import java.util.concurrent.TimeUnit
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import org.json.JSONObject

private const val PREFS_NAME = "vescape_virtual_hub"
private const val KEY_DEFAULT_URL = "defaultUrl"
private const val KEY_OVERRIDE_URL = "overrideUrl"
private const val HUB_PORT = 7878
private const val EMULATOR_HOST_LOOPBACK = "10.0.2.2"
private const val HUB_RETRY_MS = 2_000L
private const val WORLD_MAX_RETRY_MS = 10_000L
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
    fun setOverrideUrl(context: Context, url: String?): VirtualHubSettings? {
        val trimmed = url?.trim()?.trimEnd('/')?.takeIf { it.isNotEmpty() }
        val overrideUrl = trimmed?.let { hubBaseUrl(it) ?: return null }
        prefs(context).edit().putString(KEY_OVERRIDE_URL, overrideUrl).apply()
        return settings(context)
    }

    @AnyThread
    fun endpoint(context: Context, segment: String): HttpUrl? =
        url(context)?.toHttpUrlOrNull()?.newBuilder()?.addPathSegment(segment)?.build()

    private fun hubBaseUrl(candidate: String): String? {
        val parsed = candidate.toHttpUrlOrNull() ?: return null
        return candidate.takeIf { parsed.query == null && parsed.fragment == null && parsed.username.isEmpty() }
    }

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

internal class VirtualHubSocketListener(
    private val handler: Handler,
    private val isCurrent: (WebSocket) -> Boolean,
    private val onOpen: () -> Unit = {},
    private val onText: (String) -> Unit,
    private val onBinary: (ByteArray) -> Unit = {},
    private val onLost: (reason: String, code: Int?) -> Unit,
) : WebSocketListener() {
    @WorkerThread
    override fun onOpen(webSocket: WebSocket, response: Response) = post(webSocket) { onOpen() }

    @WorkerThread
    override fun onMessage(webSocket: WebSocket, text: String) = post(webSocket) { onText(text) }

    @WorkerThread
    override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
        val chunk = bytes.toByteArray()
        post(webSocket) { onBinary(chunk) }
    }

    @WorkerThread
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
        webSocket.close(NORMAL_CLOSURE, null)
    }

    @WorkerThread
    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) =
        post(webSocket) { onLost("closed $code", code) }

    @WorkerThread
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
        val status = response?.code
        post(webSocket) { onLost(t.message ?: "failure", status) }
    }

    @WorkerThread
    private fun post(webSocket: WebSocket, block: () -> Unit) {
        handler.post { if (isCurrent(webSocket)) block() }
    }
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualHub.swift `VirtualHubDeviceKind`
 */
internal enum class VirtualHubDeviceKind(val idPrefix: String, val item: String, val list: String) {
    BOARD(VIRTUAL_BOARD_ID_PREFIX, "board", "boards"),
    BATTERY(VIRTUAL_BATTERY_ID_PREFIX, "battery", "batteries"),
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualHub.swift `VirtualHubClient`
 */
internal class VirtualHubClient(
    context: Context,
    private val handler: Handler,
    private val kind: VirtualHubDeviceKind,
    private val onDevice: (VirtualHubDevice) -> Unit,
    private val onDeviceLost: (String) -> Unit,
    private val sockets: WebSocket.Factory = virtualHubHttp,
) : VirtualHubScan {
    private val context = context.applicationContext
    private var socket: WebSocket? = null
    private var active = true
    private var reachable = false
    private val advertised = mutableSetOf<String>()

    override fun stop() {
        onHandler {
            active = false
            socket?.close(NORMAL_CLOSURE, null)
            socket = null
            advertised.clear()
        }
    }

    @MainThread
    private fun open() {
        if (!active || socket != null) return
        val url = VirtualHubStore.endpoint(context, "hub")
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
        withdrawAll(emptySet())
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
        when (message.optString("type")) {
            "advertise" -> message.optJSONObject(kind.item)?.let(::onAdvertise)
            "withdraw" -> withdraw(message.optString("id"))
            kind.list -> message.optJSONArray(kind.list)?.let { devices ->
                withdrawAll(
                    (0 until devices.length())
                        .mapNotNull { devices.optJSONObject(it) }
                        .filter { it.optBoolean("powered", true) }
                        .map { it.optString("id") }
                        .toSet(),
                )
            }
        }
    }

    @MainThread
    private fun onAdvertise(device: JSONObject) {
        val id = device.optString("id")
        if (!id.startsWith(kind.idPrefix)) return
        if (!device.optBoolean("powered", true)) return withdraw(id)
        advertised += id
        onDevice(VirtualHubDevice(id = id, name = device.optString("name", id), rssi = device.optInt("rssi", -60)))
    }

    @MainThread
    private fun withdraw(id: String) {
        if (advertised.remove(id)) onDeviceLost(id)
    }

    @MainThread
    private fun withdrawAll(keep: Set<String>) {
        (advertised - keep).forEach(::withdraw)
    }

    private fun onHandler(block: () -> Unit) {
        if (Looper.myLooper() == handler.looper) block() else handler.post(block)
    }

    private val socketListener = VirtualHubSocketListener(
        handler,
        isCurrent = { it === socket },
        onOpen = ::onOpen,
        onText = ::onText,
        onLost = { reason, _ -> onLost(reason) },
    )

    init {
        onHandler { open() }
    }
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualHub.swift `VirtualWorldClient`
 */
internal class VirtualWorldClient(
    context: Context,
    private val handler: Handler,
    private val onState: (VirtualWorldState) -> Unit,
    private val onLocation: (ReplayLocation) -> Unit,
    private val onHeading: (Double?) -> Unit,
    private val sockets: WebSocket.Factory = virtualHubHttp,
) : VirtualWorldHandle {
    private val context = context.applicationContext
    private var socket: WebSocket? = null
    private var active = true
    private var reachable = false
    private var retryDelayMs = HUB_RETRY_MS
    private var reportedState: VirtualWorldState? = null
    private var retryRunnable: Runnable? = null

    override val isReachable: Boolean
        get() = reachable

    override fun reconnect() {
        onHandler {
            if (!active) return@onHandler
            cancelRetry()
            retryDelayMs = HUB_RETRY_MS
            socket?.close(NORMAL_CLOSURE, null)
            socket = null
            if (reachable) {
                reachable = false
                resetReportedState()
            }
            reportedState = null
            open()
        }
    }

    override fun stop(notify: Boolean) {
        onHandler {
            active = false
            cancelRetry()
            socket?.close(NORMAL_CLOSURE, null)
            socket = null
            reachable = false
            if (notify) resetReportedState() else reportedState = null
        }
    }

    @MainThread
    private fun open() {
        if (!active || socket != null) return
        val url = VirtualHubStore.endpoint(context, "world")
        if (url == null) {
            resetReportedState()
            scheduleRetry()
            return
        }
        socket = sockets.newWebSocket(Request.Builder().url(url).build(), socketListener)
    }

    @MainThread
    private fun scheduleRetry() {
        if (!active) return
        cancelRetry()
        val delay = retryDelayMs
        retryDelayMs = (retryDelayMs * 2).coerceAtMost(WORLD_MAX_RETRY_MS)
        val task = Runnable {
            retryRunnable = null
            open()
        }
        retryRunnable = task
        handler.postDelayed(task, delay)
    }

    @MainThread
    private fun cancelRetry() {
        retryRunnable?.let { handler.removeCallbacks(it) }
        retryRunnable = null
    }

    @MainThread
    private fun onOpen() {
        retryDelayMs = HUB_RETRY_MS
        if (!reachable) Log.d(VESC_SESSION_TAG, "virtual world reachable")
        reachable = true
    }

    @MainThread
    private fun onLost(reason: String) {
        socket = null
        if (reachable) Log.w(VESC_SESSION_TAG, "virtual world lost reason=$reason")
        reachable = false
        resetReportedState()
        scheduleRetry()
    }

    @MainThread
    private fun resetReportedState() {
        val current = reportedState
        if (current == null || current.gpsActive || current.headingDeg != null) {
            val cleared = VirtualWorldState(gpsActive = false, headingDeg = null)
            reportedState = cleared
            onState(cleared)
        }
    }

    @MainThread
    private fun onText(text: String) {
        val message = try {
            JSONObject(text)
        } catch (error: Exception) {
            Log.w(VESC_SESSION_TAG, "virtual world message unreadable: ${error.message}")
            return
        }
        when (message.optString("type")) {
            "world" -> {
                val next = VirtualWorldState(
                    gpsActive = message.optBoolean("gpsActive", false),
                    headingDeg = message.optFiniteDouble("headingDeg"),
                )
                reportedState = next
                onState(next)
            }
            "fix" -> message.optJSONObject("fix")?.toReplayLocation()?.let(onLocation)
            "heading" -> {
                val headingDeg = message.optFiniteDouble("headingDeg")
                reportedState = (reportedState ?: VirtualWorldState(gpsActive = false, headingDeg = null))
                    .copy(headingDeg = headingDeg)
                onHeading(headingDeg)
            }
        }
    }

    private fun onHandler(block: () -> Unit) {
        if (Looper.myLooper() == handler.looper) block() else handler.post(block)
    }

    private val socketListener = VirtualHubSocketListener(
        handler,
        isCurrent = { it === socket },
        onOpen = ::onOpen,
        onText = ::onText,
        onLost = { reason, _ -> onLost(reason) },
    )

    init {
        onHandler { open() }
    }
}

private fun JSONObject.optFiniteDouble(key: String): Double? =
    if (has(key) && !isNull(key)) optDouble(key).takeIf { it.isFinite() } else null

private fun JSONObject.toReplayLocation(): ReplayLocation? {
    val latitude = optFiniteDouble("latitude") ?: return null
    val longitude = optFiniteDouble("longitude") ?: return null
    return ReplayLocation(
        t = 0L,
        latitude = latitude,
        longitude = longitude,
        speedMps = optFiniteDouble("speedMps")?.toFloat(),
        bearingDeg = optFiniteDouble("bearingDeg")?.toFloat(),
        accuracyM = optFiniteDouble("accuracyM")?.toFloat(),
        altitudeM = optFiniteDouble("altitudeM"),
    )
}
