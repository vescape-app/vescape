package expo.modules.vescapecore.connection

import android.Manifest
import android.annotation.SuppressLint
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import app.vescape.core.alerts.withLegalModeOverlay
import app.vescape.core.config.BoardConfigFlagField
import app.vescape.core.config.BoardConfigFreshness
import app.vescape.core.config.BoardConfigOperationOrigin
import app.vescape.core.config.BoardConfigValues
import app.vescape.core.config.BoardRideState
import app.vescape.core.config.McconfDecodeResult
import app.vescape.core.config.McconfDecoder
import app.vescape.core.config.MotorConfigValues
import app.vescape.core.config.RefloatConfigEncodeException
import app.vescape.core.config.RefloatConfigErrorCode
import app.vescape.core.config.RefloatConfigSchemaParser
import app.vescape.core.connection.BoardLinkConfigKind
import app.vescape.core.connection.BoardLinkCueController
import app.vescape.core.connection.BoardPhase
import app.vescape.core.connection.BoardSessionEngine
import app.vescape.core.connection.BoardSessionEngineListener
import app.vescape.core.connection.BoardSessionSpec
import app.vescape.core.connection.ReconnectPolicy
import app.vescape.core.connection.RideDropoutGrace
import app.vescape.core.connection.SessionTransport
import app.vescape.core.connection.SessionTransportListener
import app.vescape.core.connection.pollIntervalMsForHz
import app.vescape.core.faults.VescFaultSessionCoordinator
import app.vescape.core.lights.BoardLightsCoordinator
import app.vescape.core.location.GpsSessionDiagnostics
import app.vescape.core.location.LocationSnapshot
import app.vescape.core.power.BoardPowerOffCoordinator
import app.vescape.core.power.BoardPowerOffOutcome
import app.vescape.core.power.supportsBoardPowerOff
import app.vescape.core.protocol.BmsTelemetry
import app.vescape.core.protocol.BoardLightsState
import app.vescape.core.protocol.BoardMoveGeneration
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_BMS_GET_VALUES
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_GET_MCCONF
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.protocol.parseBmsValues
import app.vescape.core.protocol.parseRefloatGetAllData
import app.vescape.core.recording.IdlePauseDetector
import app.vescape.core.recording.IdlePauseTransition
import app.vescape.core.recording.effectivePollIntervalMs
import app.vescape.core.recording.isRefloatEngaged
import app.vescape.core.remote.BoardMoveController
import app.vescape.core.remote.RemoteInputArbiter
import app.vescape.core.remote.RemoteInputOwner
import app.vescape.core.remote.RemoteTiltController
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.runtime.Scheduler
import app.vescape.core.runtime.legalModeEnableError
import app.vescape.core.runtime.postDelayedForSession
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSessionCoordinator
import app.vescape.core.warnings.BoardWarningSessionSink
import app.vescape.core.warnings.BoardWarningSeverity
import app.vescape.core.warnings.BoardWarningToggleAction
import app.vescape.core.warnings.ConfigSafetyReport
import expo.modules.kotlin.jni.NativeArrayBuffer
import expo.modules.vescapecore.VescLiveStateSnapshot
import expo.modules.vescapecore.accessory.AccessorySessionManager
import expo.modules.vescapecore.accessory.BoardGroundClearanceBinding
import expo.modules.vescapecore.alerts.AlertCoordinator
import expo.modules.vescapecore.alerts.AlertFeedback
import expo.modules.vescapecore.alerts.AlertFeedbackSink
import expo.modules.vescapecore.buildLiveState
import expo.modules.vescapecore.config.ConfigConnectionSnapshot
import expo.modules.vescapecore.config.ConfigRWController
import expo.modules.vescapecore.config.ConfigRWControllerPort
import expo.modules.vescapecore.config.PendingConfigRead
import expo.modules.vescapecore.config.PendingConfigWrite
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.diagnostics.DiagnosticContext
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.diagnostics.DiagnosticsRecorder
import expo.modules.vescapecore.externalbattery.ExternalBatterySessionManager
import expo.modules.vescapecore.faults.VescFaultCaptureCoordinator
import expo.modules.vescapecore.faults.VescFaultCoordinator
import expo.modules.vescapecore.location.GpsDemand
import expo.modules.vescapecore.location.GpsMonitor
import expo.modules.vescapecore.location.GpsPhase
import expo.modules.vescapecore.location.GpsPowerMode
import expo.modules.vescapecore.location.LegalPolicyCoordinator
import expo.modules.vescapecore.location.LocationTracker
import expo.modules.vescapecore.location.SimulatedGpsSource
import expo.modules.vescapecore.location.isPreciseGpsFix
import expo.modules.vescapecore.location.resolveSimulatedGpsSource
import expo.modules.vescapecore.location.resolveVirtualHeading
import expo.modules.vescapecore.navigation.NavigationController
import expo.modules.vescapecore.notices.RideNotice
import expo.modules.vescapecore.notices.RideNotices
import expo.modules.vescapecore.notification.NotificationController
import expo.modules.vescapecore.notification.NotificationPresenter
import expo.modules.vescapecore.notification.NotificationUpdateGate
import expo.modules.vescapecore.protocol.VescGattClient
import expo.modules.vescapecore.protocol.toCapture
import expo.modules.vescapecore.reconnect.ReconnectBlePort
import expo.modules.vescapecore.reconnect.ReconnectBleScanner
import expo.modules.vescapecore.reconnect.ReconnectListener
import expo.modules.vescapecore.reconnect.ReconnectScanMatch
import expo.modules.vescapecore.reconnect.ReconnectScheduler
import expo.modules.vescapecore.recording.RecordingCoordinator
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.remoteTiltWire
import expo.modules.vescapecore.replay.ReplayEvent
import expo.modules.vescapecore.replay.ReplayLocation
import expo.modules.vescapecore.replay.SimulatedBoard
import expo.modules.vescapecore.runtime.HandlerScheduler
import expo.modules.vescapecore.service.ACTION_CONNECT_FROM_NOTIFICATION
import expo.modules.vescapecore.service.ACTION_DISCONNECT_FROM_NOTIFICATION
import expo.modules.vescapecore.service.ACTION_EXIT_FROM_NOTIFICATION
import expo.modules.vescapecore.service.BoardProbeAutoStartGate
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.service.CompanionRestartGate
import expo.modules.vescapecore.service.CoreForegroundService
import expo.modules.vescapecore.service.ManualDisconnectAutoStartGate
import expo.modules.vescapecore.service.PendingStart
import expo.modules.vescapecore.service.SessionConfig
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import expo.modules.vescapecore.service.foregroundServiceType
import expo.modules.vescapecore.service.foregroundServiceTypeForConnectedDevicePromotion
import expo.modules.vescapecore.service.virtualBoardId
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.BatterySocEstimator
import expo.modules.vescapecore.telemetry.BmsSeriesFrame
import expo.modules.vescapecore.telemetry.BmsSeriesRing
import expo.modules.vescapecore.telemetry.LiveSeriesEmitter
import expo.modules.vescapecore.telemetry.METRIC_MAX_DUTY
import expo.modules.vescapecore.telemetry.ProcessedTelemetry
import expo.modules.vescapecore.telemetry.SocMedianWindow
import expo.modules.vescapecore.telemetry.TelemetryCapture
import expo.modules.vescapecore.telemetry.TelemetryPipeline
import expo.modules.vescapecore.telemetry.TelemetryRepository
import expo.modules.vescapecore.telemetry.encodeBmsSeriesColumns
import expo.modules.vescapecore.telemetry.toMetricSanitizerConfig
import expo.modules.vescapecore.virtualboard.VirtualBoardError
import expo.modules.vescapecore.virtualboard.VirtualBoardLink
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.VirtualWorldHandle
import expo.modules.vescapecore.virtualboard.VirtualWorldState
import expo.modules.vescapecore.warnings.BoardWarningRegistry
import expo.modules.vescapecore.watch.GeoPoint
import expo.modules.vescapecore.watch.RideTogetherFrame
import expo.modules.vescapecore.watch.WatchBoard
import expo.modules.vescapecore.watch.WatchLastBatteryPusher
import expo.modules.vescapecore.watch.WatchLightsRelay
import expo.modules.vescapecore.watch.WatchLightsSwitch
import expo.modules.vescapecore.watch.WatchMirrorWakeLevel
import expo.modules.vescapecore.watch.WatchMoveRelay
import expo.modules.vescapecore.watch.WatchRideNoticePusher
import expo.modules.vescapecore.watch.WatchRouteMirror
import expo.modules.vescapecore.watch.WatchSnapshot
import expo.modules.vescapecore.watch.WatchTiltControl
import expo.modules.vescapecore.watch.androidWatchMirror
import expo.modules.vescapecore.watch.offsetMeters
import expo.modules.vescapecore.watch.toWatchSettings
import expo.modules.vescapecore.weather.SessionWeatherCoordinator
import expo.modules.vescapecore.weather.WeatherAlertLine
import expo.modules.vescapecore.weather.WeatherAlertSettings
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val CHANNEL_ID = "vesc_monitoring_v5"
private const val NOTIFICATION_ID = 1001
private const val LIVE_SERIES_INTERVAL_MS = 1_000L
private const val LIVE_SERIES_BUCKETS = 64
private const val NOTIFICATION_TELEMETRY_INTERVAL_MS = 10_000L
private const val CONFIG_SAFETY_READ_DELAY_MS = 400L
private val UNDECODABLE_BOARD_CONFIG_CODES = setOf(
    RefloatConfigErrorCode.UNSUPPORTED_SCHEMA.name,
    RefloatConfigErrorCode.CONFIG_DECODE_FAILED.name,
)

// @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `settleConnect`
internal const val SESSION_ENDED_ERROR_CODE = "ERROR"
internal const val SESSION_ENDED_ERROR_MESSAGE = "Board session ended"

// @platform-diff Android's GATT connect fails fast on its own; iOS waits 20 s because CoreBluetooth
// `connect` never times out.
private const val GATT_CONNECT_TIMEOUT_MS = 6_000L

