package expo.modules.vescapecore.integration

import android.content.Context
import android.os.Handler
import expo.modules.vescapecore.runtime.HandlerScheduler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import expo.modules.vescapecore.connection.BoardSessionController
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.connection.BoardConnectOrigin
import app.vescape.core.connection.BoardTransportDetector
import app.vescape.core.connection.TransportDetection
import expo.modules.vescapecore.connection.buildSessionConfig
import app.vescape.core.runtime.LinkIdentity
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.service.BoardStartRequest
import expo.modules.vescapecore.service.CoreForegroundService
import expo.modules.vescapecore.service.SessionConfig
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.virtualboard.VirtualBoards
import kotlinx.coroutines.runBlocking
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.robolectric.Robolectric
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ServiceController
import org.robolectric.shadows.ShadowPausedLooper
import java.time.Duration
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit

/**
 * @parity /modules/vescape-core/ios/integration/CoreIntegrationHarness.swift `CoreIntegrationCase`
 */
internal data class CoreIntegrationCase(
    val label: String,
    val hubUrl: String,
    val boardId: String,
    val spareBoardId: String,
    val vesc: String,
    val refloat: String,
    val refloatBase: String,
    val results: Map<String, String>,
) {
    companion object {
        fun parse(json: JSONObject): CoreIntegrationCase {
            val results = json.getJSONObject("results")
            return CoreIntegrationCase(
                label = json.getString("label"),
                hubUrl = json.getString("hubUrl"),
                boardId = json.getString("boardId"),
                spareBoardId = json.getString("spareBoardId"),
                vesc = json.getString("vesc"),
                refloat = json.getString("refloat"),
                refloatBase = json.getString("refloatBase"),
                results = results.keys().asSequence().associateWith(results::getString),
            )
        }
    }
}

/**
 * @parity /modules/vescape-core/ios/integration/CoreIntegrationHarness.swift `CallFailure`
 */
internal class CallFailure(val code: String, message: String) : IllegalStateException("$code: $message")

/**
 * @parity /modules/vescape-core/ios/integration/CoreIntegrationHarness.swift `HubControl`
 */
internal class HubControl(private val hubUrl: String, private val client: OkHttpClient) {
    fun command(boardId: String, line: String): JSONObject =
        call("POST", "/api/boards/$boardId/command", JSONObject().put("line", line))

    fun power(boardId: String, on: Boolean) {
        call("POST", "/api/boards/$boardId/power", JSONObject().put("on", on))
    }

    fun create(vesc: String, refloat: String, name: String): String =
        call(
            "POST",
            "/api/boards",
            JSONObject().put("vesc", vesc).put("refloat", "refloat-$refloat").put("name", name),
        ).getString("id")

    fun remove(boardId: String) {
        call("DELETE", "/api/boards/$boardId", null)
    }

    fun status(boardId: String): JSONObject = call("GET", "/api/boards/$boardId/state", null).getJSONObject("board")

    fun socketUrl(boardId: String): String =
        hubUrl.toHttpUrl().newBuilder().addPathSegment("board").addQueryParameter("id", boardId).build()
            .toString().replaceFirst("http", "ws")

    fun receivedCommands(boardId: String, sinceMs: Long): List<String> {
        val traffic = JSONArray(request("GET", "/api/boards/$boardId/traffic?sinceMs=$sinceMs", null))
        return (0 until traffic.length()).map { traffic.getJSONObject(it) }
            .filter { it.getString("direction") == "rx" }
            .map { it.getString("command") }
    }

    private fun call(method: String, path: String, body: JSONObject?): JSONObject =
        request(method, path, body).let { if (it.isEmpty()) JSONObject() else JSONObject(it) }

    private fun request(method: String, path: String, body: JSONObject?): String {
        val request = Request.Builder()
            .url(hubUrl.trimEnd('/') + path)
            .method(method, body?.toString()?.toRequestBody("application/json".toMediaType()))
            .build()
        client.newCall(request).execute().use { response ->
            val text = response.body?.string().orEmpty()
            check(response.isSuccessful) { "$method $path returned ${response.code}: $text" }
            return text
        }
    }
}

/**
 * @parity /modules/vescape-core/ios/integration/CoreIntegrationHarness.swift `SessionEvents`
 */
internal class SessionEvents {
    data class Event(val name: String, val body: Map<String, Any?>)

    private val events = CopyOnWriteArrayList<Event>()
    private val main = Handler(Looper.getMainLooper())
    var deliverServiceStarts: () -> Unit = {}

    @get:AnyThread
    val mark: Int get() = events.size

    @AnyThread
    fun record(name: String, body: Map<String, Any?>) {
        events += Event(name, body)
        wake()
    }

