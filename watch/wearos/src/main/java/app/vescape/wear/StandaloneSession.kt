package app.vescape.wear

import androidx.annotation.MainThread
import app.vescape.core.alerts.AlertEngine
import app.vescape.core.battery.BatterySocEstimator
import app.vescape.core.battery.SocMedianWindow
import app.vescape.core.connection.BoardLinkCue
import app.vescape.core.connection.BoardLinkCueController
import app.vescape.core.connection.BoardPhase
import app.vescape.core.connection.BoardSessionEngine
import app.vescape.core.connection.BoardSessionEngineListener
import app.vescape.core.connection.BoardSessionSpec
import app.vescape.core.connection.SessionTransport
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.connection.pollIntervalMsForHz
import app.vescape.core.faults.VescFaultSessionCoordinator
import app.vescape.core.lights.BoardLightsCoordinator
import app.vescape.core.protocol.BmsTelemetry
import app.vescape.core.protocol.BoardLightsState
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.protocol.buildLightsStateQuery
import app.vescape.core.recording.IdlePauseDetector
import app.vescape.core.recording.IdlePauseTransition
import app.vescape.core.recording.effectivePollIntervalMs
import app.vescape.core.recording.isRefloatEngaged
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.runtime.Scheduler
import app.vescape.core.standalone.StandaloneBatteryConfig
import app.vescape.core.standalone.StandaloneBoard
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSessionCoordinator
import app.vescape.core.warnings.BoardWarningSessionSink
import app.vescape.core.warnings.BoardWarningSeverity
import app.vescape.core.warnings.ConfigSafetyReport
import expo.modules.vescapecore.protocol.VescGattClient
import expo.modules.vescapecore.reconnect.ReconnectBlePort
import expo.modules.vescapecore.reconnect.ReconnectListener
import expo.modules.vescapecore.reconnect.ReconnectScanMatch
import expo.modules.vescapecore.reconnect.ReconnectScheduler
import expo.modules.vescapecore.watch.WatchLightsRelay
import expo.modules.vescapecore.watch.WatchLightsSwitch

/** @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt `GATT_CONNECT_TIMEOUT_MS` */
private const val GATT_CONNECT_TIMEOUT_MS = 6_000L

internal const val STANDALONE_FIRST_CONNECT_GIVE_UP_MS = 60_000L
internal const val STANDALONE_RECONNECT_GIVE_UP_MS = 10 * 60_000L

private const val STANDALONE_ACTIVE_POLL_HZ = 10
private const val STANDALONE_RESTING_POLL_HZ = 4

internal fun standalonePollIntervalMs(wakeLevel: WakeLevel, idlePaused: Boolean, configuredHz: Int): Long {
    val capHz = if (wakeLevel == WakeLevel.ACTIVE) STANDALONE_ACTIVE_POLL_HZ else STANDALONE_RESTING_POLL_HZ
    val hz = if (configuredHz > 0) minOf(configuredHz, capHz) else capHz
    return effectivePollIntervalMs(pollIntervalMsForHz(hz), idlePaused, appVisible = false, imuSeriesFocused = false)
}

@MainThread
internal interface StandaloneTransport : SessionTransport {
    fun release(onReleased: () -> Unit)
}

@MainThread
internal class StandaloneGattTransport(private val client: VescGattClient) :
    StandaloneTransport, SessionTransport by client {
    override fun release(onReleased: () -> Unit) = client.release(onReleased)
}

@MainThread
internal interface StandaloneSessionListener {
    fun onPhaseChanged(phase: BoardPhase)
    fun onBoardReady()
    fun onTelemetry(telemetry: RefloatTelemetry, batteryPercent: Double?)
    fun onOdometer(meters: Double)
    fun onIdlePauseChanged(paused: Boolean)
    fun onConnectionLost(lastTelemetryAtMs: Long?, reason: String)
    fun onFaultObserved(faultCode: Int?, telemetry: RefloatTelemetry)
    fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String)
    fun onLightsChanged(lights: WatchBoardLights)
    fun onDiagnostic(eventName: String)
    fun onFailure(site: String, error: Throwable)
    fun onGaveUp(everConnected: Boolean)
}

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionController.kt
 * @platform-diff The wrist has no Board config, External Batteries, Accessories or remote input, so it
 *   reads lights with an empty-mask request instead of from the Refloat config, and gives up on a
 *   Board that stays away so its wake lock cannot outlive the ride.
 * TODO(watchOS parity): the watchOS standalone host arrives with #839.
 */
