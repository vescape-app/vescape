package app.vescape.core.integration

import app.vescape.core.connection.BoardPhase
import app.vescape.core.connection.BoardSessionEngine
import app.vescape.core.connection.BoardSessionEngineListener
import app.vescape.core.connection.BoardSessionSpec
import app.vescape.core.connection.BoardTransportDetector
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.connection.TransportDetection
import app.vescape.core.protocol.BmsTelemetry
import app.vescape.core.protocol.BoardLightsState
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.runtime.Scheduler
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * @parity /modules/vescape-core/core/swift/integration/CoreSessionHubTests.swift
 */
class CoreSessionHubTest {
    @Test
    fun probeConnectAndFirstTelemetryAgainstVirtualHub() {
        val input = System.getenv(CASES_ENV)
        assumeTrue("Run bun run test:core-integration to start the Virtual Hub", input != null)
        val cases = JSONArray(input)
        assertTrue("No boards configured", cases.length() > 0)
        val failures = (0 until cases.length()).mapNotNull { index ->
            val board = cases.getJSONObject(index)
            val startNs = System.nanoTime()
            try {
                probeConnectAndStream(board)
                val seconds = (System.nanoTime() - startNs) / 1e9
                File(board.getJSONObject("results").getString(SCENARIO)).writeText(seconds.toString())
                null
            } catch (error: Throwable) {
                "${board.getString("label")} $SCENARIO: ${(error as? ExecutionException)?.cause?.message ?: error.message}"
            }
        }
        assertTrue(failures.joinToString("\n"), failures.isEmpty())
    }

    private fun probeConnectAndStream(board: JSONObject) {
        val boardId = board.getString("boardId")
        val socketUrl = URI(
            board.getString("hubUrl").replaceFirst("http", "ws") + "/board?id=" + URLEncoder.encode(boardId, Charsets.UTF_8),
        )
        val executor = Executors.newSingleThreadScheduledExecutor()
        val failure = CompletableFuture<Unit>()
        val scheduler = ExecutorScheduler(executor) { failure.completeExceptionally(it) }
        try {
            val detection = CompletableFuture<TransportDetection.Result>()
            scheduler.post {
                BoardTransportDetector(
                    scheduler = scheduler,
                    probeId = "core-session",
                    deviceId = boardId,
                    openTransport = { listener -> HubSessionTransport(socketUrl, scheduler, listener) },
                    diagnostics = { _, _ -> },
                    onProgress = {},
                    onComplete = { detection.complete(it) },
                    onError = { code, message -> detection.completeExceptionally(IllegalStateException("$code: $message")) },
                ).start()
            }
            val result = awaitEither(detection, failure, PROBE_TIMEOUT_S, "Board Probe")
            val transport = checkNotNull(result.resolvedTransport) { "Board Probe did not resolve a transport: ${result.outcome}" }
            val candidate = result.candidates.single { it.transport == transport }
            check(candidate.vescFirmwareVersion?.contains(board.getString("vesc")) == true) {
                "Board Probe read firmware ${candidate.vescFirmwareVersion}, expected ${board.getString("vesc")}"
            }
            check(candidate.refloatBaseVersion == board.getString("refloatBase")) {
                "Board Probe read Refloat ${candidate.refloatBaseVersion}, expected ${board.getString("refloatBase")}"
            }
            val spec = BoardSessionSpec(
                transport = transport,
                hasBms = candidate.hasBms,
                linkIdentity = LinkIdentity(
                    linkVersion = LinkIdentity.CURRENT_LINK_VERSION,
                    hasBms = candidate.hasBms,
                    firmware = candidate.vescFirmwareVersion,
                    refloatVersion = candidate.refloatVersion,
                    refloatBaseVersion = candidate.refloatBaseVersion,
                ),
                connectTimeoutMs = CONNECT_TIMEOUT_MS,
            )
            val host = CompletableFuture<SessionHost>()
            scheduler.post { host.complete(SessionHost(scheduler, socketUrl, boardId, spec, failure)) }
            val session = host.get(PROBE_TIMEOUT_S, TimeUnit.SECONDS)
            try {
                awaitEither(session.boardReady, failure, TELEMETRY_TIMEOUT_S, "board ready")
                val frame = awaitEither(session.firstTelemetry, failure, TELEMETRY_TIMEOUT_S, "first telemetry")
                check(frame.batteryVoltage > 0.0) { "First telemetry frame has no battery voltage" }
                awaitEither(session.trusted, failure, TELEMETRY_TIMEOUT_S, "Link Integrity Check")
            } finally {
                scheduler.post { session.stop() }
            }
        } finally {
            executor.shutdownNow()
            executor.awaitTermination(PROBE_TIMEOUT_S, TimeUnit.SECONDS)
        }
    }

