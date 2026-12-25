package app.vescape.core.connection

import androidx.annotation.MainThread
import app.vescape.core.config.RefloatConfigProtocol
import app.vescape.core.config.RefloatConfigProtocolResult
import app.vescape.core.protocol.BmsTelemetry
import app.vescape.core.protocol.BoardLightsState
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_BMS_GET_VALUES
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_FORWARD_CAN
import app.vescape.core.protocol.COMM_FW_VERSION
import app.vescape.core.protocol.COMM_GET_CUSTOM_CONFIG
import app.vescape.core.protocol.COMM_GET_CUSTOM_CONFIG_XML
import app.vescape.core.protocol.COMM_GET_MCCONF
import app.vescape.core.protocol.COMM_GET_VALUES_SETUP_SELECTIVE
import app.vescape.core.protocol.COMM_PRINT
import app.vescape.core.protocol.COMM_SET_CUSTOM_CONFIG
import app.vescape.core.protocol.REFLOAT_GET_INFO
import app.vescape.core.protocol.REFLOAT_MAGIC
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.protocol.VescPacketReassembler
import app.vescape.core.protocol.buildOdometerSetupSelectiveCommand
import app.vescape.core.protocol.parseBmsValues
import app.vescape.core.protocol.parseFwControllerId
import app.vescape.core.protocol.parseFwVersion
import app.vescape.core.protocol.parseLightsControlResponse
import app.vescape.core.protocol.parseRefloatGetAllData
import app.vescape.core.protocol.parseSetupSelectiveOdometer
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.DiagnosticsSink
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.runtime.Scheduler
import app.vescape.core.runtime.postDelayedForSession

/** @parity /modules/vescape-core/core/swift/connection/BoardSessionEngine.swift `BoardSessionSpec` */
data class BoardSessionSpec(
    val transport: BoardTransport?,
    val hasBms: Boolean,
    val linkIdentity: LinkIdentity,
    val connectTimeoutMs: Long,
)

/** @parity /modules/vescape-core/core/swift/connection/BoardSessionEngine.swift `BoardSessionEngineListener` */
@MainThread
interface BoardSessionEngineListener {
    fun onRxChunk(chunk: ByteArray)
    fun onTelemetry(frame: RefloatTelemetry, session: BoardSession)
    fun onFaultFrame(frame: RefloatTelemetry, session: BoardSession)
    fun onTelemetryParseFailed(payload: ByteArray)
    fun onBms(bms: BmsTelemetry)
    fun onFirmwareVersion(version: String)
    fun onControllerId(controllerId: String)
    fun onOdometer(meters: Double)
    fun onLinkIntegrityChanged(integrity: LinkIntegrity)
    fun onLightsEcho(lights: BoardLightsState)
    fun onConfigPayload(payload: ByteArray)
    fun onMcconfPayload(body: ByteArray)
    fun onPrintPayload(body: ByteArray)
    fun onPhaseChanged(phase: BoardPhase)
    fun onConnectTimeout(stage: BoardPhase, elapsedMs: Long, timeoutMs: Long)
    fun onBoardReadyTimeout(timeoutMs: Long)
    fun onBoardReady()
    fun onTelemetryStale(lastTelemetryAtMs: Long?)
}

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardSessionEngine.swift
 * @platform-diff Android reconnects within the same Board Session; iOS replaces it in `enterReconnecting`.
 * Android also has the `Disconnecting` phase for its foreground-service teardown.
 */