@MainThread
@SuppressLint("MissingPermission")
internal class BoardSessionController(
    private val service: CoreForegroundService,
    private val scheduler: Scheduler = HandlerScheduler(Handler(Looper.getMainLooper())),
    private val suppliedTransport: SessionTransport? = null,
    private val suppliedReconnectPort: ReconnectBlePort? = null,
    private val suppliedAlertFeedback: AlertFeedbackSink? = null,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val engine: BoardSessionEngine = BoardSessionEngine(
        scheduler = scheduler,
        listener = object : BoardSessionEngineListener {
            override fun onRxChunk(chunk: ByteArray) = recordingCoordinator.recordChunk("rx", chunk)
            override fun onTelemetry(frame: RefloatTelemetry, session: BoardSession) =
                handleTelemetryFrame(frame.copy(location = locationTracker.liveLocation), session)
            override fun onFaultFrame(frame: RefloatTelemetry, session: BoardSession) = handleFaultFrame(frame, session)
            override fun onTelemetryParseFailed(payload: ByteArray) = Unit
            override fun onBms(bms: BmsTelemetry) = handleBms(bms)
            override fun onFirmwareVersion(version: String) {
                fwVersionString = version
                emitState()
            }
            override fun onOdometer(meters: Double) = persistLastOdometer(meters, System.currentTimeMillis())
            override fun onLinkIntegrityChanged(integrity: LinkIntegrity) = handleLinkIntegrityChanged(integrity)
            override fun onLightsEcho(lights: BoardLightsState) = onBoardLightsEcho(lights)
            override fun onConfigPayload(payload: ByteArray) {
                configController.onPayload(payload, System.currentTimeMillis())
            }
            override fun onMcconfPayload(body: ByteArray) = handleMcconfPayload(body)
            override fun onPrintPayload(body: ByteArray) = faultSession.onPrintPayload(body)
            override fun onPhaseChanged(phase: BoardPhase) = publishPhase()
            override fun onBoardReady() = handleBoardReady()
            override fun onConnectTimeout(stage: BoardPhase, elapsedMs: Long, timeoutMs: Long) =
                handleConnectTimeout(stage, elapsedMs, timeoutMs)
            override fun onBoardReadyTimeout(timeoutMs: Long) = handleBoardReadyTimeout()
            override fun onTelemetryStale(lastTelemetryAtMs: Long?) = handleTelemetryStale()
        },
        diagnostics = { name, properties ->
            recordLocalDiagnostic(name, boardConfig, properties.getValue("operation") as String, properties)
        },
    )
    private val boardSession: BoardSession? get() = engine.session
    private val idlePauseDetector = IdlePauseDetector()
    private var configuredPollIntervalMs: Long = 0L
    private val connectionCoordinator = ConnectionCoordinator(
        scheduler = scheduler,
        isCurrentSession = ::isCurrentBoardSession,
    )
    private val remoteTiltController = RemoteTiltController(
        scheduler = scheduler,
        transport = {
            if (boardStatus == BoardPhase.Connected && boardConfig != null) currentBoardTransport() else null
        },
        send = { payload, urgent -> transport.sendRemoteInput(payload, urgent) },
        speedKmh = { telemetry?.speed?.takeUnless { isTelemetryStale() } },
    )
    private val boardMoveController = BoardMoveController(
        scheduler = scheduler,
        transport = {
            if (boardStatus == BoardPhase.Connected && boardConfig != null) currentBoardTransport() else null
        },
        canMove = { engine.firmwareCommandsTrusted },
        generation = { BoardMoveGeneration.forBaseVersion(boardConfig?.refloatBaseVersion) },
        send = { payload, urgent -> transport.sendRemoteInput(payload, urgent) },
    )

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `remoteInput`
     */
    private val remoteInput = RemoteInputArbiter(
        tilt = remoteTiltController,
        move = boardMoveController,
        nowMs = { SystemClock.elapsedRealtime() },
        sensorBound = AccessorySessionManager::groundClearanceBound,
    )
    private val groundClearanceBinding = BoardGroundClearanceBinding(
        remoteInput,
        AccessorySessionManager::groundClearanceBound,
        AccessorySessionManager::groundClearanceTilt,
    )
    private val lightsCoordinator by lazy {
        BoardLightsCoordinator(
            scheduler = scheduler,
            onEchoTimeout = ::onLegacyLightsEchoTimeout,
            onLightsChanged = { publishBoardLights() },
        )
    }
    private val faultSession by lazy {
        VescFaultSessionCoordinator(scheduler = scheduler)
    }
    private val gpsDiagnostics = GpsSessionDiagnostics()
    private val dropoutGrace by lazy {
        RideDropoutGrace(
            scheduler = scheduler,
            onGraceExpired = {
                sessionWeather.onRideEnded()
                alertFeedback.goIdle()
            },
            onDemandChanged = ::refreshGpsDemand,
        )
    }
    private val boardLinkCues by lazy {
        BoardLinkCueController(
            scheduler = scheduler,
            elapsedMs = SystemClock::elapsedRealtime,
            onCue = { cue -> alertFeedback.boardLinkCue(cue, playCue = connectionSoundsEnabled) },
        )
    }
    private val warningFailuresReported = HashSet<String>()
    private val warningWriteExceptionHandler = CoroutineExceptionHandler { _, throwable ->
        scheduler.post { reportWarningFailure("registry_write", throwable) }
    }
    private val faultWriteExceptionHandler = CoroutineExceptionHandler { _, throwable ->
        RecordingStorageFailure.report("vesc_fault_write", "write_failed", throwable)
    }
    private val warningSession by lazy {
        BoardWarningSessionCoordinator(
            sink = object : BoardWarningSessionSink {
                override fun onFinding(
                    boardId: String,
                    kind: BoardWarningKind,
                    severity: BoardWarningSeverity,
                    payloadJson: String,
                ) {
                    val registry = BoardWarningRegistry.get(service.applicationContext)
                    launchWarningWrite { registry.reportFinding(boardId, kind, severity, payloadJson) }
                }

                override fun onConfigSafetyReport(
                    boardId: String,
                    report: ConfigSafetyReport,
                    retiredWire: List<String>,
                ) {
                    val registry = BoardWarningRegistry.get(service.applicationContext)
                    launchWarningWrite {
                        for (finding in report.findings) {
                            registry.reportFinding(boardId, finding.kind, finding.severity, finding.payloadJson)
                        }
                        for (kind in report.cleanKinds) {
                            registry.reportCleanEvaluation(boardId, kind)
                        }
                        for (wire in retiredWire) {
                            registry.reportCleanEvaluation(boardId, wire)
                        }
                    }
                }

                override fun onSessionEndClean(boardId: String, cleanKinds: List<BoardWarningKind>) {
                    val registry = BoardWarningRegistry.get(service.applicationContext)
                    launchWarningWrite {
                        for (kind in cleanKinds) {
                            registry.reportCleanEvaluation(boardId, kind)
                        }
                    }
                }

                override fun onEvaluationFailure(site: String, error: Throwable) {
                    reportWarningFailure(site, error)
                }
            },
        )
    }
    private val notificationController by lazy {
        NotificationController(
            service = service,
            serviceClass = CoreForegroundService::class.java,
            channelId = CHANNEL_ID,
            notificationId = NOTIFICATION_ID,
            stopAction = ACTION_EXIT_FROM_NOTIFICATION,
            connectAction = ACTION_CONNECT_FROM_NOTIFICATION,
            disconnectAction = ACTION_DISCONNECT_FROM_NOTIFICATION,
        )
    }
    private val presenter by lazy {
        NotificationPresenter(
            controller = notificationController,
            deviceName = { boardConfig?.deviceName ?: selectedBoardName },
            sessionActive = { boardConfig != null },
            canConnect = { boardConfig == null && selectedBoardName != null },
            // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `liveActivityNoticeContent`
            rideNotice = {
                notificationNotice?.content?.takeUnless { c -> c.expiresAt?.let { it <= System.currentTimeMillis() } == true }
            },
        )
    }
    private val notificationGate = NotificationUpdateGate(NOTIFICATION_TELEMETRY_INTERVAL_MS)
    private val alertAudioThread by lazy {
        android.os.HandlerThread("vescape-alert-audio", android.os.Process.THREAD_PRIORITY_URGENT_AUDIO).apply { start() }
    }
    private val alertFeedback: AlertFeedbackSink by lazy {
        suppliedAlertFeedback ?: AlertFeedback(service, Handler(alertAudioThread.looper)) { name, props ->
            mainHandler.post { recordLocalDiagnostic(name, boardConfig, "alert_audio", props) }
        }
    }
    private val alertCoordinator by lazy { AlertCoordinator(feedback = { alertFeedback }) }
    private val diagnosticsRecorder: DiagnosticsRecorder by lazy {
        DiagnosticsRecorder(
            local = { name, props ->
                TelemetryRepository.get(service.applicationContext).recordDiagnosticEvent(name, props)
            },
            context = {
                DiagnosticContext(
                    phaseWire = boardStatus.wireValue,
                    connectionSeq = currentSessionId,
                    connectAttempt = connectionCoordinator.connectAttempt,
                    autoReconnectAttempt = reconnectScheduler.currentAttempt,
                    canId = currentCanId,
                    directConnection = currentBoardTransport() == BoardTransport.Direct,
                    lastSentCommand = engine.lastSentCommand,
                    lastReceivedCommandByte = engine.lastReceivedCommand,
                    lastTelemetryAt = engine.lastTelemetryAtMs ?: 0L,
                )
            },
        )
    }
    private val telemetryPipeline: TelemetryPipeline = TelemetryPipeline(
        captureBuilder = { parsed, cfg, id -> parsed.toCapture(cfg, id) },
        nowMs = System::currentTimeMillis,
    )
    private val recordingCoordinator by lazy {
        RecordingCoordinator(
            context = service.applicationContext,
            applyLiveSettings = ::applyTelemetryPipelineSettings,
            onRecordingFailure = ::onRecordingPersistenceFailure,
        )
    }

    private fun onRecordingPersistenceFailure() {
        scheduler.post {
            recordingCoordinator.handleStorageFailure()
            emitState()
        }
    }

    private val liveSeriesEmitter by lazy {
        LiveSeriesEmitter(
            scheduler = scheduler,
            emitEvent = ::emitEvent,
            telemetryPipeline = telemetryPipeline,
            session = { boardSession },
            isCurrentSession = ::isCurrentBoardSession,
            generation = { currentSessionId },
            liveSeriesIntervalMs = LIVE_SERIES_INTERVAL_MS,
            liveSeriesBuckets = LIVE_SERIES_BUCKETS,
        )
    }
    private val watchMirror by lazy {
        androidWatchMirror(
            service.applicationContext, BoardSessionHost.appDataScope, scheduler,
            ::watchSnapshot, { telemetry != null && isTelemetryStale() }, ::rideTogetherFrame, ::recordWatchDiagnostic,
            ::refreshGpsDemand,
        )
    }
    private val sessionWeather by lazy {
        SessionWeatherCoordinator(
            appContext = service.applicationContext,
            ioScope = BoardSessionHost.appDataScope,
            isLive = { boardStatus == BoardPhase.Connected },
            speakAdvisory = { announcement -> alertFeedback.speakAdvisory(announcement) },
        )
    }
    private var rideNoticeUnsubscribe: (() -> Unit)? = null
    private var notificationNotice: RideNotice? = null
    private val watchMoveRelay by lazy {
        WatchMoveRelay(
            scheduler = scheduler,
            strengthPercent = { boardMoveStrengthPercent },
            startMove = ::startBoardMove,
            stopMove = ::stopBoardMove,
            record = ::recordWatchDiagnostic,
        )
    }
    private val watchLightsRelay by lazy {
        WatchLightsRelay(
            scheduler = scheduler,
            currentLights = { lightsCoordinator.state },
            setLights = ::setBoardLights,
            record = ::recordWatchDiagnostic,
        )
    }
    private val powerOffCoordinator by lazy { BoardPowerOffCoordinator(scheduler) }
    private val locationTracker by lazy {
        LocationTracker(
            service.applicationContext,
            BoardSessionHost.appDataScope,
            ::emitEvent,
            recordingCoordinator,
            telemetryPipeline,
        )
    }
    private val configController by lazy {
        ConfigRWController(
            scheduler,
            BoardSessionHost.appDataScope,
            { AppDataRepository.get(service.applicationContext).getTuneProfile(it) },
            object : ConfigRWControllerPort {
                override fun connection() =
                    ConfigConnectionSnapshot(
                        boardConfig,
                        boardStatus,
                        currentBoardTransport(),
                        fwVersionString,
                        engine.linkIntegrity,
                        if (lightsCoordinator.isEchoPending) boardConfigValues?.demotedToProvisional() else boardConfigValues,
                        telemetry?.let { BoardRideState(it.state, it.switchState, it.lastPacketAt) },
                    )
                override fun isPollingActive() = engine.isPolling
                override fun stopPolling() = this@BoardSessionController.stopPolling()
                override fun startPolling() = this@BoardSessionController.startPolling()
                override fun sendPayload(payload: ByteArray) = this@BoardSessionController.sendPayload(payload)
                override fun sendPayload(payload: ByteArray, tag: String?) = this@BoardSessionController.sendPayload(payload, tag)
                override fun cancelQueuedPayloads(tag: String) = transport.cancelQueuedPayloads(tag)
                override fun captureDiagnostic(name: String, properties: Map<String, Any?>) =
                    this@BoardSessionController.captureDiagnostic(name, properties)
                override fun diagnosticProperties(config: SessionConfig?, category: String) =
                    this@BoardSessionController.diagnosticProperties(config, category)
                override fun dumpDebugBytes(xmlBytes: ByteArray, configBytes: ByteArray) =
                    this@BoardSessionController.dumpRefloatConfigDebug(xmlBytes, configBytes)
                override fun onBoardConfigValues(values: BoardConfigValues, origin: BoardConfigOperationOrigin) =
                    this@BoardSessionController.onBoardConfigValues(values, origin, null)
                override fun onBoardConfigValues(
                    values: BoardConfigValues,
                    origin: BoardConfigOperationOrigin,
                    onPersisted: () -> Unit,
                ) = this@BoardSessionController.onBoardConfigValues(values, origin, onPersisted)
                override fun demoteWriteBase() {
                    boardConfigValues = boardConfigValues?.demotedToProvisional()
                }
            },
        )
    }
    private val gpsMonitor by lazy {
        GpsMonitor(
            context = service,
            looper = Looper.getMainLooper(),
            onLocation = ::onLocationUpdated,
            record = ::captureDiagnostic,
        )
    }
    private val rideTogether by lazy {
        RideTogetherSessionCoordinator(
            appContext = service.applicationContext,
            mainHandler = mainHandler,
            ioScope = BoardSessionHost.appDataScope,
            emit = ::emitEvent,
            onCue = alertFeedback::playAppCue,
            ownLocation = { locationTracker.liveLocation?.let { it.latitude to it.longitude } },
            latestLocation = { locationTracker.liveLocation },
            presenceInput = {
                val current = telemetry
                PresenceSnapshotInput(
                    latestLocation = locationTracker.liveLocation,
                    latestPreciseLocation = locationTracker.livePreciseLocation,
                    telemetry = current,
                    telemetryFresh = current != null && !isTelemetryStale(),
                    batterySoc = latestBatterySoc,
                    boardName = if (boardConfig != null) (boardConfig?.deviceName ?: selectedBoardName) else null,
                )
            },
            lastKnownLocation = {
                lastAppliedSettings.lastGpsLocation?.let { it.latitude to it.longitude }
            },
            isStopping = { isStoppingService },
            onGpsDemandChanged = ::refreshGpsDemand,
            onBecameIdle = ::stopIfIdle,
        )
    }
    private val gattClient by lazy {
        VescGattClient(
            context = service,
            handler = mainHandler,
            recorder = { recordingCoordinator.currentRecorder() },
            dispatchListener = ::dispatchGattEvent,
            listener = gattListener,
        )
    }
    private var simulatedBoard: SimulatedBoard? = null
    private var virtualBoard: VirtualBoardLink? = null
    private var virtualWorld: VirtualWorldHandle? = null
    private var virtualWorldGpsActive: Boolean? = null
    private var appliedGpsSource: SimulatedGpsSource = SimulatedGpsSource.Os
    private var rawVirtualHeadingDeg: Double? = null
    private var virtualHeadingDeg: Double? = null
    private val transport: SessionTransport get() = simulatedBoard ?: virtualBoard ?: suppliedTransport ?: gattClient
    private val activeGpsSource: SimulatedGpsSource
        get() = resolveSimulatedGpsSource(
            replayActive = simulatedBoard != null,
            virtualBoardActive = virtualBoard != null,
            realBoardActive = boardConfig != null && simulatedBoard == null && virtualBoard == null,
            worldGpsActive = virtualWorldGpsActive,
        )
    private val simulatedGpsOwned: Boolean get() = appliedGpsSource != SimulatedGpsSource.Os
    private val virtualWorldWanted: Boolean get() = appVisible || boardConfig != null

    val replayPlayback: SimulatedBoard? get() = simulatedBoard

    private var beginningSession = false

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `appVisible`
     */
    var appVisible: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            engine.setPollIntervalMs(effectivePollIntervalMs())
            syncVirtualWorld()
            refreshGpsDemand()
        }

    private val reconnectBlePort = ReconnectBleScanner(
        scanner = { bluetoothAdapter.bluetoothLeScanner },
        scheduler = scheduler,
        appForeground = { appVisible },
    )

    private val reconnectListener = object : ReconnectListener {
        override fun isReconnectActive(session: BoardSession): Boolean {
            if (!session.isActive || session !== boardSession || isStoppingService) return false
            val cfg = boardConfig ?: return false
            if (!cfg.autoReconnect) return false
            return boardStatus == BoardPhase.Reconnecting || boardStatus == BoardPhase.Rescanning
        }

        override fun onAttempt(
            session: BoardSession,
            reason: String,
            gattStatus: Int?,
            nextAttempt: Int,
        ) {
            val cfg = boardConfig ?: return
            recordingCoordinator.recordConnectionLost(
                cfg,
                engine.lastTelemetryAtMs,
                reason,
            )
            recordLocalDiagnostic(
                "reconnect_scheduled",
                cfg,
                "connect",
                mapOf(
                    "message" to reason,
                    "reason" to reason,
                    "gatt_status" to gattStatus,
                    "auto_reconnect_next_attempt" to nextAttempt,
                ),
            )
            connectionCoordinator.clearPending()
            stopPolling()
            faultSession.cancelRead()
            transport.disconnect(intentional = false)
            bmsSeriesRing.clear()
            telemetryPipeline.clearLiveTelemetry()
            boardConfigValues = boardConfigValues?.demotedToProvisional()
            lightsCoordinator.clearState()
            boardConfigReadScheduled = false
            motorConfigValues = motorConfigValues?.demotedToLastKnown()
            motorConfigRequested = false
            boardError = reason
            val retrying = boardStatus == BoardPhase.Reconnecting
            engine.enterReconnecting()
            if (retrying) {
                refreshNotification()
                emitState()
            }
        }

        override fun onScanStart(session: BoardSession) {
            engine.setRescanning(true)
            recordLocalDiagnostic(
                "reconnect_scan_started",
                boardConfig,
                "connect",
                mapOf("message" to "Reconnect scan started"),
            )
        }

        override fun onScanFound(session: BoardSession, match: ReconnectScanMatch) {
            recordLocalDiagnostic(
                "reconnect_scan_found",
                boardConfig,
                "connect",
                mapOf(
                    "message" to "Reconnect target found",
                    "scan_result_address" to match.address,
                    "rssi" to match.rssi,
                ),
            )
        }

        override fun onScanTimeout(session: BoardSession) {
            recordLocalDiagnostic(
                "reconnect_scan_timeout",
                boardConfig,
                "connect",
                mapOf(
                    "message" to "Reconnect scan timed out",
                    "timeout_ms" to ReconnectPolicy.scanTimeoutMs(),
                ),
            )
        }

        override fun onScanFailed(session: BoardSession, errorCode: Int) {
            Log.w(VESC_SESSION_TAG, "Reconnect scan failed errorCode=$errorCode")
            recordLocalDiagnostic(
                "reconnect_scan_failed",
                boardConfig,
                "connect",
                mapOf(
                    "message" to "Reconnect scan failed",
                    "error_code" to errorCode,
                ),
            )
        }

        override fun onScanStartFailed(session: BoardSession, error: String?) {
            Log.w(VESC_SESSION_TAG, "Reconnect scan start failed: $error")
            recordLocalDiagnostic(
                "reconnect_scan_start_failed",
                boardConfig,
                "connect",
                mapOf(
                    "message" to "Reconnect scan start failed",
                    "error_message" to error,
                ),
            )
        }

        override fun onMissingTarget(session: BoardSession) = Unit

        override fun onScannerUnavailable(session: BoardSession) = Unit

        override fun startDirectReconnect(session: BoardSession, reason: String) {
            val cfg = boardConfig ?: return
            recordLocalDiagnostic(
                "reconnect_direct_connect_started",
                cfg,
                "connect",
                mapOf(
                    "message" to "Reconnect direct connect started",
                    "reason" to reason,
                ),
            )
            connectionCoordinator.resetAttempts()
            boardError = null
            startBleSession(PendingStart(cfg, onSuccess = {}, onError = { _, _ -> }))
        }
    }

    private val sessionReconnectPort = object : ReconnectBlePort {
        private val port: ReconnectBlePort get() = simulatedBoard ?: virtualBoard ?: suppliedReconnectPort ?: reconnectBlePort

        override fun hasScanner(): Boolean = port.hasScanner()

        override fun startScan(
            targetId: String,
            onFound: (ReconnectScanMatch) -> Unit,
            onFailed: (errorCode: Int) -> Unit,
        ): Boolean = port.startScan(targetId, onFound, onFailed)

        override fun stopScan() = port.stopScan()
    }

    private val reconnectScheduler = ReconnectScheduler(
        scheduler = scheduler,
        port = sessionReconnectPort,
        listener = reconnectListener,
        appForeground = { appVisible },
    )

    private var boardConfig: SessionConfig? = null
    private var notificationRepaintSuppressed = false
    private var selectedBoardName: String? = null
    private var batteryConfigCache: Map<String, Any?>? = null
    private val socWindow = SocMedianWindow()
    private val bmsSeriesRing = BmsSeriesRing()
    private var imuSeriesFocused = false
    private var bmsSeriesFocused = false
    private var lastBatteryPersistedAt = 0L
    private var lastOdometerPersistedAt = 0L
    internal val boardStatus: BoardPhase get() = engine.phase
    private var publishedPhase: BoardPhase = BoardPhase.Idle
    private var boardError: String? = null
    private var telemetry: RefloatTelemetry? = null
    private var latestBatterySoc: Double? = null
    private var latestDutyExcluded = false
    private var fwVersionString: String? = null

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `gpsError`
     */
    private val gpsError: String? get() = gpsMonitor.error
    private var companionConnectPending = false
    private var isStoppingService: Boolean
        get() = engine.halted
        set(value) {
            engine.halted = value
        }
    private var connectionSoundsEnabled = true
    private var lastAppliedSettings = AppSettings()
    private var boardMoveStrengthPercent = AppSettings().boardMoveStrengthPercent
    private var autoCloseEnabled = false
    private var autoCloseDelayMinutes = 15
    private var autoCloseHandle: Cancellable? = null
    private val currentSessionId: Long get() = boardSession?.id ?: engine.sessionSequence
    private val bluetoothAdapter: BluetoothAdapter
        get() = (service.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter

    fun onCreate() {
        BatterySocEstimator.init(service)
        DiagnosticReporter.initialize(service)
        notificationController.createChannel()
        refreshSelectedBoardName()
        WatchLastBatteryPusher.push(service)
        watchMirror.start()
        WatchRideNoticePusher.start(service)
        sessionWeather.start()
        notificationNotice = RideNotices.current.firstOrNull()
        rideNoticeUnsubscribe = RideNotices.addListener(::onRideNoticesChanged)
        rideTogether.loadPublicRide()
        BoardSessionHost.appDataScope.launch { loadTelemetrySettings(service.applicationContext) }
    }

    private fun refreshSelectedBoardName() {
        val appContext = service.applicationContext
        BoardSessionHost.appDataScope.launch {
            val repo = AppDataRepository.get(appContext)
            val id = repo.getTypedSettings().selectedBoardId
            val name = id?.let { repo.getBoard(it)?.get("name") as? String }
            scheduler.post {
                selectedBoardName = name
                if (boardConfig == null && !isStoppingService) {
                    refreshNotification(force = true)
                }
            }
        }
    }

    fun connectSelectedBoardFromNotification() {
        connectSelectedBoard(recordingEnabled = false)
    }

    fun promoteConnectedDeviceForeground() {
        isStoppingService = false
        startForeground(
            foregroundServiceTypeForConnectedDevicePromotion(
                boardActive = boardConfig != null,
                gpsActive = gpsMonitor.active,
            ),
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `autoConnectSelectedBoard`
     */
    fun autoConnectSelectedBoard() {
        if (BoardProbeAutoStartGate.active) {
            Log.i(VESC_SESSION_TAG, "Auto-connect skipped: Board Probe active")
            scheduler.post { reassertForeground() }
            return
        }
        val appContext = service.applicationContext
        BoardSessionHost.appDataScope.launch {
            val settings = AppDataRepository.get(appContext).getTypedSettings()
            if (!settings.autoConnect || settings.selectedBoardId == null) {
                scheduler.post { reassertForeground() }
                return@launch
            }
            if (ManualDisconnectAutoStartGate.isSuppressed(appContext, settings.selectedBoardId)) {
                Log.i(VESC_SESSION_TAG, "Auto-connect suppressed after manual disconnect")
                scheduler.post { reassertForeground() }
                return@launch
            }
            if (CompanionRestartGate.isSuppressed(appContext)) {
                Log.i(VESC_SESSION_TAG, "Auto-connect suppressed after manual exit")
                scheduler.post { reassertForeground() }
                return@launch
            }
            scheduler.post { connectSelectedBoard(recordingEnabled = false) }
        }
    }

    fun connectCompanionDevice(address: String) {
        if (boardConfig != null || companionConnectPending) return
        isStoppingService = false
        companionConnectPending = true
        val appCtx = service.applicationContext
        BoardSessionHost.appDataScope.launch {
            try {
                resolveCompanionConnect(appCtx, address)
            } finally {
                scheduler.post { companionConnectPending = false }
            }
        }
    }

    private suspend fun resolveCompanionConnect(appCtx: Context, address: String) {
        if (BoardProbeAutoStartGate.active) {
            Log.i(VESC_SESSION_TAG, "Companion auto start skipped: Board Probe active")
            scheduler.post { reassertForeground() }
            return
        }
        if (CompanionRestartGate.isSuppressed(appCtx)) {
            Log.i(VESC_SESSION_TAG, "Companion auto start suppressed after manual exit")
            scheduler.post { reassertForeground() }
            return
        }
        val boardId = companionBoardId(AppDataRepository.get(appCtx), address)
        if (boardId == null) {
            scheduler.post { reassertForeground() }
            return
        }
        if (ManualDisconnectAutoStartGate.isSuppressed(appCtx, boardId)) {
            Log.i(VESC_SESSION_TAG, "Companion auto start suppressed after manual disconnect")
            scheduler.post { reassertForeground() }
            return
        }
        AppDataRepository.get(appCtx).setSelectedBoardId(boardId)
        val config = try {
            buildSessionConfig(appCtx, boardId, recordingEnabled = false)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Companion connect config failed: ${e.message}")
            scheduler.post { reassertForeground() }
            return
        }
        scheduler.post {
            if (boardConfig == null) {
                beginSession(
                    PendingStart(
                        config,
                        onSuccess = {},
                        onError = { _, message -> Log.w(VESC_SESSION_TAG, "Companion connect failed: $message") },
                    ),
                )
            }
        }
    }

    private suspend fun companionBoardId(repo: AppDataRepository, address: String): String? {
        val settings = repo.getTypedSettings()
        if (!settings.companionPresenceEnabled) return null
        return companionBoardIdForAddress(repo.getBoards(), address)
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `beginSession`
     */
    private fun connectSelectedBoard(recordingEnabled: Boolean) {
        if (boardConfig != null) return
        val appCtx = service.applicationContext
        BoardSessionHost.appDataScope.launch {
            val boardId = AppDataRepository.get(appCtx).getTypedSettings().selectedBoardId
            if (boardId == null) {
                scheduler.post { reassertForeground() }
                return@launch
            }
            ManualDisconnectAutoStartGate.clear(appCtx)
            val config = try {
                buildSessionConfig(appCtx, boardId, recordingEnabled = recordingEnabled)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(VESC_SESSION_TAG, "Notification connect failed: ${e.message}")
                scheduler.post { reassertForeground() }
                return@launch
            }
            scheduler.post {
                if (boardConfig == null) beginSession(PendingStart(config, onSuccess = {}, onError = { _, _ -> }))
            }
        }
    }

    fun disconnectFromNotification() {
        if (boardConfig == null) return reassertForeground()
        engine.beginDisconnecting()
        ManualDisconnectAutoStartGate.suppress(service.applicationContext, boardConfig?.appBoardId)
        stopCurrentBoardSession(emitDisconnected = true)
    }

    fun onServiceDestroy() {
        sessionWeather.stop()
        rideNoticeUnsubscribe?.invoke()
        rideNoticeUnsubscribe = null
        watchMirror.stop()
        watchMoveRelay.cancel()
        autoCloseHandle?.cancel()
        autoCloseHandle = null
        if (!isStoppingService) {
            stopCurrentBoardSession(emitDisconnected = false)
        }
        isStoppingService = true
        alertFeedback.release()
        alertAudioThread.quitSafely()
        virtualWorld?.stop(notify = false)
        virtualWorld = null
        virtualWorldGpsActive = null
        appliedGpsSource = SimulatedGpsSource.Os
        rawVirtualHeadingDeg = null
        syncVirtualHeading()
        forceStopGps()
        rideTogether.stop()
        service.stopForeground(Service.STOP_FOREGROUND_REMOVE)
    }

    val isStopping: Boolean get() = isStoppingService

    fun stopIfIdle() {
        if (boardConfig == null && !gpsMonitor.active && virtualWorldGpsActive != true && !rideTogether.active &&
            !AccessorySessionManager.hasSessions()
        ) {
            isStoppingService = true
            notificationController.cancel()
            service.stopSelf()
        }
    }

    fun consumePendingStart() {
        val start = BoardSessionHost.pending.claimPendingStart() ?: return reassertForeground()
        beginSession(start)
    }

    fun consumePendingStop() {
        val stop = BoardSessionHost.pending.claimPendingStop() ?: return reassertForeground()
        if (boardConfig != null) {
            engine.beginDisconnecting()
            ManualDisconnectAutoStartGate.suppress(service.applicationContext, boardConfig?.appBoardId)
            stopCurrentBoardSession(emitDisconnected = true)
            reassertForeground()
            stop.onSuccess()
            return
        }
        BoardSessionHost.pending.claimPendingStart()?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
        stop.onSuccess()
        reassertForeground()
    }

    fun consumeConfigRead(pending: PendingConfigRead) {
        configController.consumeRead(pending)
    }

    fun consumeConfigWrite(pending: PendingConfigWrite) {
        configController.consumeWrite(pending)
    }

    fun consumePendingGpsStart() {
        if (BoardSessionHost.pending.claimPendingGpsStart()) {
            syncVirtualWorld()
            refreshGpsDemand()
        }
        reassertForeground()
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `startRideTogetherObserve` */
    fun consumePendingRideTogetherObserve() {
        val url = BoardSessionHost.pending.claimPendingRideTogetherUrl() ?: return reassertForeground()
        isStoppingService = false
        rideTogether.startObserve(url, lookAroundRequested = BoardSessionHost.pending.isLookAroundRequested())
        reassertForeground()
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `stopRideTogetherObserve` */
    fun stopRideTogetherObserve() = rideTogether.stopObserve()

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `resyncRideTogether` */
    fun resyncRideTogether() = rideTogether.resync()

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `replayRideTogetherEvent` */
    fun replayRideTogetherEvent(name: String) = rideTogether.replayEvent(name)

    fun sendRideTogetherSignal(kind: String) = rideTogether.sendSignal(kind)

    fun clearRideTogetherSignal() = rideTogether.clearSignal()

    fun sendRideTogetherHazard(kind: String) = rideTogether.sendHazard(kind)

    fun clearRideTogetherHazard() = rideTogether.clearHazard()

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setPublicRide`
     */
    fun setPublicRide(on: Boolean, until: Long?) = rideTogether.setPublicRide(on, until)

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setPublicRideVisibility`
     */
    fun setPublicRideVisibility(visibility: String) = rideTogether.setPublicRideVisibility(visibility)

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setManualPublicRideSharing` */
    fun setManualPublicRideSharing(enabled: Boolean) = rideTogether.setManualPublicRideSharing(enabled)

    fun watchPublicRiders() = rideTogether.watchPublicRiders()

    fun stopWatchingPublicRiders() = rideTogether.stopWatchingPublicRiders()

    fun exitFromNotification() {
        armCompanionRestartGate()
        isStoppingService = true
        service.stopForeground(Service.STOP_FOREGROUND_REMOVE)
        notificationController.cancel()
        stopCurrentBoardSession(emitDisconnected = true)
        forceStopGps()
        closeAppTask()
        service.stopSelf()
    }

    private fun armCompanionRestartGate() {
        val settings = if (lastAppliedSettings != AppSettings()) lastAppliedSettings
        else BoardSessionHost.cachedSettings ?: lastAppliedSettings
        if (settings.companionPresenceEnabled) {
            CompanionRestartGate.suppressFor(service.applicationContext, settings.companionPresenceCooldownMinutes)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `stopLocationUpdates`
     */
    fun stopGpsMonitoring() {
        BoardSessionHost.pending.setPendingGpsStart(false)
        forceStopGps()
        emitState()
        if (boardConfig == null && !rideTogether.active && !AccessorySessionManager.hasSessions()) {
            isStoppingService = true
            service.stopSelf()
        } else {
            reassertForeground()
        }
    }

    private fun forceStopGps() {
        dropoutGrace.clear()
        gpsMonitor.stop()
    }

    internal fun beginSession(start: PendingStart) {
        isStoppingService = false
        beginningSession = true
        try {
            withNotificationRepaintSuppressed { stopCurrentBoardSession(emitDisconnected = false) }
        } finally {
            beginningSession = false
        }
        val preloadedSettings = start.boardConfig.appSettings
        if (preloadedSettings != null) {
            applyTelemetrySettings(preloadedSettings)
        } else {
            val appCtx = service.applicationContext
            BoardSessionHost.appDataScope.launch { loadTelemetrySettings(appCtx) }
        }
        // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `connect`
        val virtualBoardId = start.boardConfig.virtualBoardId()
        boardConfig = start.boardConfig
        configuredPollIntervalMs = start.boardConfig.pollIntervalMs
        BoardSessionHost.reloadAlertRules(service.applicationContext)
        alertFeedback.wake()
        simulatedBoard = start.boardConfig.replay?.let { spec ->
            SimulatedBoard(
                handler = mainHandler,
                recording = spec.recording,
                warmupMs = spec.warmupMs,
                loop = spec.loop,
                listener = gattListener,
                dispatchListener = ::dispatchGattEvent,
                onLocation = { fix -> onLocationUpdated(replayedLocation(fix, System.currentTimeMillis())) },
                onEnded = ::onReplayEnded,
            )
        }
        virtualBoard = virtualBoardId?.let { deviceId ->
            VirtualBoards.create(
                context = service,
                deviceId = deviceId,
                handler = mainHandler,
                listener = gattListener,
                dispatchListener = ::dispatchGattEvent,
            )
        }
        if (virtualBoard != null && virtualWorld?.isReachable != true) {
            virtualWorldGpsActive = null
        }
        syncGpsSource()
        syncVirtualHeading()
        syncVirtualWorld()
        if (virtualBoard != null && virtualWorld?.isReachable != true) {
            virtualWorld?.reconnect()
        }
        dropoutGrace.clear()
        selectedBoardName = start.boardConfig.deviceName
        val session = engine.beginSession(
            BoardSessionSpec(
                transport = start.boardConfig.transport,
                hasBms = start.boardConfig.hasBms == true,
                linkIdentity = start.boardConfig.linkIdentity(),
                connectTimeoutMs = GATT_CONNECT_TIMEOUT_MS,
            ),
            transport,
        )
        boardError = null
        telemetry = null
        latestBatterySoc = null
        latestDutyExcluded = false
        if (start.boardConfig.batteryConfigLoaded) {
            batteryConfigCache = start.boardConfig.batteryConfig
        } else {
            batteryConfigCache = null
            loadBatteryConfigAsync(start.boardConfig, session)
        }
        socWindow.reset()
        bmsSeriesRing.clear()
        warningSession.beginSession()
        warningFailuresReported.clear()
        boardConfigReadScheduled = false
        motorConfigRequested = false
        motorConfigValues = null
        alertCoordinator.updateBoardConfigValues(emptyMap())
        restoreBoardConfigValues(start.boardConfig)
        restoreMotorConfigValues(start.boardConfig)
        telemetryPipeline.beginSession(session, start.boardConfig)
        simulatedBoard?.let { prefillReplayWarmup(it, start.boardConfig.replay?.warmupMs ?: 0L, session) }
        wireFaultCaptures()
        telemetryPipeline.updateCanId(currentCanId)
        connectionCoordinator.reset()
        reconnectScheduler.cancelAndReset()
        recordingCoordinator.beginBoardSession(start.boardConfig)
        faultSession.resetObservation()
        gpsDiagnostics.begin(System.currentTimeMillis())
        start.boardConfig.appBoardId?.let {
            val registry = BoardWarningRegistry.get(service.applicationContext)
            registry.beginSession(it)
            registry.onManualClear = ::onWarningManuallyCleared
        }
        refreshGpsDemand()
        publishPhase()
        emitState()
        engine.markOutdatedIfIncomplete()
        reassertForeground()

        startBleSession(start)
    }

    private fun loadBatteryConfigAsync(config: SessionConfig, session: BoardSession) {
        val appBoardId = config.appBoardId ?: return
        val appCtx = service.applicationContext
        BoardSessionHost.appDataScope.launch {
            val loaded = try {
                @Suppress("UNCHECKED_CAST")
                AppDataRepository.get(appCtx).getBoard(appBoardId)?.get("batteryConfig") as? Map<String, Any?>
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(VESC_SESSION_TAG, "Failed to load battery config: ${e.message}")
                RecordingStorageFailure.reportRead("board_battery_config_read", e)
                return@launch
            }
            scheduler.post {
                if (!isCurrentBoardSession(session) || boardConfig?.appBoardId != appBoardId) return@post
                batteryConfigCache = loaded
            }
        }
    }

    private fun foregroundServiceType(): Int {
        return foregroundServiceType(
            boardActive = boardConfig != null,
            gpsActive = gpsMonitor.active,
            accessoryActive = AccessorySessionManager.hasSessions(),
        )
    }

    fun reassertForeground() {
        val type = foregroundServiceType()
        if (type == 0) {
            service.stopForeground(Service.STOP_FOREGROUND_REMOVE)
            stopIfIdle()
            return
        }
        startForeground(type)
    }

    private fun startForeground(type: Int) {
        val notification = presenter.build(reportedBoardPhase())
        try {
            notificationController.createChannel()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                service.startForeground(NOTIFICATION_ID, notification, type)
            } else {
                service.startForeground(NOTIFICATION_ID, notification)
            }
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "startForeground refused (type=$type): ${e.message}")
            stopIfIdle()
        }
    }

    private fun startBleSession(start: PendingStart) {
        val deviceId = start.boardConfig.deviceId
        if (deviceId.isNullOrBlank()) {
            failStart(start, "INVALID_DEVICE", "Board session requires deviceId")
            return
        }
        if (start.boardConfig.transport == null) {
            captureDiagnostic(
                "ble_connect_failed",
                diagnosticProperties(start.boardConfig, "connect") + mapOf(
                    "message" to "Board Link has no detected transport",
                    "error_code" to "NEEDS_LINK",
                ),
            )
            failStartTerminal(start, "NEEDS_LINK", "Board Link has no detected transport. Re-link this board")
            return
        }
        if (start.boardConfig.virtualBoardId() != null && virtualBoard == null) {
            failStartTerminal(start, VirtualBoardError.UNAVAILABLE, VirtualBoardError.UNAVAILABLE_MESSAGE)
            return
        }
        val attempt = connectionCoordinator.markConnectStarting(start)
        reconnectScheduler.stopScan()
        engine.connect(deviceId)
        Log.d(
            VESC_SESSION_TAG,
            "connect start device=$deviceId attempt=$attempt autoReconnect=${start.boardConfig.autoReconnect}",
        )
    }

    internal val transportListener: SessionTransportListener get() = gattListener

    private val gattListener = object : SessionTransportListener {
        override fun onTransportConnected() {
            Log.d(VESC_SESSION_TAG, "connect phase: gatt connected")
            engine.onTransportConnected()
        }

        override fun onTransportSubscribing() {
            Log.d(VESC_SESSION_TAG, "connect phase: subscribing")
            engine.onTransportSubscribing()
        }

        override fun onTransportDisconnected(intentional: Boolean, status: Int?, message: String?) {
            val wasConnecting = connectionCoordinator.pendingConnect
            Log.w(
                VESC_SESSION_TAG,
                "transport disconnected status=$status message=$message intentional=$intentional wasConnecting=${wasConnecting != null} boardStatus=$boardStatus",
            )
            engine.onLinkDropped()
            stopPolling()
            if (!intentional) {
                alertCoordinator.stopAllGeiger()
                configController.onSessionTerminated("Board disconnected during Refloat config op")
            }
            if (intentional) {
                return
            } else if (completePendingPowerOffIfExpected()) {
                return
            } else if (wasConnecting != null) {
                if (
                    connectionCoordinator.retryStatus133Once(
                        status = status,
                        wasConnecting = wasConnecting,
                        session = boardSession,
                        retryDelayMs = 250L,
                        restart = ::startBleSession,
                    )
                ) {
                    Log.w(VESC_SESSION_TAG, "status=133 during connect, retrying once")
                } else if (wasConnecting.boardConfig.autoReconnect) {
                    captureDiagnostic(
                        "ble_connect_failed",
                        diagnosticProperties(wasConnecting.boardConfig, "connect") + mapOf(
                            "message" to "Device disconnected during connect",
                            "error_code" to status,
                            "gatt_status" to status,
                        ),
                    )
                    connectionCoordinator.clearPending()
                    scheduleAutoReconnect(wasConnecting.boardConfig, status, "connect failed")
                    wasConnecting.onError("RECONNECTING", "Board unavailable, retrying")
                } else {
                    failStart(wasConnecting, "DISCONNECTED", "Device disconnected during connect (status=$status)")
                }
            } else if (boardConfig?.autoReconnect == true) {
                captureDiagnostic(
                    "ble_disconnected_unexpectedly",
                    diagnosticProperties(boardConfig, "connect") + mapOf(
                        "message" to "Board disconnected unexpectedly",
                        "error_code" to status,
                        "gatt_status" to status,
                    ),
                )
                scheduleAutoReconnect(boardConfig!!, status, "board disconnected")
            } else {
                captureDiagnostic(
                    "ble_disconnected_unexpectedly",
                    diagnosticProperties(boardConfig, "connect") + mapOf(
                        "message" to "Board disconnected unexpectedly",
                        "error_code" to status,
                        "gatt_status" to status,
                    ),
                )
                failSessionTerminal("DISCONNECTED", "Board disconnected")
            }
        }

        override fun onTransportReady() {
            Log.d(VESC_SESSION_TAG, "connect phase: gatt ready")
            resolveBleConnect()
        }

        override fun onTransportFailure(code: String, message: String) {
            Log.w(VESC_SESSION_TAG, "gatt failure code=$code message=$message boardStatus=$boardStatus")
            if (code == VirtualBoardError.GONE || (connectionCoordinator.pendingConnect == null && boardConfig?.autoReconnect == false)) {
                failSessionTerminal(code, message)
            } else {
                failPendingConnect(code, message)
            }
        }

        override fun onTransportBytes(chunk: ByteArray) = engine.onTransportBytes(chunk)
    }

    @AnyThread
    private fun dispatchGattEvent(event: () -> Unit) {
        scheduler.post {
            val session = boardSession ?: return@post
            if (isCurrentBoardSession(session)) event()
        }
    }

    private fun resolveBleConnect() {
        val start = connectionCoordinator.pendingConnect ?: return
        if (!engine.onTransportReady()) return
        connectionCoordinator.resolvePending()
        Log.d(VESC_SESSION_TAG, "connect resolved attempt=${connectionCoordinator.connectAttempt} transport=${currentBoardTransport()}")
        boardError = null
        start.onSuccess()
        startPolling()
    }

    private fun handleFaultFrame(frame: RefloatTelemetry, session: BoardSession) {
        alertCoordinator.stopAllGeiger()
        AccessorySessionManager.setRiding(false)
        AccessorySessionManager.clearLightTelemetry()
        onRefloatFaultFrame(frame.faultCode)
    }

    private fun handleTelemetryFrame(frame: RefloatTelemetry, session: BoardSession) {
        val now = frame.lastPacketAt
        onRefloatNormalFrame()
        val processed = telemetryPipeline.process(frame, session) ?: return
        telemetry = frame
        configController.onRideState(BoardRideState(frame.state, frame.switchState, frame.lastPacketAt))
        val batteryPct = BatterySocEstimator.estimateBatteryPercent(
            frame.batteryVoltage,
            batteryConfigCache,
            frame.batteryCurrent,
        )
        val batteryEstimate = batteryPct?.let { socWindow.median(it, now) }
        val firedAlerts = evaluateAlerts(frame, batteryEstimate)
        val eventMap = processed.eventMap
        latestBatterySoc = batteryEstimate
        persistLastBattery(batteryEstimate, frame.batteryVoltage, now)
        persistLastOdometer(frame.totalOdometer, now)
        latestDutyExcluded = (eventMap["metricExclusions"] as? Map<*, *>)?.get(METRIC_MAX_DUTY) == true
        if (firedAlerts.isNotEmpty()) eventMap["firedAlerts"] = firedAlerts
        eventMap["generation"] = currentSessionId
        eventMap["batteryPercent"] = batteryEstimate
        refreshNotification(telemetry = frame, batteryPercent = batteryEstimate)
        emitEvent("onLiveTick", buildLiveTick(frame, processed, batteryEstimate, currentSessionId, firedAlerts))
        liveSeriesEmitter.primeLiveSeriesIfNeeded()
        updateIdlePause(processed.capture)
        val engaged = isRefloatEngaged(processed.capture.state)
        boardLinkCues.sample(engaged)
        AccessorySessionManager.setRiding(engaged)
        AccessorySessionManager.setLightTelemetry(frame.speed, engaged)
        if (!idlePauseDetector.isPaused) {
            recordingCoordinator.recordTelemetry(processed.capture)
        }
    }

    // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `handleBms`
    private fun handleBms(bms: BmsTelemetry) {
        emitEvent("onBms", bms.toMap())
        val seriesCount = (batteryConfigCache?.get("seriesCount") as? Number)?.toInt()
        warningSession.onBms(boardConfig?.appBoardId, bms, seriesCount)
        val frame = bmsSeriesRing.append(
            capturedAtMs = bms.capturedAt,
            cellVoltages = bms.cellVoltages,
            balancing = bms.balancing,
            windowMs = telemetryPipeline.recentWindowMs(),
        )
        if (frame != null && bmsSeriesFocused) emitBmsSeries("append", listOf(frame))
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onRefloatFaultFrame`
     */
    private fun onRefloatFaultFrame(code: Int) {
        val boardId = boardConfig?.appBoardId ?: return
        if (!faultSession.shouldDispatchFault(code)) return
        val coordinator = VescFaultCoordinator.get(service.applicationContext)
        launchFaultWrite { coordinator.onActiveFault(boardId, code) }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onRefloatNormalFrame`
     */
    private fun onRefloatNormalFrame() {
        if (!faultSession.shouldDispatchNormal()) return
        val boardId = boardConfig?.appBoardId ?: return
        val coordinator = VescFaultCoordinator.get(service.applicationContext)
        launchFaultWrite { coordinator.onFaultCleared(boardId) }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `wireFaultCaptures`
     */
    private fun wireFaultCaptures() {
        val captures = VescFaultCaptureCoordinator.get(service.applicationContext)
        captures.recentWindow = { telemetryPipeline.recentSnapshot() }
        captures.setCollectionEnabled(
            VescFaultCoordinator.get(service.applicationContext).collectionEnabled,
        )
        VescFaultCoordinator.get(service.applicationContext).apply {
            onOccurrenceOpened = { occurrence ->
                captures.capturePast(occurrence.id, occurrence.boardId, occurrence.occurredAtMs)
            }
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `readVescFaultLog`
     */
    fun readVescFaultLog(
        boardId: String,
        onSuccess: (String) -> Unit,
        onError: (String, String) -> Unit,
    ) {
        faultSession.readFaultLog(
            boardId = boardId,
            phase = boardStatus,
            activeBoardId = boardConfig?.appBoardId,
            linkIntegrity = engine.linkIntegrity,
            lastTelemetryAtMs = engine.lastTelemetryAtMs,
            speedKmh = telemetry?.speed,
            session = boardSession,
            transport = currentBoardTransport(),
            isCurrentSession = ::isCurrentBoardSession,
            sendPayload = { payload, session -> sendPayloadWithRetry(payload, session) },
            onSuccess = onSuccess,
            onError = onError,
        )
    }

    private fun launchWarningWrite(block: suspend () -> Unit) {
        BoardSessionHost.appDataScope.launch(
            warningWriteExceptionHandler + BoardSessionHost.warningWriteDispatcher,
        ) { block() }
    }

    private fun launchFaultWrite(block: suspend () -> Unit) {
        BoardSessionHost.appDataScope.launch(
            faultWriteExceptionHandler + BoardSessionHost.warningWriteDispatcher,
        ) { block() }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onWarningManuallyCleared`
     */
    @AnyThread
    private fun onWarningManuallyCleared(boardId: String, kind: String?) {
        scheduler.post {
            warningSession.onManualClear(boardConfig?.appBoardId, boardId, kind)
        }
    }

    private fun reportWarningFailure(site: String, throwable: Throwable) {
        if (!warningFailuresReported.add(site)) return
        Log.e(VESC_SESSION_TAG, "Board Warning $site failed", throwable)
        captureDiagnostic(
            "board_warning_failure",
            diagnosticProperties(boardConfig, "board_warning") + mapOf(
                "site" to site,
                "message" to (throwable.message ?: throwable.javaClass.simpleName),
                "error_type" to throwable.javaClass.name,
            ),
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onBoardConfigValues`
     */
    private fun onBoardConfigValues(
        values: BoardConfigValues,
        origin: BoardConfigOperationOrigin,
        onPersisted: (() -> Unit)? = null,
    ) {
        if (values.boardId != boardConfig?.appBoardId || engine.linkIntegrity != LinkIntegrity.Trusted) {
            onPersisted?.invoke()
            return
        }
        boardConfigValues = values
        syncBoardLightsFromConfig(values)
        alertCoordinator.updateBoardConfigValues(values.values)
        val linkAttemptId = boardConfig?.linkAttemptId
        val repo = AppDataRepository.get(service.applicationContext)
        BoardSessionHost.appDataScope.launch(BoardSessionHost.configPersistenceDispatcher) {
            try {
                when (origin) {
                    BoardConfigOperationOrigin.FreshRead -> {
                        repo.saveFreshBoardConfigValues(values)?.let { emitEvent("onBoardConfigChangeNotice", mapOf("notice" to it.toMap())) }
                        val boardId = values.boardId
                        if (boardId != null && linkAttemptId != null) {
                            BoardSessionHost.freshConfigPersisted?.invoke(boardId, BoardLinkConfigKind.Board, linkAttemptId)
                        }
                    }
                    is BoardConfigOperationOrigin.VescapeWrite -> {
                        repo.saveBoardConfigValues(values, origin.source, origin.tuneProfileId)
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                RecordingStorageFailure.report("board_config_save", "write_failed", e)
            } finally {
                if (onPersisted != null) {
                    scheduler.post { onPersisted() }
                }
            }
        }
        evaluateConfigSafety(values)
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `restoreBoardConfigValues`
     */
    private fun restoreBoardConfigValues(config: SessionConfig) {
        val boardId = config.appBoardId ?: return
        val refloatBaseVersion = config.refloatBaseVersion ?: return
        val repo = AppDataRepository.get(service.applicationContext)
        val session = boardSession
        BoardSessionHost.appDataScope.launch(BoardSessionHost.configPersistenceDispatcher) {
            val restored = try {
                repo.getBoardConfigValues(boardId, refloatBaseVersion)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                RecordingStorageFailure.reportRead("board_config_restore", e)
                return@launch
            } ?: return@launch
            scheduler.post {
                if (session == null || !isCurrentBoardSession(session)) return@post
                if (boardConfig?.appBoardId != boardId) return@post
                if (boardConfig?.refloatBaseVersion != refloatBaseVersion) return@post
                if (engine.linkIntegrity == LinkIntegrity.Mismatched) return@post
                if (boardConfigValues != null) return@post
                boardConfigValues = restored
                syncBoardLightsFromConfig(restored)
                alertCoordinator.updateBoardConfigValues(restored.values)
            }
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `beginSession`
     */
    private fun restoreMotorConfigValues(config: SessionConfig) {
        val boardId = config.appBoardId ?: return
        val repo = AppDataRepository.get(service.applicationContext)
        val session = boardSession
        BoardSessionHost.appDataScope.launch {
            val restored = try {
                repo.getLatestMotorConfigValues(boardId)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                RecordingStorageFailure.reportRead("motor_config_restore", e)
                return@launch
            } ?: return@launch
            scheduler.post {
                if (session == null || !isCurrentBoardSession(session)) return@post
                if (boardConfig?.appBoardId != boardId) return@post
                if (engine.linkIntegrity == LinkIntegrity.Mismatched) return@post
                if (motorConfigValues != null) return@post
                motorConfigValues = restored
            }
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `clearBoardConfigValues`
     */
    private fun clearBoardConfigValues() {
        boardConfigValues = null
        lightsCoordinator.resetGate()
        motorConfigValues = null
        alertCoordinator.updateBoardConfigValues(emptyMap())
        val boardId = boardConfig?.appBoardId ?: return
        val repo = AppDataRepository.get(service.applicationContext)
        BoardSessionHost.appDataScope.launch(BoardSessionHost.configPersistenceDispatcher) {
            repo.clearBoardConfigValues(boardId)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `evaluateConfigSafety`
     */
    private fun evaluateConfigSafety(values: BoardConfigValues) {
        val seriesCount = (batteryConfigCache?.get("seriesCount") as? Number)?.toInt()
        warningSession.evaluateConfigSafety(
            boardId = boardConfig?.appBoardId,
            readNumber = { values.number(it) },
            seriesCount = seriesCount,
            firmwareVersion = fwVersionString,
        )
    }

    private fun triggerBoardConfigRead(session: BoardSession) {
        if (!isCurrentBoardSession(session) || powerOffCoordinator.isPending) return
        configController.consumeRead(
            PendingConfigRead(
                onSuccess = { requestMotorConfig(session) },
                onError = { code, message ->
                    if (code in UNDECODABLE_BOARD_CONFIG_CODES) {
                        reportLinkConfigUnavailable(BoardLinkConfigKind.Board, code, message)
                    }
                    requestMotorConfig(session)
                },
            ),
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `reportLinkConfigUnavailable`
     */
    private fun reportLinkConfigUnavailable(kind: BoardLinkConfigKind, code: String, message: String) {
        val boardId = boardConfig?.appBoardId ?: return
        val linkAttemptId = boardConfig?.linkAttemptId ?: return
        BoardSessionHost.linkConfigUnavailable?.invoke(boardId, kind, linkAttemptId, code, message)
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `requestMotorConfig`
     */
    private fun requestMotorConfig(session: BoardSession) {
        if (!isCurrentBoardSession(session) || motorConfigRequested) return
        if (engine.linkIntegrity != LinkIntegrity.Trusted) return
        val transport = currentBoardTransport() ?: return
        motorConfigRequested = true
        sendPayloadWithRetry(transport.frame(byteArrayOf(COMM_GET_MCCONF.toByte())), session)
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `handleMcconfPayload`
     */
    private fun handleMcconfPayload(body: ByteArray) {
        val session = boardSession ?: return
        if (!isCurrentBoardSession(session) || !motorConfigRequested) return
        if (engine.linkIntegrity != LinkIntegrity.Trusted) return
        when (val result = McconfDecoder.decode(body)) {
            is McconfDecodeResult.Decoded -> {
                val values = MotorConfigValues(
                    boardId = boardConfig?.appBoardId,
                    signature = result.signature,
                    firmware = result.firmware,
                    capturedAtMs = System.currentTimeMillis(),
                    freshness = BoardConfigFreshness.FRESH,
                    values = result.values,
                )
                motorConfigValues = values
                val linkAttemptId = boardConfig?.linkAttemptId
                val repo = AppDataRepository.get(service.applicationContext)
                BoardSessionHost.appDataScope.launch {
                    try {
                        repo.saveFreshMotorConfigValues(values)?.let {
                            emitEvent("onBoardConfigChangeNotice", mapOf("notice" to it.toMap()))
                        }
                        val boardId = values.boardId
                        if (boardId != null && linkAttemptId != null) {
                            BoardSessionHost.freshConfigPersisted?.invoke(boardId, BoardLinkConfigKind.Motor, linkAttemptId)
                        }
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Throwable) {
                        RecordingStorageFailure.report("motor_config_save", "write_failed", e)
                    }
                }
                Log.i(
                    VESC_SESSION_TAG,
                    "MCCONF decoded: ${result.firmware} signature=${result.signature} fields=${result.values.size}",
                )
            }
            is McconfDecodeResult.UnknownSignature -> {
                motorConfigValues = null
                val message = "MCCONF signature ${result.signature} has no layout (${result.byteCount} bytes)"
                Log.w(VESC_SESSION_TAG, message)
                reportLinkConfigUnavailable(BoardLinkConfigKind.Motor, "MCCONF_UNKNOWN_SIGNATURE", message)
            }
            is McconfDecodeResult.Malformed -> {
                motorConfigValues = null
                Log.w(VESC_SESSION_TAG, "MCCONF malformed: ${result.reason}")
                reportLinkConfigUnavailable(BoardLinkConfigKind.Motor, "MCCONF_MALFORMED", result.reason)
            }
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setBmsSeriesFocused`
     */
    fun setBmsSeriesFocused(focused: Boolean) {
        bmsSeriesFocused = focused
        if (!focused) return
        emitBmsSeries(
            "snapshot",
            bmsSeriesRing.snapshot(telemetryPipeline.recentWindowMs(), System.currentTimeMillis()),
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setFocusedSeriesMetrics`
     */
    fun setFocusedSeriesMetrics(metrics: List<String>) {
        imuSeriesFocused = "roll" in metrics
        engine.setPollIntervalMs(effectivePollIntervalMs())
        liveSeriesEmitter.setFocusedMetrics(metrics.toSet())
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setLiveSeriesMetrics`
     */
    fun setLiveSeriesMetrics(metrics: List<String>) {
        liveSeriesEmitter.setLiveMetrics(metrics.toSet())
    }

    fun recentTelemetry(): List<Map<String, Any?>> = telemetryPipeline.recentSnapshot()

    private fun emitBmsSeries(mode: String, frames: List<BmsSeriesFrame>) {
        val cellCount = bmsSeriesRing.cellCount()
        emitEvent(
            "onBmsSeries",
            mapOf(
                "mode" to mode,
                "generation" to currentSessionId,
                "windowMs" to telemetryPipeline.recentWindowMs(),
                "cellCount" to cellCount,
                "count" to frames.size,
                "columns" to NativeArrayBuffer.wrap(encodeBmsSeriesColumns(frames, cellCount)),
            ),
        )
    }

    private var boardConfigReadScheduled = false
    private var motorConfigRequested = false

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `motorConfigValues`
     */
    private var motorConfigValues: MotorConfigValues? = null
        set(value) {
            field = value
            alertCoordinator.updateMotorConfigValues(value?.values.orEmpty())
            emitEvent("onMotorConfigValues", mapOf("values" to value?.toBridgeMap()))
        }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `motorConfigValuesMap`
     */
    internal fun motorConfigValuesMap(): Map<String, Any?>? = motorConfigValues?.toBridgeMap()

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `boardConfigValues`
     */
    private var boardConfigValues: BoardConfigValues? = null
        set(value) {
            field = value
            emitEvent("onBoardConfigValues", mapOf("values" to value?.toBridgeMap()))
        }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `boardConfigValuesMap`
     */
    internal fun boardConfigValuesMap(): Map<String, Any?>? = boardConfigValues?.toBridgeMap()

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `currentBoardConfigValues`
     */
    internal fun currentBoardConfigValues(): BoardConfigValues? = boardConfigValues

    private fun handleLinkIntegrityChanged(next: LinkIntegrity) {
        emitState()
        pushWatchBoard()
        if (next == LinkIntegrity.Trusted) scheduleBoardConfigRead()
        if (next == LinkIntegrity.Mismatched) clearBoardConfigValues()
    }

    private fun scheduleBoardConfigRead() {
        if (boardConfigReadScheduled) return
        boardConfigReadScheduled = true
        val session = boardSession ?: return
        val checkId = session.linkIntegrityCheckId
        scheduler.postDelayedForSession(session, CONFIG_SAFETY_READ_DELAY_MS, ::isCurrentBoardSession) {
            if (session.linkIntegrityCheckId == checkId) triggerBoardConfigRead(session)
        }
    }

    private fun dumpRefloatConfigDebug(xmlBytes: ByteArray, configBytes: ByteArray) {
        try {
            val dir = File(service.filesDir, "refloat-debug").apply { mkdirs() }
            File(dir, "custom-config-xml.bin").writeBytes(xmlBytes)
            File(dir, "custom-config-xml.txt").writeText(xmlBytes.toString(Charsets.UTF_8))
            val normalizedXmlBytes = RefloatConfigSchemaParser.normalizeXmlBytes(xmlBytes)
            File(dir, "custom-config-xml-normalized.bin").writeBytes(normalizedXmlBytes)
            File(dir, "custom-config-xml-normalized.txt").writeText(normalizedXmlBytes.toString(Charsets.UTF_8))
            File(dir, "custom-config.bin").writeBytes(configBytes)
            File(dir, "custom-config.hex").writeText(configBytes.joinToString(" ") { "%02x".format(it) })
            Log.w(
                VESC_SESSION_TAG,
                "Refloat debug dump dir=${dir.absolutePath} xmlBytes=${xmlBytes.size} normalizedXmlBytes=${normalizedXmlBytes.size} configBytes=${configBytes.size} xmlPrefix=${xmlBytes.take(128).joinToString(" ") { "%02x".format(it) }} normalizedXmlPrefix=${normalizedXmlBytes.take(128).joinToString(" ") { "%02x".format(it) }}",
            )
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Failed to dump Refloat config debug files", e)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `startPolling`
     */
    private fun startPolling() {
        if (boardConfig == null) return
        val sessionToken = boardSession ?: return
        idlePauseDetector.reset()
        if (!engine.startPolling(effectivePollIntervalMs())) return
        liveSeriesEmitter.start()
        startGroundClearanceTilt(sessionToken)
    }

    private fun currentBoardTransport(): BoardTransport? = boardConfig?.transport

    private val currentCanId: Int? get() = (currentBoardTransport() as? BoardTransport.Can)?.canId

    internal fun startPollingForTesting() = startPolling()

    internal fun stopPollingForTesting() = stopPolling()

    private fun stopPolling() {
        engine.stopPolling()
        alertCoordinator.stopAllGeiger()
        stopGroundClearanceTilt()
        AccessorySessionManager.setRiding(false)
        AccessorySessionManager.clearLightTelemetry()
        idlePauseDetector.reset()
        liveSeriesEmitter.stop()
    }

    private fun watchSnapshot(): WatchSnapshot {
        val current = telemetry
        val progress = NavigationController.get(service.applicationContext).currentProgress
        val origin = WatchRouteMirror.origin
        val rider = locationTracker.riderPosition
        val offset = if (progress != null && origin != null && rider != null) {
            offsetMeters(origin, GeoPoint(rider.latitude, rider.longitude))
        } else {
            null
        }
        return WatchSnapshot(
            speed = current?.speed,
            dutyCycle = current?.dutyCycle,
            dutyExcluded = current == null || latestDutyExcluded,
            batterySoc = if (current != null) latestBatterySoc else null,
            motorTemp = current?.tempMotor,
            ctrlTemp = current?.tempMosfet,
            navBearingDeg = if (offset != null) progress?.bearingDeg else null,
            navDistanceM = if (offset != null) progress?.remainingMeters else null,
            riderEastM = offset?.first,
            riderNorthM = offset?.second,
            courseDeg = rider?.courseDeg,
            routeSpanM = WatchRouteMirror.viewportSpanM,
            remoteTilt = if (current != null) remoteTiltController.currentValue else null,
            tiltControl = watchTiltControl(),
            mapPosition = rider?.let { expo.modules.vescapecore.watch.WatchMapPosition(it.latitude, it.longitude) },
            riderSpeedMps = rider?.speedMps,
            trail = expo.modules.vescapecore.watch.watchTrail(
                rider?.let { GeoPoint(it.latitude, it.longitude) },
                locationTracker.recentLocations(),
            ),
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `rideTogetherFrame`
     */
    private fun rideTogetherFrame(): RideTogetherFrame? =
        rideTogether.watchFrame(
            rider = locationTracker.riderPosition,
            viewportSpanM = WatchRouteMirror.viewportSpanM,
            nowMs = System.currentTimeMillis(),
        )

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `watchTiltControl`
     */
    private fun watchTiltControl(): WatchTiltControl = when (remoteInput.manualBlocker) {
        RemoteInputOwner.SENSOR -> WatchTiltControl.SENSOR
        RemoteInputOwner.MOVE -> WatchTiltControl.MOVE
        else -> when {
            !engine.firmwareCommandsTrusted -> WatchTiltControl.BLOCKED
            remoteInput.owner == RemoteInputOwner.MANUAL -> WatchTiltControl.MANUAL
            else -> WatchTiltControl.FREE
        }
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `isTelemetryStale` */
    private fun isTelemetryStale(now: Long = System.currentTimeMillis()): Boolean =
        engine.isTelemetryStale(now)

    private fun buildLiveTick(
        parsed: RefloatTelemetry,
        processed: ProcessedTelemetry,
        batteryPercent: Double?,
        generation: Long,
        firedAlerts: List<Map<String, Any?>>,
    ): Map<String, Any?> {
        val tick = parsed.toMap().toMutableMap()
        tick.remove("location")
        tick["batteryPercent"] = batteryPercent
        tick["speedPeak"] = processed.speedPeak
        tick["dutyPeak"] = processed.dutyPeak
        tick["generation"] = generation
        tick["remoteTilt"] = remoteTiltState()
        if (firedAlerts.isNotEmpty()) tick["firedAlerts"] = firedAlerts
        return tick
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onBoardReadyTimeout` */
    private fun handleBoardReadyTimeout() {
        val session = boardConfig ?: return
        if (!session.autoReconnect) {
            failSessionTerminal("BOARD_READY_TIMEOUT", "Board telemetry unavailable")
            return
        }
        scheduleAutoReconnect(session, null, "board telemetry unavailable")
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onTelemetryStale` */
    private fun handleTelemetryStale() {
        alertCoordinator.stopAllGeiger()
        if (completePendingPowerOffIfExpected()) return
        val session = boardConfig ?: return
        if (!session.autoReconnect) {
            failSessionTerminal("TELEMETRY_STALE", "Telemetry stale")
            return
        }
        scheduleAutoReconnect(session, null, "telemetry stale")
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `completePendingPowerOffIfExpected` */
    private fun completePendingPowerOffIfExpected(): Boolean {
        if (!powerOffCoordinator.consumeExpectedDisconnect()) return false
        captureDiagnostic(
            "board_powered_off",
            diagnosticProperties(boardConfig, "power_off"),
        )
        ManualDisconnectAutoStartGate.suppress(service.applicationContext, boardConfig?.appBoardId)
        stopCurrentBoardSession(emitDisconnected = true)
        return true
    }

    private fun handleBoardReady() {
        reconnectScheduler.resetAttempts()
        boardError = null
        boardConfig?.let { recordingCoordinator.markBoardReady(it) }
        alertFeedback.wake()
        boardLinkCues.ready()
        watchMirror.boardConnected(currentSessionId)
        dropoutGrace.setLinkLost(false)
        sessionWeather.onBoardReady()
    }

    private fun sendPayload(payload: ByteArray, tag: String? = null): Boolean = engine.sendPayload(payload, tag)

    fun legalModeEnableError(boardId: String): Pair<String, String>? {
        return legalModeEnableError(
            boardStatus,
            boardConfig?.appBoardId,
            engine.linkIntegrity,
            boardId,
        )
    }

    fun setRemoteTilt(value: Int): Boolean =
        engine.firmwareCommandsTrusted && remoteInput.manualHold(value)

    fun lockRemoteTilt(value: Int): Boolean =
        engine.firmwareCommandsTrusted && remoteInput.manualLock(value)

    fun releaseRemoteTilt(value: Int, durationMs: Long): Boolean =
        engine.firmwareCommandsTrusted && remoteInput.manualRelease(value, durationMs)

    // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `releaseRemoteTiltOverDistance`
    fun releaseRemoteTiltOverDistance(value: Int, distanceM: Double): Boolean =
        engine.firmwareCommandsTrusted && remoteInput.manualReleaseOverDistance(value, distanceM)

    // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `stopRemoteTilt`
    fun stopRemoteTilt(): Boolean =
        remoteInput.cancelTilt()

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `startGroundClearanceTilt`
     */
    private fun startGroundClearanceTilt(session: BoardSession) {
        groundClearanceBinding.start(
            schedule = { tick ->
                scheduler.postDelayedForSession(
                    session,
                    BoardGroundClearanceBinding.TICK_MS,
                    ::isCurrentBoardSession,
                ) { tick() }
            },
            boardInput = {
                BoardGroundClearanceBinding.BoardInput(
                    commandsTrusted = engine.firmwareCommandsTrusted,
                    telemetryFresh = telemetry != null && !isTelemetryStale(),
                )
            },
        )
    }

    private fun stopGroundClearanceTilt() {
        groundClearanceBinding.stop()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `groundClearanceTiltState`
     * @parity /modules/vescape-core/src/index.ts `GroundClearanceTiltState`
     */
    fun groundClearanceTiltState(): Map<String, Any?> = groundClearanceBinding.state()

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `lightsEventBody` */
    fun lightsEventBody(): Map<String, Any?> = mapOf(
        "enabled" to lightsCoordinator.state?.enabled,
        "headlightsEnabled" to lightsCoordinator.state?.headlightsEnabled,
    )

    private fun publishBoardLights() {
        emitEvent("onBoardLights", lightsEventBody())
        pushWatchBoard()
    }

    private fun pushWatchBoard() {
        watchMirror.pushBoard(
            WatchBoard(
                lightsEnabled = lightsCoordinator.state?.enabled,
                headlightsEnabled = lightsCoordinator.state?.headlightsEnabled,
                lightsControllable = engine.firmwareCommandsTrusted && currentBoardTransport() != null,
            ),
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setBoardLights`
     */
    fun setBoardLights(enabled: Boolean, headlightsEnabled: Boolean): Boolean =
        lightsCoordinator.setLights(
            enabled = enabled,
            headlightsEnabled = headlightsEnabled,
            commandsTrusted = engine.firmwareCommandsTrusted,
            transport = currentBoardTransport(),
            refloatBaseVersion = boardConfig?.refloatBaseVersion,
            configWriteInFlight = configController.isWriteInFlight,
            send = { payload -> sendPayloadWithRetry(payload) },
        )

    private fun onLegacyLightsEchoTimeout() {
        boardConfigValues = boardConfigValues?.demotedToProvisional()
        captureDiagnostic(
            "board_lights_echo_timeout",
            diagnosticProperties(boardConfig, "config_rw"),
        )
    }

    private fun onBoardLightsEcho(lights: BoardLightsState) {
        val shouldRebase = lightsCoordinator.onLightsEcho(
            lights = lights,
            refloatBaseVersion = boardConfig?.refloatBaseVersion,
            configWriteInFlight = configController.isWriteInFlight,
        )
        if (!shouldRebase) return
        val values = boardConfigValues ?: return
        val rebased = try {
            values.withLights(lights.enabled, lights.headlightsEnabled)
        } catch (e: RefloatConfigEncodeException) {
            captureDiagnostic(
                "board_lights_write_base_patch_failed",
                diagnosticProperties(boardConfig, "config_rw") + mapOf("code" to e.code.name, "message" to e.message),
            )
            values.demotedToProvisional().withLights(lights.enabled, lights.headlightsEnabled)
        } ?: return
        boardConfigValues = rebased
        val boardId = rebased.boardId ?: return
        val baseVersion = rebased.refloatBaseVersion ?: return
        val patch = rebased.values.filterKeys {
            it == BoardConfigFlagField.LEDS_ON.id || it == BoardConfigFlagField.HEADLIGHTS_ON.id
        }
        val repo = AppDataRepository.get(service.applicationContext)
        BoardSessionHost.appDataScope.launch(BoardSessionHost.configPersistenceDispatcher) {
            try {
                repo.patchBoardConfigValues(boardId, baseVersion, patch)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                RecordingStorageFailure.report("board_config_patch", "write_failed", e)
            }
        }
    }

    private fun syncBoardLightsFromConfig(values: BoardConfigValues) {
        lightsCoordinator.syncFromConfig(
            refloatBaseVersion = boardConfig?.refloatBaseVersion,
            ledsOn = values.flag(BoardConfigFlagField.LEDS_ON),
            headlightsOn = values.flag(BoardConfigFlagField.HEADLIGHTS_ON),
        )
    }

    fun startBoardMove(input: Int): Boolean = remoteInput.startMove(input)

    fun watchMove(direction: Int) = watchMoveRelay.accept(direction)

    internal fun watchLights(switch: WatchLightsSwitch, on: Boolean) = watchLightsRelay.accept(switch, on)

    private var watchTiltRefused = false

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `watchTiltLock`
     */
    fun watchTiltLock(value: Int) = scheduler.post {
        val refused = !lockRemoteTilt(value)
        if (refused != watchTiltRefused) {
            watchTiltRefused = refused
            recordWatchDiagnostic(if (refused) "watch_tilt_refused" else "watch_tilt_locked", mapOf("value" to value))
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `watchTiltCancel`
     */
    fun watchTiltCancel() = scheduler.post {
        watchTiltRefused = false
        recordWatchDiagnostic("watch_tilt_cancel", mapOf("accepted" to stopRemoteTilt()))
    }

    internal fun watchMirrorWakeLevel(level: WatchMirrorWakeLevel) {
        scheduler.post { watchMirror.acceptWakeLevel(level) }
    }

    fun stopBoardMove(): Boolean = remoteInput.stopMove()

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `powerOffSupported`
     */
    private fun isPowerOffSupported(): Boolean =
        boardStatus == BoardPhase.Connected &&
            supportsBoardPowerOff(fwVersionString ?: boardConfig?.vescFirmwareVersion)

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `powerOffBoard`
     */
    fun powerOffBoard(onComplete: (BoardPowerOffOutcome) -> Unit) {
        val rideState = telemetry?.let {
            BoardRideState(
                state = it.state,
                switchState = it.switchState,
                receivedAtMs = it.lastPacketAt,
            )
        }
        powerOffCoordinator.requestPowerOff(
            phase = boardStatus,
            firmwareVersion = fwVersionString ?: boardConfig?.vescFirmwareVersion,
            commandsTrusted = engine.firmwareCommandsTrusted,
            transport = currentBoardTransport(),
            configWriteInFlight = configController.isWriteInFlight,
            rideState = rideState,
            erpm = telemetry?.erpm,
            nowMs = System.currentTimeMillis(),
            send = { payload -> sendPayload(payload, "power_off") },
            onComplete = { outcome ->
                if (outcome == BoardPowerOffOutcome.DidNotPowerOff) {
                    captureDiagnostic(
                        "board_power_off_timeout",
                        diagnosticProperties(boardConfig, "power_off"),
                    )
                }
                onComplete(outcome)
            },
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `riderPosition`
     */
    fun riderPosition(): LocationSnapshot? = locationTracker.riderPosition

    fun remoteTiltState(): Map<String, Any?>? =
        remoteTiltWire(
            remoteTiltController.currentValue,
            remoteTiltController.phase,
            remoteTiltController.decayProgress,
            remoteTiltController.distanceProgress,
            remoteInput.owner,
        )

    // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `sendPayloadWithRetry`
    private fun sendPayloadWithRetry(payload: ByteArray, session: BoardSession? = boardSession): Boolean =
        engine.sendPayloadWithRetry(payload, session)

    private fun isCurrentBoardSession(session: BoardSession): Boolean = engine.isCurrent(session)

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `endSession`
     */
    private fun stopCurrentBoardSession(emitDisconnected: Boolean, notifyLinkEnded: Boolean = true) {
        val pending = connectionCoordinator.resolvePending()
        persistLastBattery(latestBatterySoc, telemetry?.batteryVoltage, System.currentTimeMillis(), force = true)
        persistLastOdometer(telemetry?.totalOdometer ?: engine.totalOdometerFallbackM, System.currentTimeMillis(), force = true)
        lastOdometerPersistedAt = 0L
        stopGroundClearanceTilt()
        remoteInput.reset()
        powerOffCoordinator.cancel()
        configController.onSessionTerminated("Board session stopped during Refloat config op")
        val stoppedConfig = boardConfig
        reconnectScheduler.cancelAndReset()
        stopPolling()
        transport.disconnect(intentional = true)
        simulatedBoard = null
        virtualBoard?.close()
        virtualBoard = null
        alertCoordinator.stopAllGeiger()
        boardLinkCues.reset()
        alertFeedback.goIdle()
        sessionWeather.onRideEnded()
        recordGpsSessionSummary(stoppedConfig)
        recordingCoordinator.finishBoardSession(
            status = if (emitDisconnected) "disconnected" else "stopped",
            markerType = if (emitDisconnected) "disconnected" else "app_stop",
            config = stoppedConfig,
        )
        fwVersionString = null
        telemetry = null
        boardConfigValues = null
        motorConfigValues = null
        motorConfigRequested = false
        lightsCoordinator.clearState()
        engine.endSession()
        warningSession.endSession(stoppedConfig?.appBoardId)
        bmsSeriesRing.clear()
        faultSession.cancelRead()
        telemetryPipeline.endSession()
        boardConfig = null
        boardError = null
        // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `releaseGpsFromSession`
        syncGpsSource()
        syncVirtualHeading()
        syncVirtualWorld()
        dropoutGrace.clear()
        publishPhase()
        refreshGpsDemand()
        if (notifyLinkEnded) {
            stoppedConfig?.linkAttemptId?.let {
                BoardSessionHost.linkSessionEnded?.invoke(it, SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
            }
        }
        pending?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
    }

    private fun persistLastBattery(percent: Double?, voltage: Double?, now: Long, force: Boolean = false) {
        if (percent == null) return
        val boardId = boardConfig?.appBoardId ?: return
        if (!force && now - lastBatteryPersistedAt < 30_000L) return
        lastBatteryPersistedAt = now
        val appCtx = service.applicationContext
        BoardSessionHost.appDataScope.launch {
            try {
                AppDataRepository.get(appCtx).updateLastBattery(boardId, percent, voltage, now)
                WatchLastBatteryPusher.push(appCtx)
            } catch (error: Exception) {
                RecordingStorageFailure.report("last_battery_save", "write_failed", error)
            }
        }
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `persistLastOdometer` */
    private fun persistLastOdometer(meters: Double?, now: Long, force: Boolean = false) {
        if (meters == null || !meters.isFinite() || meters < 0.0) return
        val boardId = boardConfig?.appBoardId ?: return
        if (!force && now - lastOdometerPersistedAt < 30_000L) return
        lastOdometerPersistedAt = now
        val appCtx = service.applicationContext
        BoardSessionHost.appDataScope.launch {
            try {
                AppDataRepository.get(appCtx).updateLastOdometer(boardId, meters, now)
            } catch (error: Exception) {
                RecordingStorageFailure.report("last_odometer_save", "write_failed", error)
            }
        }
    }

    private fun failPendingConnect(code: String, message: String) {
        connectionCoordinator.pendingConnect?.let { failStart(it, code, message) }
    }

    private fun failStart(start: PendingStart, code: String, message: String) {
        captureDiagnostic(
            "ble_connect_failed",
            diagnosticProperties(start.boardConfig, "connect") + mapOf(
                "message" to message,
                "error_code" to code,
            ),
        )
        if (start.boardConfig.autoReconnect) {
            connectionCoordinator.clearPending()
            scheduleAutoReconnect(start.boardConfig, null, message)
            start.onError(code, message)
            return
        }
        failStartTerminal(start, code, message)
    }

    private fun failSessionTerminal(code: String, message: String) {
        val pending = connectionCoordinator.resolvePending()
        val endedLinkAttemptId = boardConfig?.linkAttemptId
        captureDiagnostic(
            "ble_connect_failed",
            diagnosticProperties(boardConfig, "connect") + mapOf("message" to message, "error_code" to code),
        )
        boardLinkCues.failed()
        stopCurrentBoardSession(emitDisconnected = true, notifyLinkEnded = false)
        setError(message)
        endedLinkAttemptId?.let { BoardSessionHost.linkSessionEnded?.invoke(it, code, message) }
        pending?.onError(code, message)
    }

    private fun failStartTerminal(start: PendingStart, code: String, message: String) {
        connectionCoordinator.clearPending()
        stopPolling()
        transport.disconnect(intentional = true)
        boardLinkCues.failed()
        boardLinkCues.reset()
        setError(message)
        recordingCoordinator.failSession()
        start.onError(code, message)
    }

    private fun publishPhase() {
        val next = boardStatus
        if (next == publishedPhase) return
        publishedPhase = next
        rideTogether.onBoardPhaseChanged(next)
        ExternalBatterySessionManager.setBoardLink(
            deviceId = boardConfig?.deviceId,
            connectedBoardId = boardConfig?.appBoardId?.takeIf { isBoardLinked() },
        )
        pushWatchBoard()
        recordingCoordinator.recordState(next.wireValue)
        rescheduleAutoClose()
        refreshNotification()
        emitState()
    }

    private fun rescheduleAutoClose() {
        if (!autoCloseEnabled || isBoardLinked() || isStoppingService) {
            autoCloseHandle?.cancel()
            autoCloseHandle = null
            return
        }
        if (autoCloseHandle != null) return
        autoCloseHandle = scheduler.postDelayed(autoCloseDelayMinutes * 60_000L) {
            autoCloseHandle = null
            onAutoCloseFired()
        }
    }

    private fun isBoardLinked(): Boolean =
        boardStatus == BoardPhase.Connected || boardStatus == BoardPhase.Stale

    private fun onAutoCloseFired() {
        if (!autoCloseEnabled || isBoardLinked() || isStoppingService) return
        if (appVisible || rideTogether.publicRideNeedsGps) {
            rescheduleAutoClose()
            return
        }
        Log.i(VESC_SESSION_TAG, "Auto close: no board link for ${autoCloseDelayMinutes}min, exiting app")
        recordLocalDiagnostic("auto_close_app", boardConfig, "session", mapOf("delayMinutes" to autoCloseDelayMinutes))
        isStoppingService = true
        service.stopForeground(Service.STOP_FOREGROUND_REMOVE)
        notificationController.cancel()
        stopCurrentBoardSession(emitDisconnected = true)
        forceStopGps()
        closeAppTask()
        service.stopSelf()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `beginReconnect`
     */
    private fun scheduleAutoReconnect(session: SessionConfig, gattStatus: Int?, reason: String) {
        if (!session.autoReconnect || isStoppingService) return
        val reconnectSession = boardSession ?: return
        alertCoordinator.stopAllGeiger()
        resetIdlePause()
        if (boardStatus == BoardPhase.Connected || boardStatus == BoardPhase.Stale) {
            boardLinkCues.lost()
        }
        dropoutGrace.setLinkLost(true)
        reconnectScheduler.schedule(
            session = reconnectSession,
            targetDeviceId = session.deviceId,
            reason = reason,
            gattStatus = gattStatus,
        )
    }

    private fun setError(message: String) {
        boardError = message
        recordingCoordinator.recordError(boardConfig, message)
        emitEvent("onError", mapOf("message" to message))
        engine.fail()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `gpsPhase`
     */
    private fun gpsPhase(): GpsPhase = if (simulatedGpsOwned) GpsPhase.Active else gpsMonitor.phase

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `virtualHeadingDeg`
     */
    fun currentVirtualHeadingDeg(): Double? = virtualHeadingDeg

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `refreshVirtualWorld`
     */
    fun refreshVirtualWorld() {
        val current = virtualWorld
        if (current != null && virtualWorldWanted) {
            current.reconnect()
        } else {
            syncVirtualWorld()
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `syncVirtualWorld`
     * @platform-diff Android hosts the world client inside `CoreForegroundService`, so idle world
     * sensors require location permission or an active session; iOS keeps the client in the app singleton.
     */
    private fun syncVirtualWorld() {
        if (virtualWorldWanted) {
            if (virtualWorld == null) {
                virtualWorld = VirtualBoards.world(
                    context = service,
                    handler = mainHandler,
                    onState = ::onVirtualWorldState,
                    onLocation = ::onVirtualWorldLocation,
                    onHeading = ::updateVirtualHeading,
                )
            }
            return
        }
        virtualWorld?.stop(notify = false)
        virtualWorld = null
        onVirtualWorldState(VirtualWorldState(gpsActive = false, headingDeg = null))
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onVirtualWorldState`
     */
    private fun onVirtualWorldState(state: VirtualWorldState) {
        virtualWorldGpsActive = state.gpsActive
        rawVirtualHeadingDeg = state.headingDeg?.takeIf { it.isFinite() }
        syncVirtualHeading()
        val changed = syncGpsSource()
        if (changed) {
            refreshGpsDemand()
            if (!beginningSession && !simulatedGpsOwned && !gpsMonitor.active) stopIfIdle()
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onVirtualWorldLocation`
     */
    private fun onVirtualWorldLocation(fix: ReplayLocation) {
        if (appliedGpsSource != SimulatedGpsSource.World || virtualWorldGpsActive != true) return
        onLocationUpdated(replayedLocation(fix, System.currentTimeMillis()))
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `updateVirtualHeading`
     * @parity /modules/vescape-core/src/index.ts `VirtualHeadingEvent`
     */
    private fun updateVirtualHeading(headingDeg: Double?) {
        rawVirtualHeadingDeg = headingDeg?.takeIf { it.isFinite() }
        syncVirtualHeading()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `syncVirtualHeading`
     */
    private fun syncVirtualHeading() {
        val next = resolveVirtualHeading(
            rawHeadingDeg = rawVirtualHeadingDeg,
            replayActive = simulatedBoard != null,
            realBoardActive = boardConfig != null && simulatedBoard == null && virtualBoard == null,
        )
        if (virtualHeadingDeg == next) return
        virtualHeadingDeg = next
        emitEvent("onVirtualHeading", mapOf("headingDeg" to next))
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `syncGpsSource`
     */
    private fun syncGpsSource(): Boolean {
        val next = activeGpsSource
        if (next == appliedGpsSource) return false
        val previous = appliedGpsSource
        appliedGpsSource = next
        if (previous != SimulatedGpsSource.Os) locationTracker.endSimulatedSource()
        if (next != SimulatedGpsSource.Os) locationTracker.beginSimulatedSource()
        return true
    }

    private fun reportedBoardPhase(): BoardPhase {
        val phase = boardStatus
        if (phase != BoardPhase.Connected && phase != BoardPhase.Stale) return phase
        val live = boardConfig != null && boardSession?.let(::isCurrentBoardSession) == true && !isStoppingService
        return if (live) phase else BoardPhase.Idle
    }

    private fun refreshNotification(
        telemetry: RefloatTelemetry? = this.telemetry,
        batteryPercent: Double? = telemetry?.let {
            BatterySocEstimator.estimateBatteryPercent(it.batteryVoltage, batteryConfigCache, it.batteryCurrent)
        },
        errorMessage: String? = boardError,
        force: Boolean = false,
    ) {
        if (isStoppingService || notificationRepaintSuppressed) return
        val phase = reportedBoardPhase()
        if (!notificationGate.shouldPost(phase, System.currentTimeMillis(), force)) return
        presenter.show(
            phase = phase,
            telemetry = telemetry,
            batteryPercent = batteryPercent,
            errorMessage = errorMessage,
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onRideNoticesChanged`
     */
    private fun onRideNoticesChanged(notices: List<RideNotice>) {
        val top = notices.firstOrNull()
        val changed = top?.headline() != notificationNotice?.headline()
        notificationNotice = top
        if (changed && notificationController.isShowing()) refreshNotification(force = true)
    }

    private fun RideNotice.headline() = listOf(id, rev, content.title, content.severity)

    private inline fun withNotificationRepaintSuppressed(block: () -> Unit) {
        notificationRepaintSuppressed = true
        try {
            block()
        } finally {
            notificationRepaintSuppressed = false
        }
    }

    private fun emitState() {
        BoardSessionHost.liveStateChanged?.invoke()
    }

    private fun emitEvent(name: String, body: Map<String, Any?>) {
        BoardSessionHost.emitEvent?.invoke(name, body)
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `riding`
     */
    private val riding: Boolean
        get() {
            if (boardConfig == null || idlePauseDetector.isPaused) return false
            return dropoutGrace.isRidingThroughDropout()
        }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `refreshGpsDemand`
     */
    fun refreshGpsDemand() {
        val mode = GpsDemand.resolve(
            appVisible = appVisible,
            riding = riding,
            watchNavigating = watchMirror.navigating,
            replayOwnsPosition = simulatedGpsOwned,
            manualPublicRide = rideTogether.publicRideNeedsGps,
        )
        val wasActive = gpsMonitor.active
        gpsMonitor.apply(mode)
        if (wasActive && mode == GpsPowerMode.Off) {
            if (!simulatedGpsOwned) locationTracker.flushLastGpsLocation()
            val appContext = service.applicationContext
            BoardSessionHost.appDataScope.launch {
                TelemetryRepository.get(appContext).flushBlocking()
            }
        }
        emitState()
        if (wasActive != gpsMonitor.active) reassertForeground()
        if (!beginningSession && wasActive && !gpsMonitor.active) stopIfIdle()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setTelemetryRecordingEnabled`
     */
    fun setTelemetryRecordingEnabled(enabled: Boolean) {
        val session = boardConfig
        if (enabled) {
            if (
                session == null ||
                boardStatus == BoardPhase.Idle ||
                boardStatus == BoardPhase.Connecting ||
                boardStatus == BoardPhase.Discovering ||
                boardStatus == BoardPhase.Subscribing ||
                boardStatus == BoardPhase.Disconnecting ||
                boardStatus == BoardPhase.Error
            ) {
                RecordingCoordinator.requestTelemetryRecording(false)
                emitEvent("onError", mapOf("message" to "Recording requires a connected board"))
                emitState()
                return
            }
            recordingCoordinator.enableTelemetryRecording(session)
            emitState()
            return
        }

        resetIdlePause()
        recordingCoordinator.disableTelemetryRecording(session)
        emitState()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `replayedLocation`
     */
    private fun replayedLocation(fix: ReplayLocation, atMs: Long): Location =
        Location(LocationManager.GPS_PROVIDER).apply {
            latitude = fix.latitude
            longitude = fix.longitude
            time = atMs
            elapsedRealtimeNanos =
                SystemClock.elapsedRealtimeNanos() - (System.currentTimeMillis() - atMs) * 1_000_000
            fix.speedMps?.let { speed = it }
            fix.bearingDeg?.let { bearing = it }
            fix.accuracyM?.let { accuracy = it }
            fix.altitudeM?.let { altitude = it }
        }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `prefillReplayWarmup`
     */
    private fun prefillReplayWarmup(board: SimulatedBoard, warmupMs: Long, session: BoardSession) {
        val warmup = board.warmup
        if (warmup.isEmpty()) return
        val startedAt = System.currentTimeMillis()
        val oldest = startedAt - telemetryPipeline.recentWindowMs()
        for (event in warmup) {
            val stamp = startedAt - (warmupMs - event.t)
            if (stamp < oldest) continue
            when (event) {
                is ReplayEvent.Frame -> prefillFrame(event.payload, stamp, session)
                is ReplayEvent.Fix -> locationTracker.prefill(replayedLocation(event.fix, stamp))
                is ReplayEvent.ConfigWrite -> Unit
            }
        }
        telemetryPipeline.finishPrefill()
    }

    private fun prefillFrame(payload: ByteArray, stamp: Long, session: BoardSession) {
        when (payload[0].toInt() and 0xff) {
            COMM_BMS_GET_VALUES -> parseBmsValues(payload, stamp)?.let { bms ->
                bmsSeriesRing.append(
                    capturedAtMs = bms.capturedAt,
                    cellVoltages = bms.cellVoltages,
                    balancing = bms.balancing,
                    windowMs = telemetryPipeline.recentWindowMs(),
                )
            }
            COMM_CUSTOM_APP_DATA -> {
                val parsed = parseRefloatGetAllData(
                    payload = payload,
                    avgLatency = null,
                    packetAt = stamp,
                    location = null,
                    pullRateHz = null,
                ) ?: return
                if (parsed.hasFault) return
                val processed = telemetryPipeline.prefill(parsed, session) ?: return
                processed.eventMap["batteryPercent"] =
                    BatterySocEstimator.estimateBatteryPercent(parsed.batteryVoltage, batteryConfigCache, parsed.batteryCurrent)
                        ?.let { socWindow.median(it, stamp) }
            }
        }
    }

    private fun onReplayEnded() {
        stopCurrentBoardSession(emitDisconnected = false)
    }

    private fun onLocationUpdated(location: Location) {
        val accuracyM = if (location.hasAccuracy()) location.accuracy.toDouble() else null
        gpsDiagnostics.recordFix(
            precise = isPreciseGpsFix(location.provider, accuracyM),
            atMs = System.currentTimeMillis(),
        )
        val snapshot = locationTracker.onLocationUpdated(location, persist = !simulatedGpsOwned)
        recordRideTrackFix(snapshot)
        rideTogether.onLocationFix(location.latitude, location.longitude)
        sessionWeather.onPosition(location.latitude, location.longitude)
    }

    private fun recordRideTrackFix(snapshot: LocationSnapshot) {
        if (idlePauseDetector.isPaused) return
        recordingCoordinator.recordGpsFix(snapshot.toCapture())
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `recordGpsSessionSummary`
     */
    private fun recordGpsSessionSummary(config: SessionConfig?) {
        val summary = gpsDiagnostics.finish(System.currentTimeMillis()) ?: return
        val locationManager = service.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        val fineGranted = ContextCompat.checkSelfPermission(service, Manifest.permission.ACCESS_FINE_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        val backgroundGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q ||
            ContextCompat.checkSelfPermission(service, Manifest.permission.ACCESS_BACKGROUND_LOCATION) ==
            PackageManager.PERMISSION_GRANTED
        recordLocalDiagnostic(
            "gps_session_summary",
            config,
            "gps",
            mapOf(
                "message" to "GPS Board Session summary",
                "recording_enabled" to recordingCoordinator.telemetryRecordingEnabled,
                "updates_started" to gpsMonitor.updatesStarted,
                "fix_count" to summary.fixCount,
                "precise_fix_count" to summary.preciseFixCount,
                "first_fix_delay_ms" to summary.firstFixDelayMs,
                "first_precise_fix_delay_ms" to summary.firstPreciseFixDelayMs,
                "last_fix_age_ms" to summary.lastFixAgeMs,
                "duration_ms" to summary.durationMs,
                "foreground_permission" to fineGranted,
                "background_permission" to backgroundGranted,
                "gps_provider_enabled" to (locationManager?.isProviderEnabled(LocationManager.GPS_PROVIDER) ?: false),
                "network_provider_enabled" to (locationManager?.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ?: false),
                "last_error" to gpsError,
            ),
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `loadPrivacyZones`
     */
    @AnyThread
    suspend fun loadPrivacyZones(context: Context) = rideTogether.loadPrivacyZones(context)

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `loadRideTogetherTarget`
     */
    @AnyThread
    suspend fun loadRideTogetherTarget(context: Context) = rideTogether.loadTarget(context)

    /**
     * @parity /modules/vescape-core/ios/LiveStateMapper.swift `buildLiveState`
     */
    fun liveStateMap(settings: AppSettings, includeRecent: Boolean = false): Map<String, Any?> =
        liveStateMapWithoutStorage(settings, includeRecent)

    fun liveStateMapWithoutStorage(includeRecent: Boolean = false): Map<String, Any?> =
        liveStateMapWithoutStorage(lastAppliedSettings, includeRecent)

    private fun liveStateMapWithoutStorage(
        settings: AppSettings,
        includeRecent: Boolean,
    ): Map<String, Any?> {
        val recentTelemetryValue = if (includeRecent) telemetryPipeline.recentSnapshot() else emptyList()
        val recentLocationsValue = if (includeRecent) locationTracker.recentLocations() else emptyList()

        return buildLiveState(
            VescLiveStateSnapshot(
                boardPhase = reportedBoardPhase(),
                boardConfig = boardConfig,
                boardError = boardError,
                connectionSeq = currentSessionId,
                lastTelemetryAt = telemetry?.lastPacketAt,
                recentTelemetry = recentTelemetryValue,
                gpsPhase = gpsPhase(),
                gpsMode = gpsMonitor.mode,
                gpsTrailGeneration = locationTracker.trailGeneration,
                latestLocation = locationTracker.latestLocation,
                latestPreciseLocation = locationTracker.latestPreciseLocation,
                recentLocations = recentLocationsValue,
                gpsError = gpsError,
                recordingEnabled = recordingCoordinator.telemetryRecordingEnabled,
                recordingPaused = idlePauseDetector.isPaused,
                remoteTiltValue = remoteTiltController.currentValue,
                remoteTiltPhase = remoteTiltController.phase,
                remoteTiltDecay = remoteTiltController.decayProgress,
                remoteTiltDistance = remoteTiltController.distanceProgress,
                remoteTiltOwner = remoteInput.owner,
                linkIntegrity = engine.linkIntegrity,
                powerOffSupported = isPowerOffSupported(),
                settings = settings,
            ),
        )
    }

    @AnyThread
    suspend fun loadAlertRules(context: Context, generation: Long) {
        val boardId = withContext(Dispatchers.Main.immediate) { boardConfig?.appBoardId }
        if (boardId == null) {
            withContext(Dispatchers.Main.immediate) {
                if (BoardSessionHost.isLatestAlertRulesGeneration(generation)) {
                    alertCoordinator.replaceRules(emptyList())
                }
            }
            return
        }
        try {
            val repo = AppDataRepository.get(context)
            val board = repo.getBoard(boardId)
            val enabled = ((board?.get("legalMode") as? Map<*, *>)?.get("enabled") as? Boolean) == true
            val jurisdictionCode = repo.getTypedSettings().legalPolicy?.get("jurisdictionCode")
            val speeds = jurisdictionCode?.let(LegalPolicyCoordinator.get(context).current::speeds)
            val rules = withLegalModeOverlay(
                repo.getEnabledAlertRules(boardId),
                boardId,
                enabled,
                speeds?.warningSpeedKmh,
                speeds?.limitSpeedKmh,
            )
            withContext(Dispatchers.Main.immediate) {
                if (!BoardSessionHost.isLatestAlertRulesGeneration(generation)) return@withContext
                alertCoordinator.replaceRules(rules)
                Log.d(VESC_SESSION_TAG, "Loaded ${rules.size} alert rule(s)")
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Failed to load alert rules: ${e.message}")
            RecordingStorageFailure.reportRead("enabled_alert_rules_read", e)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `reloadBoardDataForActiveBoard`
     * @platform-diff Android also refreshes the selected-board idle notification title.
     */
    @AnyThread
    suspend fun reloadBoardDataForActiveBoard() {
        val (current, sessionId) = withContext(Dispatchers.Main.immediate) { boardConfig to currentSessionId }
        val repo = AppDataRepository.get(service.applicationContext)
        val selectedBoardId: String?
        val board: Map<String, Any?>?
        val activeBoardId = current?.appBoardId
        try {
            selectedBoardId = repo.getTypedSettings().selectedBoardId
            val boardId = activeBoardId ?: selectedBoardId ?: return
            board = repo.getBoard(boardId)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Failed to load board data: ${e.message}")
            RecordingStorageFailure.reportRead("active_board_read", e)
            return
        }
        val boardId = activeBoardId ?: selectedBoardId ?: return
        board ?: return
        withContext(Dispatchers.Main.immediate) {
            val name = (board["name"] as? String)?.takeIf { it.isNotEmpty() }
                ?: current?.deviceName
                ?: selectedBoardName
                ?: DEFAULT_BOARD_NAME
            if (selectedBoardId == boardId) selectedBoardName = name
            val live = boardConfig
            if (live != null && activeBoardId == boardId && live.appBoardId == boardId && currentSessionId == sessionId) {
                selectedBoardName = name
                boardConfig = live.copy(deviceName = name)
                @Suppress("UNCHECKED_CAST")
                batteryConfigCache = board["batteryConfig"] as? Map<String, Any?>
            }
            refreshNotification(force = true)
            emitState()
        }
    }

    internal fun replaceAlertRulesForTesting(rules: List<app.vescape.core.alerts.AlertRule>) {
        alertCoordinator.replaceRules(rules)
    }

    private fun evaluateAlerts(t: RefloatTelemetry, batteryPercent: Double?): List<Map<String, Any?>> =
        alertCoordinator.evaluate(t, batteryPercent, allowGeiger = engine.isPolling) { name, properties ->
            val batteryProperties = if (name == "battery_alert_fired") {
                properties + mapOf("battery_config_loaded" to (batteryConfigCache != null))
            } else {
                properties
            }
            recordLocalDiagnostic(name, boardConfig, "alert", batteryProperties)
        }

    fun applyLiveHistoryLimitMinutes(minutes: Int) {
        telemetryPipeline.setLiveHistoryLimitMinutes(minutes)
        locationTracker.pruneRecentLocations(System.currentTimeMillis())
    }

    @AnyThread
    suspend fun loadTelemetrySettings(context: Context) {
        val settings = AppDataRepository.get(context).getTypedSettings()
        BoardSessionHost.cachedSettings = settings
        withContext(Dispatchers.Main.immediate) { applyTelemetrySettings(settings) }
    }

    internal fun applyTelemetrySettings(settings: AppSettings) {
        lastAppliedSettings = settings
        BoardSessionHost.cachedSettings = settings
        applyTelemetryPipelineSettings(settings)
        recordingCoordinator.applySettings(settings)
        socWindow.windowMs = settings.socEstimateWindowSeconds * 1000L
        connectionSoundsEnabled = settings.connectionSoundsEnabled
        alertCoordinator.distanceUnit = settings.distanceUnit
        alertCoordinator.temperatureUnit = settings.temperatureUnit
        alertFeedback.setSoundSettings(settings)
        sessionWeather.updateSettings(
            WeatherAlertSettings.of(
                settings.weatherRainAlertLevel,
                settings.weatherWindAlertLevel,
            ),
        )
        val coordinator = VescFaultCoordinator.get(service.applicationContext)
        val collectionWasEnabled = coordinator.collectionEnabled
        coordinator.collectionEnabled = settings.vescFaultCollectionEnabled
        VescFaultCaptureCoordinator.get(service.applicationContext)
            .setCollectionEnabled(settings.vescFaultCollectionEnabled)
        if (!collectionWasEnabled && settings.vescFaultCollectionEnabled) {
            faultSession.resetObservation()
        }
        val warningAction = warningSession.setEnabled(
            nextEnabled = settings.boardWarningsEnabled,
            linkTrusted = engine.linkIntegrity == LinkIntegrity.Trusted,
            hasFreshBoardConfig = boardConfigValues?.freshness == BoardConfigFreshness.FRESH,
        )
        when (warningAction) {
            BoardWarningToggleAction.EVALUATE_FRESH_CONFIG -> {
                boardConfigValues?.let(::evaluateConfigSafety)
            }
            BoardWarningToggleAction.SCHEDULE_CONFIG_READ -> {
                boardConfigReadScheduled = false
                scheduleBoardConfigRead()
            }
            BoardWarningToggleAction.NONE -> Unit
        }
        configuredPollIntervalMs = pollIntervalMsForHz(settings.telemetryPollRateHz)
        engine.setPollIntervalMs(effectivePollIntervalMs())
        watchMirror.applySettings(
            settings.toWatchSettings(),
            pollIntervalMsForHz(settings.wearPushRateHz),
            settings.wearAutoLaunchOnConnect,
        )
        boardMoveStrengthPercent = settings.boardMoveStrengthPercent
        val autoCloseDelayChanged = autoCloseDelayMinutes != settings.autoCloseDelayMinutes
        autoCloseEnabled = settings.autoCloseEnabled
        autoCloseDelayMinutes = settings.autoCloseDelayMinutes
        if (autoCloseDelayChanged) {
            autoCloseHandle?.cancel()
            autoCloseHandle = null
        }
        rescheduleAutoClose()
    }

    private fun effectivePollIntervalMs(): Long = effectivePollIntervalMs(
        configuredPollIntervalMs = configuredPollIntervalMs,
        idlePaused = idlePauseDetector.isPaused,
        appVisible = appVisible,
        imuSeriesFocused = imuSeriesFocused,
    )

    private fun updateIdlePause(capture: TelemetryCapture) {
        if (!recordingCoordinator.telemetryRecordingEnabled) {
            if (idlePauseDetector.isPaused) {
                resetIdlePause()
                emitState()
            }
            return
        }
        val transition = idlePauseDetector.onSample(state = capture.state) ?: return
        if (transition == IdlePauseTransition.Paused) {
            recordingCoordinator.recordIdlePauseMarker(boardConfig)
        }
        engine.setPollIntervalMs(effectivePollIntervalMs())
        refreshGpsDemand()
        emitState()
    }

    private fun resetIdlePause() {
        val wasPaused = idlePauseDetector.isPaused
        idlePauseDetector.reset()
        engine.setPollIntervalMs(effectivePollIntervalMs())
        if (wasPaused) refreshGpsDemand()
    }

    private fun applyTelemetryPipelineSettings(settings: AppSettings) {
        applyLiveHistoryLimitMinutes(settings.liveHistoryLimit)
        telemetryPipeline.metricSanitizerConfig = settings.toMetricSanitizerConfig()
    }

    fun previewAlertSound(spec: String) {
        alertFeedback.preview(spec)
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `previewWeatherAlert` */
    internal fun previewWeatherAlert(line: WeatherAlertLine) {
        alertFeedback.speakVoice(line.voiceAnnouncement(), ignoreSpeedScale = true)
    }

    private fun closeAppTask() {
        notificationController.closeAppTask()
    }

    private fun handleConnectTimeout(stage: BoardPhase, elapsedMs: Long, timeoutMs: Long) {
        val start = connectionCoordinator.pendingConnect ?: return
        val phase = if (stage == BoardPhase.Connecting) "gatt_connect" else "gatt_ready"
        Log.w(
            VESC_SESSION_TAG,
            "connect phase timeout phase=$phase device=${start.boardConfig.deviceId} attempt=${connectionCoordinator.connectAttempt} elapsedMs=$elapsedMs status=$stage canId=$currentCanId",
        )
        failStart(start, "CONNECT_TIMEOUT", "Timed out connecting to board")
    }

    private fun captureDiagnostic(eventName: String, properties: Map<String, Any?>): Unit =
        diagnosticsRecorder.captureDiagnostic(eventName, properties)

    private fun recordLocalDiagnostic(
        eventName: String,
        session: SessionConfig?,
        operation: String,
        properties: Map<String, Any?> = emptyMap(),
    ): Unit = diagnosticsRecorder.recordLocalDiagnostic(eventName, session, operation, properties)

    private fun recordWatchDiagnostic(eventName: String, properties: Map<String, Any?>): Unit =
        recordLocalDiagnostic(eventName, boardConfig, "watch", properties)

    private fun diagnosticProperties(session: SessionConfig?, operation: String): Map<String, Any?> =
        diagnosticsRecorder.diagnosticProperties(session, operation)
}

internal fun companionBoardIdForAddress(
    boards: List<Map<String, Any?>>,
    address: String,
): String? = boards.firstNotNullOfOrNull { board ->
    val link = board["link"] as? Map<*, *> ?: return@firstNotNullOfOrNull null
    val bleId = link["bleId"] as? String ?: return@firstNotNullOfOrNull null
    (board["id"] as? String)?.takeIf { bleId.equals(address, ignoreCase = true) }
}

private fun SessionConfig.linkIdentity(): LinkIdentity =
    LinkIdentity(
        linkVersion = linkVersion,
        hasBms = hasBms,
        firmware = vescFirmwareVersion,
        refloatVersion = refloatVersion,
        refloatBaseVersion = refloatBaseVersion,
    )

/**
 * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `readPhoneBattery`
 */
internal fun readPhoneBattery(context: Context): Double? {
    val manager = context.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager ?: return null
    val level = manager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
    return if (level in 0..100) level / 100.0 else null
}