@MainThread
internal class StandaloneSession(
    val board: StandaloneBoard,
    private val bleId: String,
    private val settings: StandaloneSettings,
    private val scheduler: Scheduler,
    openTransport: (SessionTransportListener) -> StandaloneTransport,
    reconnectPort: ReconnectBlePort,
    private val alerts: WristAlerts,
    private val listener: StandaloneSessionListener,
    elapsedMs: () -> Long,
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    private val rules = board.alertRules.map { it.toAlertRule(board.id) }
    private val batteryConfig = board.batteryConfig?.toEstimatorMap()
    private val configuredSeriesCount = (board.batteryConfig as? StandaloneBatteryConfig.Preset)?.seriesCount
    private val socWindow = SocMedianWindow(settings.socEstimateWindowSeconds * 1_000L)
    private val alertEngine = AlertEngine(nowMs)
    private val idlePause = IdlePauseDetector()
    private val faults = VescFaultSessionCoordinator(scheduler, nowMs)
    private val warnings = BoardWarningSessionCoordinator(WarningSink())
    private val lights = BoardLightsCoordinator(
        scheduler = scheduler,
        onEchoTimeout = { listener.onDiagnostic("lights_echo_timeout") },
        onLightsChanged = { publishLights() },
    )
    private val lightsRelay = WatchLightsRelay(
        scheduler = scheduler,
        currentLights = { lights.state },
        setLights = ::sendLights,
        record = { name, _ -> listener.onDiagnostic(name) },
    )
    private val linkCues = BoardLinkCueController(scheduler, elapsedMs) { cue ->
        if (cue == BoardLinkCue.OFF) alerts.connectionLost()
    }
    private val engine: BoardSessionEngine = BoardSessionEngine(
        scheduler = scheduler,
        listener = EngineEvents(),
        diagnostics = { name, _ -> listener.onDiagnostic(name) },
        nowMs = nowMs,
    )
    private val transport = openTransport(TransportEvents())
    private val reconnect = ReconnectScheduler(
        scheduler = scheduler,
        port = reconnectPort,
        listener = ReconnectEvents(),
        appForeground = { wakeLevel == WakeLevel.ACTIVE },
    )
    private var giveUp: Cancellable? = null
    private var everConnected = false
    private var ended = false
    private var linkReleased = false
    private val linkReleaseWaiters = ArrayList<() -> Unit>()

    var wakeLevel: WakeLevel = WakeLevel.ACTIVE
        set(value) {
            if (field == value) return
            field = value
            updatePollInterval()
        }

    val phase: BoardPhase get() = engine.phase

    val isIdlePaused: Boolean get() = idlePause.isPaused

    fun start() {
        BatterySocEstimator.ensureLoaded()
        engine.beginSession(
            BoardSessionSpec(
                transport = board.transport,
                hasBms = board.linkIdentity.hasBms == true,
                linkIdentity = board.linkIdentity,
                connectTimeoutMs = GATT_CONNECT_TIMEOUT_MS,
            ),
            transport,
        )
        warnings.setEnabled(settings.boardWarningsEnabled, linkTrusted = false, hasFreshBoardConfig = false)
        warnings.beginSession()
        faults.resetObservation()
        engine.markOutdatedIfIncomplete()
        armGiveUp()
        openLink()
    }

    fun end() {
        if (ended) return
        ended = true
        try {
            giveUp?.cancel()
            reconnect.cancelAndReset()
            engine.stopPolling()
        } finally {
            transport.release(::onLinkReleased)
        }
        alerts.stop()
        linkCues.reset()
        lights.clearState()
        engine.endSession()
        warnings.endSession(board.id)
    }

    fun whenLinkReleased(waiter: () -> Unit) {
        if (linkReleased) waiter() else linkReleaseWaiters.add(waiter)
    }

    private fun onLinkReleased() {
        linkReleased = true
        while (linkReleaseWaiters.isNotEmpty()) linkReleaseWaiters.removeAt(0)()
    }

    fun setLights(switch: LightSwitch, on: Boolean) = lightsRelay.accept(
        when (switch) {
            LightSwitch.LEDS -> WatchLightsSwitch.LEDS
            LightSwitch.HEADLIGHT -> WatchLightsSwitch.HEADLIGHT
        },
        on,
    )

    private fun sendLights(enabled: Boolean, headlightsEnabled: Boolean): Boolean = lights.setLights(
        enabled = enabled,
        headlightsEnabled = headlightsEnabled,
        commandsTrusted = !ended && engine.firmwareCommandsTrusted,
        transport = board.transport,
        refloatBaseVersion = board.linkIdentity.refloatBaseVersion,
        configWriteInFlight = false,
        send = engine::sendPayload,
    )

    private fun readLights() {
        val generation = lights.generation(board.linkIdentity.refloatBaseVersion)
        engine.sendPayloadWithRetry(buildLightsStateQuery(board.transport, generation))
    }

    private fun publishLights() {
        if (ended) return
        val state = lights.state
        listener.onLightsChanged(
            WatchBoardLights(
                lightsEnabled = state?.enabled,
                headlightsEnabled = state?.headlightsEnabled,
                lightsControllable = engine.firmwareCommandsTrusted,
            ),
        )
    }

    private fun openLink() {
        try {
            engine.connect(bleId)
        } catch (error: RuntimeException) {
            listener.onFailure("board connect", error)
            giveUpNow()
        }
    }

    private fun scheduleReconnect(reason: String, gattStatus: Int? = null) {
        val session = engine.session ?: return
        val wasPaused = idlePause.isPaused
        idlePause.reset()
        if (wasPaused) listener.onIdlePauseChanged(false)
        if (engine.phase == BoardPhase.Connected || engine.phase == BoardPhase.Stale) linkCues.lost()
        if (giveUp == null) armGiveUp()
        reconnect.schedule(session, bleId, reason, gattStatus)
    }

    private fun armGiveUp() {
        val delayMs = if (everConnected) STANDALONE_RECONNECT_GIVE_UP_MS else STANDALONE_FIRST_CONNECT_GIVE_UP_MS
        giveUp = scheduler.postDelayed(delayMs, ::giveUpNow)
    }

    private fun giveUpNow() {
        if (ended) return
        linkCues.failed()
        end()
        listener.onGaveUp(everConnected)
    }

    private fun updatePollInterval() = engine.setPollIntervalMs(pollIntervalMs())

    private fun pollIntervalMs(): Long = standalonePollIntervalMs(wakeLevel, idlePause.isPaused, settings.pollRateHz)

    private inner class EngineEvents : BoardSessionEngineListener {
        override fun onRxChunk(chunk: ByteArray) = Unit

        override fun onTelemetry(frame: RefloatTelemetry, session: BoardSession) {
            if (settings.vescFaultCollectionEnabled && faults.shouldDispatchNormal()) listener.onFaultObserved(null, frame)
            val batteryPercent = BatterySocEstimator
                .estimateBatteryPercent(frame.batteryVoltage, batteryConfig, frame.batteryCurrent)
                ?.let { socWindow.median(it, frame.lastPacketAt) }
            alerts.deliver(alertEngine.evaluate(rules, frame, batteryPercent))
            val pauseTransition = idlePause.onSample(frame.state)
            if (pauseTransition != null) {
                updatePollInterval()
                listener.onIdlePauseChanged(pauseTransition == IdlePauseTransition.Paused)
            }
            linkCues.sample(isRefloatEngaged(frame.state))
            listener.onTelemetry(frame, batteryPercent)
        }

        override fun onFaultFrame(frame: RefloatTelemetry, session: BoardSession) {
            alerts.stopGeiger()
            if (!settings.vescFaultCollectionEnabled || !faults.shouldDispatchFault(frame.faultCode)) return
            listener.onFaultObserved(frame.faultCode, frame)
        }

        override fun onBms(bms: BmsTelemetry) = warnings.onBms(board.id, bms, configuredSeriesCount = configuredSeriesCount)

        override fun onLinkIntegrityChanged(integrity: LinkIntegrity) {
            if (integrity == LinkIntegrity.Trusted) readLights()
            publishLights()
        }

        override fun onLightsEcho(lights: BoardLightsState) {
            this@StandaloneSession.lights.onLightsEcho(
                lights = lights,
                refloatBaseVersion = board.linkIdentity.refloatBaseVersion,
                configWriteInFlight = false,
            )
        }

        override fun onPhaseChanged(phase: BoardPhase) {
            publishLights()
            listener.onPhaseChanged(phase)
        }

        override fun onBoardReady() {
            everConnected = true
            giveUp?.cancel()
            giveUp = null
            reconnect.resetAttempts()
            alerts.linkRestored()
            linkCues.ready()
            listener.onBoardReady()
        }

        override fun onConnectTimeout(stage: BoardPhase, elapsedMs: Long, timeoutMs: Long) =
            scheduleReconnect("connect timed out")

        override fun onBoardReadyTimeout(timeoutMs: Long) = scheduleReconnect("no telemetry")

        override fun onTelemetryStale(lastTelemetryAtMs: Long?) = scheduleReconnect("telemetry stale")

        override fun onTelemetryParseFailed(payload: ByteArray) = Unit
        override fun onFirmwareVersion(version: String) = Unit
        override fun onControllerId(controllerId: String) = Unit
        override fun onOdometer(meters: Double) = listener.onOdometer(meters)
        override fun onConfigPayload(payload: ByteArray) = Unit
        override fun onMcconfPayload(body: ByteArray) = Unit
        override fun onPrintPayload(body: ByteArray) = Unit
    }

    private inner class TransportEvents : SessionTransportListener {
        override fun onTransportConnected() {
            engine.onTransportConnected()
        }

        override fun onTransportSubscribing() {
            engine.onTransportSubscribing()
        }

        override fun onTransportReady() {
            if (engine.onTransportReady()) engine.startPolling(pollIntervalMs())
        }

        override fun onTransportDisconnected(intentional: Boolean, status: Int?, message: String?) {
            if (ended || intentional) return
            engine.onLinkDropped()
            engine.stopPolling()
            scheduleReconnect(message ?: "board disconnected", status)
        }

        override fun onTransportFailure(code: String, message: String) {
            if (!ended) scheduleReconnect(message)
        }

        override fun onTransportBytes(chunk: ByteArray) = engine.onTransportBytes(chunk)
    }

    private inner class ReconnectEvents : ReconnectListener {
        override fun isReconnectActive(session: BoardSession): Boolean =
            engine.isCurrent(session) &&
                (engine.phase == BoardPhase.Reconnecting || engine.phase == BoardPhase.Rescanning)

        override fun onAttempt(session: BoardSession, reason: String, gattStatus: Int?, nextAttempt: Int) {
            listener.onConnectionLost(engine.lastTelemetryAtMs, reason)
            engine.stopPolling()
            alerts.stopGeiger()
            transport.disconnect(intentional = false)
            lights.clearState()
            engine.enterReconnecting()
        }

        override fun onScanStart(session: BoardSession) = engine.setRescanning(true)

        override fun startDirectReconnect(session: BoardSession, reason: String) = openLink()

        override fun onScanFailed(session: BoardSession, errorCode: Int) =
            listener.onDiagnostic("reconnect_scan_failed $errorCode")

        override fun onScanStartFailed(session: BoardSession, error: String?) =
            listener.onDiagnostic("reconnect_scan_start_failed")

        override fun onScanFound(session: BoardSession, match: ReconnectScanMatch) = Unit
        override fun onScanTimeout(session: BoardSession) = Unit
        override fun onMissingTarget(session: BoardSession) = Unit
        override fun onScannerUnavailable(session: BoardSession) = Unit
    }

    private inner class WarningSink : BoardWarningSessionSink {
        override fun onFinding(
            boardId: String,
            kind: BoardWarningKind,
            severity: BoardWarningSeverity,
            payloadJson: String,
        ) = listener.onBoardWarning(kind, severity, payloadJson)

        override fun onEvaluationFailure(site: String, error: Throwable) =
            listener.onFailure("warning evaluation $site", error)

        override fun onConfigSafetyReport(boardId: String, report: ConfigSafetyReport, retiredWire: List<String>) = Unit
        override fun onSessionEndClean(boardId: String, cleanKinds: List<BoardWarningKind>) = Unit
    }
}