@MainThread
class BoardSessionEngine(
    private val scheduler: Scheduler,
    private val listener: BoardSessionEngineListener,
    private val diagnostics: DiagnosticsSink,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
) {
    private val reassembler = VescPacketReassembler()
    private val pollingLoop = PollingLoop(
        scheduler = scheduler,
        isCurrentSession = ::isCurrent,
        sendPayloadWithRetry = { payload, session -> sendPayloadWithRetry(payload, session) },
        nowMs = nowMs,
    )
    private val handshakeDeadline = GattHandshakeDeadline()
    private val parseFailures = TelemetryParseFailures { message, extra ->
        record("telemetry_parse_failed", OPERATION_TELEMETRY, message, extra)
    }
    private var transport: SessionTransport? = null
    private var fallbackTotalOdometerM: Double? = null
    private var lastOdometerFallbackPollAtMs = 0L
    private var connectTimeout: Cancellable? = null
    private var boardReadyTimeout: Cancellable? = null
    private var staleWatchdog: Cancellable? = null

    var session: BoardSession? = null
        private set
    var spec: BoardSessionSpec? = null
        private set
    var sessionSequence: Long = 0L
        private set
    // @platform-diff Android halts the session while its foreground service stops; iOS has no such
    // teardown window.
    var halted: Boolean = false
    var linkIntegrity: LinkIntegrity = LinkIntegrity.Unknown
        private set
    var lastSentCommand: Int? = null
        private set
    var lastReceivedCommand: Int? = null
        private set
    var phase: BoardPhase = BoardPhase.Idle
        private set
    var lastTelemetryAtMs: Long? = null
        private set
    var linkAttempt: Int = 0
        private set

    val totalOdometerFallbackM: Double? get() = fallbackTotalOdometerM
    val isPolling: Boolean get() = pollingLoop.isActive
    val firmwareCommandsTrusted: Boolean
        get() = phase == BoardPhase.Connected && linkIntegrity == LinkIntegrity.Trusted

    fun isCurrent(session: BoardSession): Boolean =
        session.isActive && session === this.session && !halted

    fun isTelemetryStale(nowMs: Long = nowMs()): Boolean {
        val last = lastTelemetryAtMs ?: return true
        return nowMs - last >= TELEMETRY_STALE_MS
    }

    fun beginSession(spec: BoardSessionSpec, transport: SessionTransport): BoardSession {
        endSession()
        this.spec = spec
        this.transport = transport
        val next = BoardSession(id = sessionSequence)
        session = next
        linkIntegrity = next.startLinkIntegrityCheck()
        handshakeDeadline.reset()
        linkAttempt = 0
        phase = BoardPhase.Connecting
        return next
    }

    fun endSession() {
        parseFailures.flush("stop")
        cancelLinkTimers()
        pollingLoop.stop()
        session?.invalidate()
        session = null
        spec = null
        transport = null
        reassembler.reset()
        fallbackTotalOdometerM = null
        lastOdometerFallbackPollAtMs = 0L
        lastTelemetryAtMs = null
        linkIntegrity = LinkIntegrity.Unknown
        lastSentCommand = null
        lastReceivedCommand = null
        phase = BoardPhase.Idle
        sessionSequence += 1
    }

    fun connect(deviceId: String) {
        val transport = transport ?: return
        val spec = spec ?: return
        cancelLinkTimers()
        armConnectTimeout(spec.connectTimeoutMs)
        transition(BoardPhase.Connecting)
        transport.connect(deviceId)
        record("ble_connect_started", OPERATION_CONNECT, "BLE connect started")
    }

    fun onTransportConnected(): Boolean {
        if (session == null || phase !in LINK_START_PHASES) return false
        record("gatt_connected", OPERATION_CONNECT, "GATT connected")
        armConnectTimeout(handshakeDeadline.timeoutMs)
        transition(BoardPhase.Discovering)
        return true
    }

    fun onTransportSubscribing(): Boolean {
        if (session == null || (phase != BoardPhase.Connecting && phase != BoardPhase.Discovering)) return false
        record("gatt_subscribing", OPERATION_CONNECT, "GATT subscribing")
        transition(BoardPhase.Subscribing)
        return true
    }

    fun onTransportReady(): Boolean {
        if (session == null || phase !in HANDSHAKE_PHASES) return false
        record("gatt_ready", OPERATION_CONNECT, "GATT ready")
        cancelConnectTimeout()
        transition(BoardPhase.WaitingForTelemetry)
        return true
    }

    fun onLinkDropped() = cancelLinkTimers()

    fun enterReconnecting() {
        if (session == null) return
        parseFailures.flush("reconnect")
        cancelLinkTimers()
        pollingLoop.stop()
        reassembler.reset()
        lastTelemetryAtMs = null
        linkAttempt += 1
        transition(BoardPhase.Reconnecting)
        restartLinkIntegrityCheck()
    }

    fun setRescanning(active: Boolean) {
        when {
            active && phase == BoardPhase.Reconnecting -> transition(BoardPhase.Rescanning)
            !active && phase == BoardPhase.Rescanning -> transition(BoardPhase.Reconnecting)
        }
    }

    fun beginDisconnecting() {
        cancelLinkTimers()
        transition(BoardPhase.Disconnecting)
    }

    fun fail() {
        cancelLinkTimers()
        transition(BoardPhase.Error)
    }

    fun markOutdatedIfIncomplete() {
        val session = session ?: return
        val spec = spec ?: return
        updateLinkIntegrity(session.markOutdatedIfIncomplete(spec.linkIdentity))
    }

    private fun restartLinkIntegrityCheck() {
        val session = session ?: return
        val spec = spec ?: return
        updateLinkIntegrity(session.restartLinkIntegrityCheck(spec.linkIdentity, linkIntegrity))
    }

    fun startPolling(pollIntervalMs: Long): Boolean {
        val session = session ?: return false
        val spec = spec ?: return false
        val boardTransport = spec.transport ?: run {
            record(
                "telemetry_polling_unavailable",
                OPERATION_TELEMETRY,
                "Telemetry polling unavailable: Board Link has no detected transport",
            )
            return false
        }
        pollingLoop.start(session, boardTransport, hasBms = spec.hasBms, pollIntervalMs = pollIntervalMs)
        record(
            "telemetry_polling_started",
            OPERATION_TELEMETRY,
            "Telemetry polling started",
            mapOf(
                "polling_mode" to if (boardTransport is BoardTransport.Can) "can" else "direct",
                "poll_interval_ms" to pollIntervalMs,
            ),
        )
        armStaleWatchdog(session)
        if (phase == BoardPhase.WaitingForTelemetry) armBoardReadyTimeout(session)
        return true
    }

    fun stopPolling() {
        pollingLoop.stop()
        cancelStaleWatchdog()
    }

    fun setPollIntervalMs(intervalMs: Long) = pollingLoop.setPollIntervalMs(intervalMs)

    fun sendPayload(payload: ByteArray, tag: String? = null): Boolean {
        lastSentCommand = payload.getOrNull(0)?.toInt()?.and(0xff)
        return transport?.sendPayload(payload, tag) ?: false
    }

    fun sendPayloadWithRetry(payload: ByteArray, session: BoardSession? = this.session): Boolean {
        if (session != null && !isCurrent(session)) return false
        val sent = sendPayload(payload)
        if (!sent && session != null) {
            scheduler.postDelayedForSession(session, SEND_RETRY_DELAY_MS, ::isCurrent) { sendPayload(payload) }
        }
        return sent
    }

    fun onTransportBytes(chunk: ByteArray) {
        val session = session ?: return
        if (!isCurrent(session)) return
        listener.onRxChunk(chunk)
        for (payload in reassembler.feed(chunk)) {
            if (!isCurrent(session)) return
            handlePayload(payload, session)
        }
    }

    private fun handlePayload(payload: ByteArray, session: BoardSession) {
        if (payload.isEmpty()) return
        val command = payload.byteAt(0)
        lastReceivedCommand = command
        if (command == COMM_FORWARD_CAN) {
            if (payload.size < 3) return
            handleCanForward(payload, payload.byteAt(2))
            return
        }
        when (command) {
            COMM_FW_VERSION -> handleFirmwareVersion(payload)
            COMM_BMS_GET_VALUES -> handleBms(payload)
            COMM_GET_VALUES_SETUP_SELECTIVE -> handleOdometer(payload)
            COMM_GET_CUSTOM_CONFIG_XML, COMM_GET_CUSTOM_CONFIG, COMM_SET_CUSTOM_CONFIG -> listener.onConfigPayload(payload)
            COMM_GET_MCCONF -> listener.onMcconfPayload(payload.copyOfRange(1, payload.size))
            COMM_PRINT -> if (payload.size >= 2) listener.onPrintPayload(payload.copyOfRange(1, payload.size))
            COMM_CUSTOM_APP_DATA -> handleCustomAppData(payload, session, infoOffset = 1)
        }
    }

    private fun handleCanForward(payload: ByteArray, command: Int) {
        when (command) {
            COMM_BMS_GET_VALUES -> handleBms(payload.copyOfRange(2, payload.size))
            COMM_GET_VALUES_SETUP_SELECTIVE -> handleOdometer(payload.copyOfRange(2, payload.size))
            COMM_FW_VERSION -> handleFirmwareVersion(payload.copyOfRange(2, payload.size))
            COMM_GET_CUSTOM_CONFIG_XML, COMM_GET_CUSTOM_CONFIG, COMM_SET_CUSTOM_CONFIG -> listener.onConfigPayload(payload)
            COMM_GET_MCCONF -> if (payload.size >= 4) listener.onMcconfPayload(payload.copyOfRange(3, payload.size))
            COMM_PRINT -> if (payload.size >= 4) listener.onPrintPayload(payload.copyOfRange(3, payload.size))
            COMM_CUSTOM_APP_DATA -> handleCustomAppData(payload, session = null, infoOffset = 3)
        }
    }

    private fun handleCustomAppData(payload: ByteArray, session: BoardSession?, infoOffset: Int) {
        if (payload.size >= infoOffset + 2 &&
            payload.byteAt(infoOffset) == REFLOAT_MAGIC &&
            payload.byteAt(infoOffset + 1) == REFLOAT_GET_INFO
        ) {
            observeRefloatInfo(payload)
            listener.onConfigPayload(payload)
            return
        }
        parseLightsControlResponse(payload, transport = spec?.transport)?.let { lights ->
            listener.onLightsEcho(lights)
            return
        }
        if (session != null) handleTelemetry(payload, session)
    }

    private fun handleTelemetry(payload: ByteArray, session: BoardSession) {
        if (phase !in TELEMETRY_PHASES) return
        val now = nowMs()
        val parsed = parseRefloatGetAllData(
            payload = payload,
            avgLatency = pollingLoop.updateLatency(now),
            packetAt = now,
            location = null,
            pullRateHz = pollingLoop.measuredRateHz(),
        ) ?: run {
            parseFailures.capture(payload)
            listener.onTelemetryParseFailed(payload)
            return
        }
        pollingLoop.onResponse()
        lastTelemetryAtMs = now
        if (pollingLoop.isActive) armStaleWatchdog(session)
        markBoardReady()
        if (!isCurrent(session)) return
        if (parsed.hasFault) {
            listener.onFaultFrame(parsed, session)
        } else {
            if (parsed.totalOdometer == null) pollOdometerFallbackIfNeeded(session, now)
            val fallback = fallbackTotalOdometerM
            val frame = if (parsed.totalOdometer == null && fallback != null) parsed.copy(totalOdometer = fallback) else parsed
            listener.onTelemetry(frame, session)
        }
        startLinkIntegrityProbe(session)
    }

    private fun pollOdometerFallbackIfNeeded(session: BoardSession, now: Long) {
        if (now - lastOdometerFallbackPollAtMs < ODOMETER_FALLBACK_POLL_MS) return
        val boardTransport = spec?.transport ?: return
        lastOdometerFallbackPollAtMs = now
        sendPayloadWithRetry(buildOdometerSetupSelectiveCommand(boardTransport), session)
    }

    private fun handleOdometer(payload: ByteArray) {
        val meters = parseSetupSelectiveOdometer(payload) ?: return
        fallbackTotalOdometerM = meters
        listener.onOdometer(meters)
    }

    private fun handleFirmwareVersion(payload: ByteArray) {
        val firmware = parseFwVersion(payload) ?: return
        listener.onFirmwareVersion(firmware)
        val session = session
        val spec = spec
        if (session != null && spec != null) updateLinkIntegrity(session.observeFirmware(spec.linkIdentity, firmware))
        parseFwControllerId(payload)?.let(listener::onControllerId)
    }

    private fun handleBms(payload: ByteArray) {
        val bms = parseBmsValues(payload, nowMs()) ?: return
        val session = session
        val spec = spec
        if (session != null && spec != null) updateLinkIntegrity(session.observeBms(spec.linkIdentity))
        listener.onBms(bms)
    }

    private fun observeRefloatInfo(payload: ByteArray) {
        val session = session ?: return
        val spec = spec ?: return
        val version = when (val result = RefloatConfigProtocol.parseGetInfoResponse(payload, spec.transport)) {
            is RefloatConfigProtocolResult.Success -> result.value.version
            is RefloatConfigProtocolResult.Failure -> return
        }
        updateLinkIntegrity(session.observeRefloat(spec.linkIdentity, version))
    }

    private fun startLinkIntegrityProbe(session: BoardSession) {
        if (!isCurrent(session) || session.linkIntegrity != LinkIntegrity.Checking) return
        val spec = spec ?: return
        val boardTransport = spec.transport ?: return
        if (!session.claimLinkIntegrityProbe()) return
        val checkId = session.linkIntegrityCheckId
        sendPayloadWithRetry(boardTransport.frame(byteArrayOf(COMM_FW_VERSION.toByte())), session)
        sendPayloadWithRetry(RefloatConfigProtocol.buildGetInfo(boardTransport), session)
        if (spec.hasBms) {
            scheduler.postDelayedForSession(session, LINK_INTEGRITY_BMS_TIMEOUT_MS, ::isCurrent) {
                if (session.linkIntegrityCheckId == checkId) updateLinkIntegrity(session.markBmsMissing(spec.linkIdentity))
            }
        }
        scheduler.postDelayedForSession(session, LINK_INTEGRITY_CHECK_TIMEOUT_MS, ::isCurrent) {
            if (session.linkIntegrityCheckId == checkId) updateLinkIntegrity(session.markCheckTimedOut())
        }
    }

    private fun markBoardReady() {
        if (phase !in READY_FROM_PHASES) return
        cancelBoardReadyTimeout()
        handshakeDeadline.reset()
        linkAttempt = 0
        transition(BoardPhase.Connected) {
            record("board_ready", OPERATION_CONNECT, "Board telemetry received")
            listener.onBoardReady()
        }
    }

    private fun armConnectTimeout(timeoutMs: Long) {
        val session = session ?: return
        cancelConnectTimeout()
        val startedAtMs = nowMs()
        connectTimeout = scheduler.postDelayedForSession(session, timeoutMs, ::isCurrent) {
            connectTimeout = null
            val stage = phase
            if (stage !in HANDSHAKE_PHASES) return@postDelayedForSession
            if (stage != BoardPhase.Connecting) handshakeDeadline.timedOut()
            val elapsedMs = nowMs() - startedAtMs
            record(
                "connect_phase_timeout",
                OPERATION_CONNECT,
                "BLE connect phase timed out",
                mapOf(
                    "connect_phase" to if (stage == BoardPhase.Connecting) "gatt_connect" else "gatt_ready",
                    "elapsed_ms" to elapsedMs,
                    "timeout_ms" to timeoutMs,
                ),
            )
            listener.onConnectTimeout(stage, elapsedMs, timeoutMs)
        }
    }

    private fun armBoardReadyTimeout(session: BoardSession) {
        cancelBoardReadyTimeout()
        val timeoutMs = ReconnectPolicy.boardReadyTimeoutMs(linkAttempt)
        boardReadyTimeout = scheduler.postDelayedForSession(session, timeoutMs, ::isCurrent) {
            boardReadyTimeout = null
            if (phase != BoardPhase.WaitingForTelemetry || lastTelemetryAtMs != null) return@postDelayedForSession
            record(
                "board_ready_timeout",
                OPERATION_CONNECT,
                "Board telemetry unavailable before ready timeout",
                mapOf("timeout_ms" to timeoutMs),
            )
            listener.onBoardReadyTimeout(timeoutMs)
        }
    }

    private fun armStaleWatchdog(session: BoardSession) {
        cancelStaleWatchdog()
        val armedAtMs = lastTelemetryAtMs
        staleWatchdog = scheduler.postDelayedForSession(session, TELEMETRY_STALE_MS, ::isCurrent) {
            staleWatchdog = null
            val last = lastTelemetryAtMs
            val stillStale = last == armedAtMs || isTelemetryStale()
            if (phase == BoardPhase.Connected && stillStale) {
                transition(BoardPhase.Stale)
                record(
                    "telemetry_stale",
                    OPERATION_TELEMETRY,
                    "Telemetry stale",
                    mapOf("timeout_ms" to TELEMETRY_STALE_MS, "last_telemetry_timestamp" to last),
                )
                listener.onTelemetryStale(last)
            }
        }
    }

    private fun cancelLinkTimers() {
        cancelConnectTimeout()
        cancelBoardReadyTimeout()
        cancelStaleWatchdog()
    }

    private fun cancelConnectTimeout() {
        connectTimeout?.cancel()
        connectTimeout = null
    }

    private fun cancelBoardReadyTimeout() {
        boardReadyTimeout?.cancel()
        boardReadyTimeout = null
    }

    private fun cancelStaleWatchdog() {
        staleWatchdog?.cancel()
        staleWatchdog = null
    }

    private inline fun transition(next: BoardPhase, announce: () -> Unit = {}) {
        if (phase == next) return
        phase = next
        announce()
        if (phase == next) listener.onPhaseChanged(next)
    }

    private fun record(eventName: String, operation: String, message: String, extra: Map<String, Any?> = emptyMap()) {
        diagnostics.record(eventName, mapOf("operation" to operation, "message" to message) + extra)
    }

    private fun updateLinkIntegrity(next: LinkIntegrity) {
        if (next == linkIntegrity) return
        linkIntegrity = next
        listener.onLinkIntegrityChanged(next)
    }

    private fun ByteArray.byteAt(index: Int): Int = this[index].toInt() and 0xff

    companion object {
        const val SEND_RETRY_DELAY_MS = 120L
        const val ODOMETER_FALLBACK_POLL_MS = 2_000L
        const val LINK_INTEGRITY_BMS_TIMEOUT_MS = 12_000L
        const val LINK_INTEGRITY_CHECK_TIMEOUT_MS = 20_000L
        const val TELEMETRY_STALE_MS = 4_000L
        private const val OPERATION_CONNECT = "connect"
        private const val OPERATION_TELEMETRY = "telemetry"
        private val LINK_START_PHASES = setOf(BoardPhase.Connecting, BoardPhase.Reconnecting, BoardPhase.Rescanning)
        private val HANDSHAKE_PHASES = setOf(BoardPhase.Connecting, BoardPhase.Discovering, BoardPhase.Subscribing)
        private val READY_FROM_PHASES = setOf(BoardPhase.WaitingForTelemetry, BoardPhase.Stale)
        private val TELEMETRY_PHASES = READY_FROM_PHASES + BoardPhase.Connected
    }
}