    @AnyThread
    fun wake() {
        main.post {}
    }

    @AnyThread
    fun since(mark: Int, name: String): List<Map<String, Any?>> =
        events.drop(mark).filter { it.name == name }.map { it.body }

    @MainThread
    fun until(label: String, timeoutMs: Long = 30_000, condition: () -> Boolean) {
        val looper = shadowOf(Looper.getMainLooper()) as ShadowPausedLooper
        val deadlineNs = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(timeoutMs)
        var pumpedAtNs = System.nanoTime()
        while (true) {
            val nowNs = System.nanoTime()
            looper.idleFor(Duration.ofNanos(nowNs - pumpedAtNs))
            pumpedAtNs = nowNs
            deliverServiceStarts()
            if (condition()) return
            val remainingMs = TimeUnit.NANOSECONDS.toMillis(deadlineNs - System.nanoTime())
            check(remainingMs > 0) { "Timed out waiting for $label" }
            val nextTaskMs = looper.nextScheduledTaskTime.toMillis().takeIf { it > 0 }
                ?.let { (it - SystemClock.uptimeMillis()).coerceAtLeast(1) }
            looper.poll(minOf(remainingMs, nextTaskMs ?: MAX_IDLE_WAIT_MS, MAX_IDLE_WAIT_MS))
        }
    }

    @MainThread
    fun <T : Any> await(label: String, timeoutMs: Long = 30_000, produce: () -> T?): T {
        var value: T? = null
        until(label, timeoutMs) {
            value = produce()
            value != null
        }
        return value!!
    }

    @MainThread
    fun <T : Any> call(
        label: String,
        timeoutMs: Long = 60_000,
        start: (onSuccess: (T) -> Unit, onError: (String, String) -> Unit) -> Unit,
    ): T {
        var outcome: Result<T>? = null
        start(
            { value ->
                outcome = Result.success(value)
                wake()
            },
            { code, message ->
                outcome = Result.failure(CallFailure(code, message))
                wake()
            },
        )
        return await(label, timeoutMs) { outcome?.getOrThrow() }
    }

    private companion object {
        const val MAX_IDLE_WAIT_MS = 250L
    }
}

/**
 * @parity /modules/vescape-core/ios/integration/CoreIntegrationHarness.swift `CoreSession`
 */
@MainThread
internal class CoreSession private constructor(
    private var serviceController: ServiceController<CoreForegroundService>,
    val events: SessionEvents,
) {
    private val service: CoreForegroundService get() = serviceController.get()
    val controller: BoardSessionController get() = service.controller
    val context: Context get() = service.applicationContext

    private val liveState: Map<*, *> get() = controller.liveStateMapWithoutStorage()
    val board: Map<*, *> get() = liveState["board"] as Map<*, *>
    val phase: String? get() = board["phase"] as? String
    val recordingEnabled: Boolean get() = (liveState["recording"] as Map<*, *>)["enabled"] == true
    private var recordedPhase: String? = null
    private var recordedRecording = false

    private fun deliverServiceStarts() {
        while (true) {
            val intent = shadowOf(service.application).nextStartedService ?: return
            if (intent.component?.className != CoreForegroundService::class.java.name) continue
            if (shadowOf(service).isStoppedBySelf) {
                serviceController.destroy()
                serviceController = Robolectric.buildService(CoreForegroundService::class.java).create()
            }
            service.onStartCommand(intent, 0, 0)
        }
    }

    fun recordRecording() {
        val enabled = recordingEnabled
        if (enabled == recordedRecording) return
        recordedRecording = enabled
        events.record("recording", mapOf("enabled" to enabled))
    }

    private fun recordLiveState() {
        recordRecording()
        val current = phase
        if (current == recordedPhase) return events.wake()
        recordedPhase = current
        events.record("phase", mapOf("phase" to current))
    }

    fun connect(config: SessionConfig) {
        var failure: CallFailure? = null
        val mark = events.mark
        val fail = { code: String, message: String ->
            failure = CallFailure(code, message)
            events.wake()
        }
        BoardConnects.get(context).start(
            BoardStartRequest(
                BoardConnectOrigin.Rider,
                config.appBoardId,
                load = { config },
                onRejected = fail,
                onError = fail,
            ),
        )
        events.until("${config.deviceId} to connect") {
            failure?.let { throw it }
            phase == "connected" && board["connectedBoardId"] == config.appBoardId &&
                board["linkIntegrity"] == "trusted" && events.since(mark, "onLiveTick").isNotEmpty()
        }
    }

    fun liveTick(
        after: Int,
        label: String,
        timeoutMs: Long = 30_000,
        matches: (Map<String, Any?>) -> Boolean = { true },
    ): Map<String, Any?> = events.await(label, timeoutMs) { events.since(after, "onLiveTick").lastOrNull(matches) }

    fun waitForPhase(label: String, timeoutMs: Long = 30_000, matches: (String?) -> Boolean) {
        events.until(label, timeoutMs) { matches(phase) }
    }

    fun reconnected(after: Int, label: String, timeoutMs: Long = 30_000) {
        events.until(label, timeoutMs) {
            val phases = events.since(after, "phase").map { it["phase"] }
            val lost = phases.indexOfFirst { it != "connected" }
            lost >= 0 && "connected" in phases.drop(lost) && phase == "connected"
        }
        liveTick(events.mark, "telemetry after $label")
    }

    fun disconnect() {
        requestStop()
        events.until("the session to go idle") { phase == "idle" }
    }

    fun stop() {
        try {
            requestStop()
        } finally {
            events.deliverServiceStarts = {}
            BoardSessionHost.emitEvent = null
            BoardSessionHost.liveStateChanged = null
            serviceController.destroy()
        }
    }

    private fun requestStop() {
        var stopped = false
        BoardConnects.get(context).stop(byRider = false) { stopped = true }
        events.until("the session to stop") { stopped }
    }

    companion object {
        @MainThread
        fun start(): CoreSession {
            val events = SessionEvents()
            var started: CoreSession? = null
            BoardSessionHost.emitEvent = { name, body ->
                events.record(name, body)
                started?.recordRecording()
            }
            val serviceController = Robolectric.buildService(CoreForegroundService::class.java).create()
            return CoreSession(serviceController, events).also { session ->
                started = session
                events.deliverServiceStarts = session::deliverServiceStarts
                BoardSessionHost.liveStateChanged = session::recordLiveState
            }
        }
    }
}