    private fun <T> awaitEither(value: CompletableFuture<T>, failure: CompletableFuture<Unit>, timeoutS: Long, label: String): T {
        CompletableFuture.anyOf(value, failure).orTimeout(timeoutS, TimeUnit.SECONDS).exceptionally { null }.join()
        if (failure.isCompletedExceptionally) failure.get()
        check(value.isDone) { "Timed out after ${timeoutS}s waiting for $label" }
        return value.get()
    }

    private class SessionHost(
        scheduler: Scheduler,
        socketUrl: URI,
        boardId: String,
        spec: BoardSessionSpec,
        private val failure: CompletableFuture<Unit>,
    ) : SessionTransportListener, BoardSessionEngineListener {
        val boardReady = CompletableFuture<Unit>()
        val firstTelemetry = CompletableFuture<RefloatTelemetry>()
        val trusted = CompletableFuture<Unit>()
        private val engine = BoardSessionEngine(scheduler, this, diagnostics = { _, _ -> })
        private val transport = HubSessionTransport(socketUrl, scheduler, this)

        init {
            engine.beginSession(spec, transport)
            engine.connect(boardId)
        }

        fun stop() {
            engine.endSession()
            transport.disconnect()
            transport.close()
        }

        override fun onTransportConnected() {
            engine.onTransportConnected()
        }

        override fun onTransportSubscribing() {
            engine.onTransportSubscribing()
        }

        override fun onTransportReady() {
            if (!engine.onTransportReady()) return
            check(engine.startPolling(POLL_INTERVAL_MS)) { "Polling did not start on transport ready" }
        }

        override fun onTransportDisconnected(intentional: Boolean, status: Int?, message: String?) {
            engine.onLinkDropped()
            failure.completeExceptionally(IllegalStateException("Link lost (status $status): $message"))
        }

        override fun onTransportFailure(code: String, message: String) {
            failure.completeExceptionally(IllegalStateException("$code: $message"))
        }

        override fun onTransportBytes(chunk: ByteArray) = engine.onTransportBytes(chunk)

        override fun onTelemetry(frame: RefloatTelemetry, session: BoardSession) {
            firstTelemetry.complete(frame)
        }

        override fun onLinkIntegrityChanged(integrity: LinkIntegrity) {
            when (integrity) {
                LinkIntegrity.Trusted -> trusted.complete(Unit)
                LinkIntegrity.Mismatched, LinkIntegrity.Outdated ->
                    failure.completeExceptionally(IllegalStateException("Link Integrity Check reported $integrity"))
                else -> Unit
            }
        }

        override fun onTelemetryParseFailed(payload: ByteArray) {
            failure.completeExceptionally(IllegalStateException("Telemetry payload of ${payload.size} bytes did not parse"))
        }

        override fun onBoardReady() {
            boardReady.complete(Unit)
        }

        override fun onConnectTimeout(stage: BoardPhase, elapsedMs: Long, timeoutMs: Long) {
            failure.completeExceptionally(IllegalStateException("Connect timed out in $stage after ${elapsedMs}ms"))
        }

        override fun onBoardReadyTimeout(timeoutMs: Long) {
            failure.completeExceptionally(IllegalStateException("No telemetry within ${timeoutMs}ms of the link being ready"))
        }

        override fun onTelemetryStale(lastTelemetryAtMs: Long?) {
            failure.completeExceptionally(IllegalStateException("Telemetry went stale"))
        }

        override fun onPhaseChanged(phase: BoardPhase) = Unit
        override fun onRxChunk(chunk: ByteArray) = Unit
        override fun onFaultFrame(frame: RefloatTelemetry, session: BoardSession) = Unit
        override fun onBms(bms: BmsTelemetry) = Unit
        override fun onFirmwareVersion(version: String) = Unit
        override fun onControllerId(controllerId: String) = Unit
        override fun onOdometer(meters: Double) = Unit
        override fun onLightsEcho(lights: BoardLightsState) = Unit
        override fun onConfigPayload(payload: ByteArray) = Unit
        override fun onMcconfPayload(body: ByteArray) = Unit
        override fun onPrintPayload(body: ByteArray) = Unit
    }

    private companion object {
        const val CASES_ENV = "VESCAPE_CORE_INTEGRATION_CASES"
        const val SCENARIO = "session"
        const val PROBE_TIMEOUT_S = 30L
        const val TELEMETRY_TIMEOUT_S = 30L
        const val POLL_INTERVAL_MS = 50L
        const val CONNECT_TIMEOUT_MS = 10_000L
    }
}