internal object CoreIntegration {
    /**
     * @parity /modules/vescape-core/ios/integration/CoreIntegrationHarness.swift `registerBoard`
     */
    fun registerBoard(context: Context, name: String, bleId: String, probed: TransportDetection.Candidate): String {
        val id = "core-it-${UUID.randomUUID()}"
        val board = mapOf(
            "id" to id,
            "name" to name,
            "createdAt" to System.currentTimeMillis(),
            "link" to mapOf(
                "bleId" to bleId,
                "transport" to BoardTransport.toBridge(probed.transport),
                "linkVersion" to LinkIdentity.CURRENT_LINK_VERSION,
                "hasBms" to probed.hasBms,
                "vescFirmwareVersion" to probed.vescFirmwareVersion,
                "refloatVersion" to probed.refloatVersion,
                "refloatBaseVersion" to probed.refloatBaseVersion,
            ),
        )
        runBlocking { AppDataRepository.get(context).upsertBoard(board, null) }
        return id
    }

    /**
     * @parity /modules/vescape-core/ios/integration/CoreIntegrationHarness.swift `pair`
     */
    @MainThread
    fun pair(context: Context, name: String, bleId: String, events: SessionEvents): String =
        registerBoard(context, name, bleId, probe(context, bleId, events))

    fun connectConfig(context: Context, appBoardId: String): SessionConfig =
        runBlocking { buildSessionConfig(context, appBoardId, recordingEnabled = false) }

    /**
     * @parity /modules/vescape-core/ios/integration/CoreIntegrationHarness.swift `probe`
     */
    @MainThread
    fun probe(context: Context, bleId: String, events: SessionEvents): TransportDetection.Candidate {
        val handler = Handler(Looper.getMainLooper())
        var outcome: Result<TransportDetection.Result>? = null
        val detector = BoardTransportDetector(
            scheduler = HandlerScheduler(handler),
            probeId = "core-it-probe-${UUID.randomUUID()}",
            deviceId = bleId,
            openTransport = { listener ->
                checkNotNull(VirtualBoards.create(context, bleId, handler, listener, { it() }, {})) {
                    "Virtual Boards are unavailable"
                }
            },
            diagnostics = { _, _ -> },
            onProgress = {},
            onComplete = {
                outcome = Result.success(it)
                events.wake()
            },
            onError = { code, message ->
                outcome = Result.failure(CallFailure(code, message))
                events.wake()
            },
        )
        detector.start()
        val result = try {
            events.await("the Board Probe of $bleId") { outcome?.getOrThrow() }
        } catch (error: Throwable) {
            detector.cancel()
            throw error
        }
        return checkNotNull(result.candidates.firstOrNull { it.transport == BoardTransport.Direct }) {
            "Board Probe found no direct link: ${result.candidates}"
        }
    }

    fun number(body: Map<String, Any?>, key: String): Double? = (body[key] as? Number)?.toDouble()
}
