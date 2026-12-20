package expo.modules.vescapecore.connection

import app.vescape.core.connection.BoardLinkConfigKind
import app.vescape.core.connection.BoardPhase
import app.vescape.core.connection.BoardSessionEngine
import app.vescape.core.connection.BoardSessionEngineListener
import app.vescape.core.connection.BoardSessionSpec
import app.vescape.core.runtime.legalModeEnableError
import app.vescape.core.connection.pollIntervalMsForHz
import app.vescape.core.protocol.BoardTransport
import expo.modules.vescapecore.accessory.AccessorySessionManager
import expo.modules.vescapecore.accessory.BoardGroundClearanceBinding
import expo.modules.vescapecore.externalbattery.ExternalBatterySessionManager
import expo.modules.vescapecore.service.foregroundServiceType
import expo.modules.vescapecore.service.ACTION_CONNECT_FROM_NOTIFICATION
import expo.modules.vescapecore.service.ACTION_DISCONNECT_FROM_NOTIFICATION
import expo.modules.vescapecore.service.ACTION_EXIT_FROM_NOTIFICATION
import expo.modules.vescapecore.alerts.BoardLinkCue
import expo.modules.vescapecore.alerts.AlertCoordinator
import expo.modules.vescapecore.alerts.AlertFeedback
import app.vescape.core.alerts.withLegalModeOverlay
import expo.modules.vescapecore.location.LegalPolicyCatalog
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.telemetry.BmsSeriesFrame
import expo.modules.vescapecore.telemetry.BmsSeriesRing
import app.vescape.core.protocol.BmsTelemetry
import app.vescape.core.protocol.BoardLightsGeneration
import app.vescape.core.protocol.BoardLightsState
import app.vescape.core.protocol.BoardMoveGeneration
import expo.modules.vescapecore.service.BoardProbeAutoStartGate
import app.vescape.core.protocol.COMM_BMS_GET_VALUES
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_GET_MCCONF
import app.vescape.core.protocol.buildFaultsTerminalCommand
import app.vescape.core.protocol.buildLightsControlCommand
import app.vescape.core.protocol.lightsCommandChangesBoardConfig
import expo.modules.vescapecore.config.RefloatConfigEncodeException
import expo.modules.vescapecore.config.RefloatConfigErrorCode
import expo.modules.vescapecore.service.CompanionRestartGate
import expo.modules.vescapecore.config.ConfigConnectionSnapshot
import expo.modules.vescapecore.config.ConfigRWController
import expo.modules.vescapecore.config.BoardRideState
import expo.modules.vescapecore.config.ConfigRWControllerPort
import expo.modules.vescapecore.config.LegacyLightsConfigGate
import expo.modules.vescapecore.config.PendingConfigWrite
import expo.modules.vescapecore.config.BoardConfigFlagField
import expo.modules.vescapecore.config.BoardConfigOperationOrigin
import expo.modules.vescapecore.service.CoreForegroundService
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.location.GpsDemand
import expo.modules.vescapecore.location.GpsMonitor
import expo.modules.vescapecore.location.GpsPhase
import expo.modules.vescapecore.location.GpsPowerMode
import expo.modules.vescapecore.location.RIDE_DROPOUT_GRACE_MS
import expo.modules.vescapecore.location.isPreciseGpsFix
import expo.modules.vescapecore.RideTogetherObserver
import expo.modules.vescapecore.RideTogetherOnlineGate
import expo.modules.vescapecore.PublicRideStore
import expo.modules.vescapecore.PublicRideVisibility
import expo.modules.vescapecore.auth.DeviceCredentialStore
import expo.modules.vescapecore.RiderSignalContext
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.appstatus.watchNetwork
import expo.modules.vescapecore.telemetry.LiveSeriesEmitter
import expo.modules.vescapecore.telemetry.ProcessedTelemetry
import app.vescape.core.location.LocationSnapshot
import expo.modules.vescapecore.protocol.toCapture
import expo.modules.vescapecore.location.LocationTracker
import expo.modules.vescapecore.service.ManualDisconnectAutoStartGate
import expo.modules.vescapecore.notification.NotificationController
import expo.modules.vescapecore.config.McconfDecodeResult
import expo.modules.vescapecore.config.MotorConfigValues
import expo.modules.vescapecore.config.McconfDecoder
import expo.modules.vescapecore.config.PendingConfigRead
import expo.modules.vescapecore.service.PendingStart
import expo.modules.vescapecore.reconnect.ReconnectBlePort
import expo.modules.vescapecore.reconnect.ReconnectBleScanner
import expo.modules.vescapecore.config.RefloatConfigSchemaParser
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.remote.BoardMoveController
import app.vescape.core.remote.RemoteInputArbiter
import app.vescape.core.remote.RemoteInputOwner
import app.vescape.core.remote.RemoteTiltController
import expo.modules.vescapecore.RiderPresence
import expo.modules.vescapecore.service.SessionConfig
import expo.modules.vescapecore.service.virtualBoardId
import expo.modules.vescapecore.TargetPoint
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import app.vescape.core.connection.SessionTransport
import expo.modules.vescapecore.protocol.VescGattClient
import app.vescape.core.connection.SessionTransportListener
import expo.modules.vescapecore.replay.ReplayEvent
import expo.modules.vescapecore.replay.ReplayLocation
import expo.modules.vescapecore.replay.SimulatedBoard
import expo.modules.vescapecore.virtualboard.VirtualBoardError
import expo.modules.vescapecore.virtualboard.VirtualBoardLink
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.VescLiveStateSnapshot
import expo.modules.vescapecore.navigation.NavigationController
import expo.modules.vescapecore.watch.GeoPoint
import expo.modules.vescapecore.watch.WatchBoard
import expo.modules.vescapecore.watch.WatchLastBatteryPusher
import expo.modules.vescapecore.watch.WatchRideNoticePusher
import expo.modules.vescapecore.notices.RideNotice
import expo.modules.vescapecore.notices.RideNotices
import expo.modules.vescapecore.watch.androidWatchMirror
import expo.modules.vescapecore.watch.WatchLightsRelay
import expo.modules.vescapecore.watch.WatchLightsSwitch
import expo.modules.vescapecore.watch.RideTogetherFrame
import expo.modules.vescapecore.watch.RideTogetherFrameBuilder
import expo.modules.vescapecore.watch.WatchMirrorWakeLevel
import expo.modules.vescapecore.watch.WatchMoveRelay
import expo.modules.vescapecore.watch.WatchRouteMirror
import expo.modules.vescapecore.watch.WatchSnapshot
import expo.modules.vescapecore.watch.WatchTiltControl
import expo.modules.vescapecore.weather.Weather
import expo.modules.vescapecore.weather.WeatherAlertLine
import expo.modules.vescapecore.weather.WeatherAlertMonitor
import expo.modules.vescapecore.weather.WeatherAlertSettings
import expo.modules.vescapecore.weather.WeatherCoordinator
import expo.modules.vescapecore.watch.offsetMeters
import expo.modules.vescapecore.watch.toWatchSettings
import expo.modules.vescapecore.buildLiveState
import expo.modules.vescapecore.telemetry.encodeBmsSeriesColumns
import expo.modules.vescapecore.telemetry.weatherObservationRecorder
import expo.modules.vescapecore.service.foregroundServiceTypeForConnectedDevicePromotion
import app.vescape.core.protocol.parseBmsValues
import app.vescape.core.protocol.parseRefloatGetAllData
import expo.modules.vescapecore.remoteTiltWire
import app.vescape.core.warnings.BatteryConfigMismatchDetector
import app.vescape.core.warnings.BoardWarningKind
import expo.modules.vescapecore.faults.VescFaultCaptureCoordinator
import expo.modules.vescapecore.faults.VescFaultCoordinator
import expo.modules.vescapecore.faults.VescFaultLogReader
import expo.modules.vescapecore.warnings.BoardWarningRegistry
import app.vescape.core.warnings.BoardWarningSeverity
import expo.modules.vescapecore.warnings.BoardWarningStore
import app.vescape.core.warnings.CellSpreadDetector
import expo.modules.vescapecore.config.BoardConfigFreshness
import expo.modules.vescapecore.config.BoardConfigValues
import app.vescape.core.warnings.ConfigSafetyDetector
import android.Manifest
import android.annotation.SuppressLint
import android.app.ActivityManager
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
import androidx.core.content.ContextCompat
import java.io.File
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.launch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import expo.modules.kotlin.jni.NativeArrayBuffer
import expo.modules.vescapecore.diagnostics.DiagnosticContext
import expo.modules.vescapecore.diagnostics.DiagnosticsRecorder
import expo.modules.vescapecore.notification.NotificationPresenter
import expo.modules.vescapecore.notification.NotificationUpdateGate
import expo.modules.vescapecore.recording.RecordingCoordinator
import expo.modules.vescapecore.reconnect.ReconnectListener
import app.vescape.core.connection.ReconnectPolicy
import expo.modules.vescapecore.reconnect.ReconnectScanMatch
import expo.modules.vescapecore.reconnect.ReconnectScheduler
import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.Cancellable
import expo.modules.vescapecore.runtime.HandlerScheduler
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.runtime.Scheduler
import app.vescape.core.runtime.postDelayedForSession
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.telemetry.BatterySocEstimator
import expo.modules.vescapecore.telemetry.IDLE_PAUSE_POLL_INTERVAL_MS
import expo.modules.vescapecore.telemetry.IdlePauseDetector
import expo.modules.vescapecore.telemetry.IdlePauseTransition
import expo.modules.vescapecore.telemetry.METRIC_MAX_DUTY
import expo.modules.vescapecore.telemetry.SocMedianWindow
import expo.modules.vescapecore.telemetry.TelemetryCapture
import expo.modules.vescapecore.telemetry.isRefloatEngaged
import expo.modules.vescapecore.telemetry.TelemetryPipeline
import expo.modules.vescapecore.telemetry.TelemetryRepository
import expo.modules.vescapecore.telemetry.toMetricSanitizerConfig
import androidx.annotation.AnyThread
import androidx.annotation.MainThread

private const val CHANNEL_ID = "vesc_monitoring_v5"
private const val NOTIFICATION_ID = 1001
private const val LIVE_SERIES_INTERVAL_MS = 1_000L
private const val LIVE_SERIES_BUCKETS = 64
private const val NOTIFICATION_TELEMETRY_INTERVAL_MS = 10_000L
private const val FAULT_CODE_UNKNOWN = -1

private const val FAULT_OBSERVATION_INTERVAL_MS = 1_000L
private const val MANUAL_FAULT_LOG_MAX_SPEED_KMH = 1.0
private const val MANUAL_FAULT_LOG_MAX_TELEMETRY_AGE_MS = 3_000L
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

internal data class RideTogetherTargetReload(val target: TargetPoint?, val loaded: Boolean)

internal suspend fun reloadRideTogetherTarget(
    current: TargetPoint?,
    read: suspend () -> TargetPoint?,
    report: (Throwable) -> Unit = {
        RecordingStorageFailure.reportRead("ride_together_target_read", it)
    },
): RideTogetherTargetReload = try {
    RideTogetherTargetReload(read(), loaded = true)
} catch (error: kotlinx.coroutines.CancellationException) {
    throw error
} catch (error: Throwable) {
    report(error)
    RideTogetherTargetReload(current, loaded = false)
}

@SuppressLint("MissingPermission")
internal class BoardSessionController(private val service: CoreForegroundService) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val scheduler: Scheduler = HandlerScheduler(mainHandler)
    private val engine: BoardSessionEngine = BoardSessionEngine(
        scheduler = scheduler,
        listener = object : BoardSessionEngineListener {
            override fun onRxChunk(chunk: ByteArray) = recordingCoordinator.recordChunk("rx", chunk)
            override fun onTelemetry(frame: RefloatTelemetry, session: BoardSession) =
                handleTelemetryFrame(frame.copy(location = locationTracker.latestLocation), session)
            override fun onFaultFrame(frame: RefloatTelemetry, session: BoardSession) = handleFaultFrame(frame, session)
            override fun onTelemetryParseFailed(payload: ByteArray) = Unit
            override fun onBms(bms: BmsTelemetry) = handleBms(bms)
            override fun onFirmwareVersion(version: String) {
                fwVersionString = version
            }
            override fun onOdometer(meters: Double) = persistLastOdometer(meters, System.currentTimeMillis())
            override fun onLinkIntegrityChanged(integrity: LinkIntegrity) = handleLinkIntegrityChanged(integrity)
            override fun onLightsEcho(lights: BoardLightsState) = onBoardLightsEcho(lights)
            override fun onConfigPayload(payload: ByteArray) {
                configController.onPayload(payload, System.currentTimeMillis())
            }
            override fun onMcconfPayload(body: ByteArray) = handleMcconfPayload(body)
            override fun onPrintPayload(body: ByteArray) = handlePrintPayload(body)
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
    private val alertAudioThread by lazy { android.os.HandlerThread("vescape-alert-audio", android.os.Process.THREAD_PRIORITY_URGENT_AUDIO).apply { start() } }
    private val alertFeedback by lazy {
        AlertFeedback(service, android.os.Handler(alertAudioThread.looper)) { name, props ->
            mainHandler.post { recordLocalDiagnostic(name, boardConfig, "alert_audio", props) }
        }
    }
    private val alertCoordinator by lazy { AlertCoordinator(feedback = { alertFeedback }) }
    private val legalPolicyCatalog by lazy { LegalPolicyCatalog(service.applicationContext) }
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
            service.applicationContext, CoreForegroundService.appDataScope, scheduler,
            ::watchSnapshot, { telemetry != null && isTelemetryStale() }, ::rideTogetherFrame, ::recordWatchDiagnostic,
            ::refreshGpsDemand,
        )
    }
    private val weatherCoordinator = WeatherCoordinator.get()
    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `weatherAlerts`
     */
    private val weatherAlerts = WeatherAlertMonitor(
        isLive = { boardStatus == BoardPhase.Connected },
        speak = { line -> alertFeedback.speakAdvisory(line.voiceAnnouncement()) },
    )
    private var weatherUnsubscribe: (() -> Unit)? = null
    private var rideNoticeUnsubscribe: (() -> Unit)? = null
    private var notificationNotice: RideNotice? = null
    private var weatherObservationUnsubscribe: (() -> Unit)? = null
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
            currentLights = { boardLights },
            setLights = ::setBoardLights,
            record = ::recordWatchDiagnostic,
        )
    }
    private val locationTracker by lazy {
        LocationTracker(
            service.applicationContext,
            CoreForegroundService.appDataScope,
            ::emitEvent,
            recordingCoordinator,
            telemetryPipeline,
        )
    }
    private val legacyLightsConfigGate by lazy {
        LegacyLightsConfigGate(scheduler, onEchoTimeout = ::onLegacyLightsEchoTimeout)
    }
    private val configController by lazy {
        ConfigRWController(
            scheduler,
            CoreForegroundService.appDataScope,
            { AppDataRepository.get(service.applicationContext).getTuneProfile(it) },
            object : ConfigRWControllerPort {
                override fun connection() =
                    ConfigConnectionSnapshot(
                        boardConfig,
                        boardStatus,
                        currentBoardTransport(),
                        fwVersionString,
                        engine.linkIntegrity,
                        if (legacyLightsConfigGate.isEchoPending) boardConfigValues?.demotedToProvisional() else boardConfigValues,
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
    private val credentialStore by lazy { DeviceCredentialStore(service.applicationContext) }
    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `rideTogetherObserver` */
    private val rideTogetherObserver by lazy {
        RideTogetherObserver(
            handler = mainHandler,
            emit = ::emitEvent,
            online = AppStatusCoordinator.get(service.applicationContext),
            onCue = alertFeedback::playAppCue,
            ownLocation = { locationTracker.latestLocation?.let { it.latitude to it.longitude } },
            signalContext = ::riderSignalContext,
            deviceCredential = { credentialStore.readOrNull("ride_together_credential_read", "ride_together") },
            onPublicRideDemandChanged = {
                syncPublicRideLink()
                mainHandler.post { if (!isStoppingService) refreshGpsDemand() }
            },
            persistPublicRide = { PublicRideStore(service.applicationContext).write(it) },
            lastKnownLocation = {
                val latitude = lastAppliedSettings.lastGpsLatitude
                val longitude = lastAppliedSettings.lastGpsLongitude
                if (latitude != null && longitude != null) latitude to longitude else null
            },
            watchNetwork = { onNewNetwork -> watchNetwork(service.applicationContext, onNewNetwork) },
        )
    }

    private var jsObserving = false
    private var credentialUnsubscribe: (() -> Unit)? = null

    private val rideTogetherPrivacy = PrivacyZoneReadState()

    @Volatile
    private var rideTogetherTarget: TargetPoint? = null
    private val gattClient by lazy {
        VescGattClient(
            context = service,
            handler = mainHandler,
            recorder = { recordingCoordinator.currentRecorder() },
            dispatchListener = ::dispatchGattEvent,
            listener = gattListener,
        )
    }
    @Volatile
    private var simulatedBoard: SimulatedBoard? = null

    @Volatile
    private var virtualBoard: VirtualBoardLink? = null
    private val transport: SessionTransport get() = simulatedBoard ?: virtualBoard ?: gattClient
    private val devBoardActive: Boolean get() = simulatedBoard != null || virtualBoard != null

    val replayPlayback: SimulatedBoard? get() = simulatedBoard

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `linkLostAtMs`
     */
    private var linkLostAtMs: Long? = null

    private var dropoutGraceHandle: Cancellable? = null
    private var boardLinkCues = BoardLinkCues()
    private var parkedOffHandle: Cancellable? = null

    private var beginningSession = false

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `appVisible`
     */
    var appVisible: Boolean = false
        set(value) {
            if (field == value) return
            field = value
            engine.setPollIntervalMs(effectivePollIntervalMs())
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
            cancelFaultLogRead()
            transport.disconnect(intentional = false)
            bmsSeriesRing.clear()
            telemetryPipeline.clearLiveTelemetry()
            boardConfigValues = boardConfigValues?.demotedToProvisional()
            legacyLightsConfigGate.reset()
            boardLights = null
            publishBoardLights()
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

        override fun onMissingTarget(session: BoardSession) {
        }

        override fun onScannerUnavailable(session: BoardSession) {
        }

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
        private val port: ReconnectBlePort get() = simulatedBoard ?: virtualBoard ?: reconnectBlePort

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
    @Volatile
    private var selectedBoardName: String? = null
    @Volatile
    private var batteryConfigCache: Map<String, Any?>? = null
    private val socWindow = SocMedianWindow()
    private val bmsSeriesRing = BmsSeriesRing()
    private val cellSpreadDetector = CellSpreadDetector()
    private val batteryConfigMismatchDetector = BatteryConfigMismatchDetector()
    /**
     * @parity /modules/vescape-core/ios/warnings/BoardWarningFailureReporter.swift `BoardWarningFailureReporter`
     */
    private val warningFailuresReported = java.util.Collections.synchronizedSet(HashSet<String>())
    private val warningWriteExceptionHandler = CoroutineExceptionHandler { _, throwable ->
        reportWarningFailure("registry_write", throwable)
    }
    private val faultWriteExceptionHandler = CoroutineExceptionHandler { _, throwable ->
        RecordingStorageFailure.report("vesc_fault_write", "write_failed", throwable)
    }
    @Volatile
    private var imuSeriesFocused = false
    private var bmsSeriesFocused = false
    private var lastBatteryPersistedAt = 0L
    private var lastOdometerPersistedAt = 0L
    private val boardStatus: BoardPhase get() = engine.phase
    private var publishedPhase: BoardPhase = BoardPhase.Idle
    private var boardError: String? = null
    private var telemetry: RefloatTelemetry? = null
    private var latestBatterySoc: Double? = null
    private var latestDutyExcluded = false
    private var fwVersionString: String? = null
    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `gpsError`
     */
    private val gpsError: String?
        get() = gpsMonitor.error
    private var gpsSessionStartedAt: Long? = null
    private var gpsFixCount = 0
    private var gpsPreciseFixCount = 0
    private var gpsFirstFixAt: Long? = null
    private var gpsFirstPreciseFixAt: Long? = null
    private var gpsLastFixAt: Long? = null
    private var isStoppingService: Boolean
        get() = engine.halted
        set(value) {
            engine.halted = value
        }
    private var connectionSoundsEnabled = true
    @Volatile
    private var lastAppliedSettings = AppSettings()
    @Volatile
    private var boardMoveStrengthPercent = AppSettings().boardMoveStrengthPercent
    @Volatile
    private var boardWarningsEnabled = true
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
        weatherUnsubscribe = weatherCoordinator.addChangeListener(::onWeatherChanged)
        notificationNotice = RideNotices.current.firstOrNull()
        rideNoticeUnsubscribe = RideNotices.addListener(::onRideNoticesChanged)
        weatherObservationUnsubscribe = weatherCoordinator.addChangeListener(::storeWeatherObservation)
        weatherCoordinator.current?.let(::onWeatherChanged)
        loadPublicRide()
        CoreForegroundService.appDataScope.launch { loadTelemetrySettings(service.applicationContext) }
    }

    private fun refreshSelectedBoardName() {
        CoreForegroundService.appDataScope.launch {
            val repo = AppDataRepository.get(service.applicationContext)
            val id = repo.getTypedSettings().selectedBoardId
            selectedBoardName = id?.let { repo.getBoard(it)?.get("name") as? String }
            if (boardConfig == null && !isStoppingService) {
                scheduler.post { if (boardConfig == null) refreshNotification(force = true) }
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
            scheduler.post { stopIfIdle() }
            return
        }
        CoreForegroundService.appDataScope.launch {
            val settings = AppDataRepository.get(service.applicationContext).getTypedSettings()
            if (!settings.autoConnect || settings.selectedBoardId == null) {
                scheduler.post { stopIfIdle() }
                return@launch
            }
            if (ManualDisconnectAutoStartGate.isSuppressed(service.applicationContext, settings.selectedBoardId)) {
                Log.i(VESC_SESSION_TAG, "Auto-connect suppressed after manual disconnect")
                scheduler.post { stopIfIdle() }
                return@launch
            }
            scheduler.post { connectSelectedBoard(recordingEnabled = false) }
        }
    }

    fun connectCompanionDevice(address: String) {
        if (boardConfig != null) return
        isStoppingService = false
        CoreForegroundService.appDataScope.launch {
            val appCtx = service.applicationContext
            if (BoardProbeAutoStartGate.active) {
                Log.i(VESC_SESSION_TAG, "Companion auto start skipped: Board Probe active")
                scheduler.post { stopIfIdle() }
                return@launch
            }
            if (CompanionRestartGate.isSuppressed(appCtx)) {
                Log.i(VESC_SESSION_TAG, "Companion auto start suppressed after manual exit")
                scheduler.post { stopIfIdle() }
                return@launch
            }
            val boardId = companionBoardId(AppDataRepository.get(appCtx), address)
            if (boardId == null) {
                scheduler.post { stopIfIdle() }
                return@launch
            }
            if (ManualDisconnectAutoStartGate.isSuppressed(appCtx, boardId)) {
                Log.i(VESC_SESSION_TAG, "Companion auto start suppressed after manual disconnect")
                scheduler.post { stopIfIdle() }
                return@launch
            }
            AppDataRepository.get(appCtx).setSelectedBoardId(boardId)
            val config = try {
                buildSessionConfig(appCtx, boardId, recordingEnabled = false)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(VESC_SESSION_TAG, "Companion connect config failed: ${e.message}")
                scheduler.post { stopIfIdle() }
                return@launch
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
        CoreForegroundService.appDataScope.launch {
            val appCtx = service.applicationContext
            val boardId = AppDataRepository.get(appCtx).getTypedSettings().selectedBoardId ?: return@launch
            ManualDisconnectAutoStartGate.clear(appCtx)
            val config = try {
                buildSessionConfig(appCtx, boardId, recordingEnabled = recordingEnabled)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(VESC_SESSION_TAG, "Notification connect failed: ${e.message}")
                scheduler.post { stopIfIdle() }
                return@launch
            }
            scheduler.post {
                if (boardConfig == null) beginSession(PendingStart(config, onSuccess = {}, onError = { _, _ -> }))
            }
        }
    }

    fun disconnectFromNotification() {
        if (boardConfig == null) return
        engine.beginDisconnecting()
        ManualDisconnectAutoStartGate.suppress(service.applicationContext, boardConfig?.appBoardId)
        stopCurrentBoardSession(emitDisconnected = true)
    }

    fun onServiceDestroy() {
        weatherUnsubscribe?.invoke()
        weatherUnsubscribe = null
        rideNoticeUnsubscribe?.invoke()
        rideNoticeUnsubscribe = null
        weatherObservationUnsubscribe?.invoke()
        weatherObservationUnsubscribe = null
        watchMirror.stop()
        watchMoveRelay.cancel()
        autoCloseHandle?.cancel()
        autoCloseHandle = null
        if (!isStoppingService) {
            stopCurrentBoardSession(emitDisconnected = false)
        }
        alertFeedback.release()
        alertAudioThread.quitSafely()
        forceStopGps()
        credentialUnsubscribe?.invoke()
        credentialUnsubscribe = null
        rideTogetherObserver.stop()
        service.stopForeground(Service.STOP_FOREGROUND_REMOVE)
    }

    val isStopping: Boolean get() = isStoppingService

    fun stopIfIdle() {
        if (boardConfig == null && !gpsMonitor.active && !rideTogetherObserver.active &&
            !AccessorySessionManager.hasSessions()
        ) {
            isStoppingService = true
            notificationController.cancel()
            service.stopSelf()
        }
    }

    fun consumePendingStart() {
        val start = CoreForegroundService.claimPendingStart() ?: return
        beginSession(start)
    }

    fun consumePendingStop() {
        val stop = CoreForegroundService.claimPendingStop() ?: return
        if (boardConfig != null) {
            engine.beginDisconnecting()
            ManualDisconnectAutoStartGate.suppress(service.applicationContext, boardConfig?.appBoardId)
            stopCurrentBoardSession(emitDisconnected = true)
            stop.onSuccess()
            return
        }
        CoreForegroundService.claimPendingStart()?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
        stop.onSuccess()
        if (!gpsMonitor.active && !rideTogetherObserver.active && !AccessorySessionManager.hasSessions()) {
            isStoppingService = true
            service.stopSelf()
        }
    }

    @MainThread
    fun consumeConfigRead(pending: PendingConfigRead) {
        configController.consumeRead(pending)
    }

    @MainThread
    fun consumeConfigWrite(pending: PendingConfigWrite) {
        configController.consumeWrite(pending)
    }

    fun consumePendingGpsStart() {
        promoteConnectedDeviceForeground()
        if (CoreForegroundService.claimPendingGpsStart()) refreshGpsDemand()
        reassertForeground()
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `startRideTogetherObserve` */
    fun consumePendingRideTogetherObserve() {
        val url = CoreForegroundService.claimPendingRideTogetherUrl() ?: return
        isStoppingService = false
        CoreForegroundService.appDataScope.launch {
            loadPrivacyZones(service.applicationContext)
            loadRideTogetherTarget(service.applicationContext)
        }
        jsObserving = true
        rideTogetherObserver.start(url)
        if (CoreForegroundService.lookAroundRequested) watchPublicRiders()
        reassertForeground()
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `stopRideTogetherObserve` */
    fun stopRideTogetherObserve() {
        jsObserving = false
        if (rideTogetherObserver.publicRideNeedsLink) return
        rideTogetherObserver.stop()
        stopIfIdle()
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `resyncRideTogether` */
    fun resyncRideTogether() {
        rideTogetherObserver.resync()
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `replayRideTogetherEvent` */
    fun replayRideTogetherEvent(name: String) {
        rideTogetherObserver.replayEvent(name)
    }

    fun sendRideTogetherSignal(kind: String) {
        rideTogetherObserver.sendSignal(kind)
    }

    fun clearRideTogetherSignal() {
        rideTogetherObserver.clearSignal()
    }

    fun sendRideTogetherHazard(kind: String) {
        rideTogetherObserver.sendHazard(kind)
    }

    fun clearRideTogetherHazard() {
        rideTogetherObserver.clearHazard()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `loadPublicRide`
     */
    private fun loadPublicRide() {
        val context = service.applicationContext
        CoreForegroundService.appDataScope.launch {
            val stored = PublicRideStore(context).read()
            val accountId = credentialStore.readOrNull("public_ride_credential_read", "ride_together")?.accountId
            mainHandler.post {
                rideTogetherObserver.loadPublicRide(stored, accountId)
                credentialUnsubscribe?.invoke()
                credentialUnsubscribe = DeviceCredentialStore.addChangeListener {
                    CoreForegroundService.appDataScope.launch {
                        val account = credentialStore.readOrNull("public_ride_credential_read", "ride_together")?.accountId
                        mainHandler.post { rideTogetherObserver.setAccount(account) }
                    }
                }
            }
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setPublicRide`
     */
    fun setPublicRide(on: Boolean, until: Long?) {
        rideTogetherObserver.setPublicRide(on, until)
        syncPublicRideLink()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setPublicRideVisibility`
     */
    fun setPublicRideVisibility(visibility: String) {
        rideTogetherObserver.setPublicRideVisibility(PublicRideVisibility.fromWire(visibility))
        syncPublicRideLink()
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setManualPublicRideSharing` */
    fun setManualPublicRideSharing(enabled: Boolean) {
        rideTogetherObserver.setManualPublicRideSharing(enabled)
    }

    fun watchPublicRiders() {
        rideTogetherObserver.watchPublicRiders()
        syncPublicRideLink()
    }

    fun stopWatchingPublicRiders() {
        rideTogetherObserver.stopWatchingPublicRiders()
        syncPublicRideLink()
    }

    private fun publicRideBoardPhase(phase: BoardPhase) {
        val connected = when (phase) {
            BoardPhase.Connected -> true
            BoardPhase.Idle, BoardPhase.Disconnecting, BoardPhase.Error -> false
            else -> return
        }
        rideTogetherObserver.setBoardConnected(connected)
        syncPublicRideLink()
    }

    private fun syncPublicRideLink() {
        mainHandler.post {
            if (isStoppingService) return@post
            val needed = rideTogetherObserver.publicRideNeedsLink
            if (needed && !rideTogetherObserver.active) {
                CoreForegroundService.appDataScope.launch {
                    loadPrivacyZones(service.applicationContext)
                    loadRideTogetherTarget(service.applicationContext)
                }
                rideTogetherObserver.start(RideTogetherOnlineGate.webSocketUrl(AppStatusCoordinator.serverBaseUrl(service.applicationContext)))
            } else if (!needed && !jsObserving && rideTogetherObserver.active) {
                rideTogetherObserver.stop()
                stopIfIdle()
            }
        }
    }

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
        val appCtx = service.applicationContext
        CoreForegroundService.appDataScope.launch {
            val settings = AppDataRepository.get(appCtx).getTypedSettings()
            if (settings.companionPresenceEnabled) {
                CompanionRestartGate.suppressFor(appCtx, settings.companionPresenceCooldownMinutes)
            }
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `stopLocationUpdates`
     */
    fun stopGpsMonitoring() {
        CoreForegroundService.pendingGpsStart = false
        forceStopGps()
        emitState()
        if (boardConfig == null && !rideTogetherObserver.active && !AccessorySessionManager.hasSessions()) {
            isStoppingService = true
            service.stopSelf()
        } else {
            reassertForeground()
        }
    }

    private fun forceStopGps() {
        clearDropoutGrace()
        gpsMonitor.stop()
    }

    private fun beginSession(start: PendingStart) {
        isStoppingService = false
        beginningSession = true
        try {
            withNotificationRepaintSuppressed { stopCurrentBoardSession(emitDisconnected = false) }
        } finally {
            beginningSession = false
        }
        refreshLiveHistoryLimit()
        // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `connect`
        val virtualBoardId = start.boardConfig.virtualBoardId()
        if (start.boardConfig.replay != null || virtualBoardId != null) locationTracker.resetTrail()
        boardConfig = start.boardConfig
        configuredPollIntervalMs = start.boardConfig.pollIntervalMs
        CoreForegroundService.reloadAlertRules(service.applicationContext)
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
                onLocation = { fix -> onLocationUpdated(replayedLocation(fix, System.currentTimeMillis())) },
            )
        }
        clearDropoutGrace()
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
        loadBatteryConfig(start.boardConfig)
        socWindow.reset()
        bmsSeriesRing.clear()
        cellSpreadDetector.reset()
        batteryConfigMismatchDetector.reset()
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
        liveFaultCode = FAULT_CODE_UNKNOWN
        lastFaultDispatchAtMs = 0L
        beginGpsSessionDiagnostics()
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

    private fun foregroundServiceType(): Int {
        return foregroundServiceType(
            boardActive = boardConfig != null,
            gpsActive = gpsMonitor.active,
            accessoryActive = AccessorySessionManager.hasSessions(),
        )
    }

    private fun reassertForeground() {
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
            failStartTerminal(start, "NEEDS_LINK", "Board Link has no detected transport — re-link this board")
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
            if (!intentional) configController.onSessionTerminated("Board disconnected during Refloat config op")
            if (intentional) {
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
                    wasConnecting.onError("RECONNECTING", "Board unavailable — retrying")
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
        val session = boardSession ?: return
        scheduler.post {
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
        updateBoardLink { it.sample(engaged, SystemClock.elapsedRealtime()) }
        AccessorySessionManager.setRiding(engaged)
        AccessorySessionManager.setLightTelemetry(frame.speed, engaged)
        if (!idlePauseDetector.isPaused) {
            recordingCoordinator.recordTelemetry(processed.capture)
        }
    }

    // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift (handleBms)
    private fun handleBms(bms: BmsTelemetry) {
        emitEvent("onBms", bms.toMap())
        evaluateCellSpread(bms)
        evaluateBatteryConfigMismatch(bms)
        val frame = bmsSeriesRing.append(
            capturedAtMs = bms.capturedAt,
            cellVoltages = bms.cellVoltages,
            balancing = bms.balancing,
            windowMs = telemetryPipeline.recentWindowMs(),
        )
        if (frame != null && bmsSeriesFocused) emitBmsSeries("append", listOf(frame))
    }

    private inline fun guardWarningEval(site: String, block: () -> Unit) {
        try {
            block()
        } catch (throwable: Throwable) {
            reportWarningFailure(site, throwable)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onRefloatFaultFrame`
     */
    private fun onRefloatFaultFrame(code: Int) {
        val boardId = boardConfig?.appBoardId ?: return
        val now = System.currentTimeMillis()
        if (liveFaultCode == code && now - lastFaultDispatchAtMs < FAULT_OBSERVATION_INTERVAL_MS) return
        liveFaultCode = code
        lastFaultDispatchAtMs = now
        val coordinator = VescFaultCoordinator.get(service.applicationContext)
        launchFaultWrite { coordinator.onActiveFault(boardId, code) }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onRefloatNormalFrame`
     */
    private fun onRefloatNormalFrame() {
        val now = System.currentTimeMillis()
        if (liveFaultCode == null && now - lastFaultDispatchAtMs < FAULT_OBSERVATION_INTERVAL_MS) return
        liveFaultCode = null
        lastFaultDispatchAtMs = now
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
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `faultLogReader`
     */
    private var faultLogReader: VescFaultLogReader? = null
    private var faultLogTickHandle: Cancellable? = null

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `cancelFaultLogRead` */
    private fun cancelFaultLogRead() {
        faultLogTickHandle?.cancel()
        faultLogTickHandle = null
        faultLogReader?.cancel()
        faultLogReader = null
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `readVescFaultLog`
     */
    fun readVescFaultLog(
        boardId: String,
        onSuccess: (String) -> Unit,
        onError: (String, String) -> Unit,
    ) {
        if (boardStatus != BoardPhase.Connected || boardConfig?.appBoardId != boardId) {
            onError("VESC_FAULT_LOG_BOARD_NOT_CONNECTED", "Matching Board must be connected")
            return
        }
        if (engine.linkIntegrity != LinkIntegrity.Trusted) {
            onError("VESC_FAULT_LOG_LINK_NOT_TRUSTED", "Trusted board link required before reading controller fault log")
            return
        }
        val speed = telemetry?.speed
        val telemetryAgeMs = engine.lastTelemetryAtMs?.let { System.currentTimeMillis() - it }
        if (
            telemetryAgeMs == null || telemetryAgeMs !in 0..MANUAL_FAULT_LOG_MAX_TELEMETRY_AGE_MS ||
            speed == null || !speed.isFinite() || kotlin.math.abs(speed) > MANUAL_FAULT_LOG_MAX_SPEED_KMH
        ) {
            onError("VESC_FAULT_LOG_BOARD_MOVING", "Stop the Board before reading controller fault log")
            return
        }
        if (faultLogReader != null) {
            onError("VESC_FAULT_LOG_BUSY", "Controller fault log read already in progress")
            return
        }
        val session = boardSession ?: return onError(
            "VESC_FAULT_LOG_BOARD_NOT_CONNECTED",
            "Matching Board must be connected",
        )
        val transport = currentBoardTransport() ?: return onError(
            "VESC_FAULT_LOG_BOARD_NOT_CONNECTED",
            "Matching Board must be connected",
        )
        val reader = VescFaultLogReader(System.currentTimeMillis(), onSuccess, onError)
        faultLogReader = reader
        sendPayloadWithRetry(buildFaultsTerminalCommand(transport), session)
        scheduleFaultLogTick(session)
    }

    private fun scheduleFaultLogTick(session: BoardSession) {
        faultLogTickHandle?.cancel()
        faultLogTickHandle = scheduler.postDelayedForSession(
            session,
            VescFaultLogReader.TICK_MS,
            ::isCurrentBoardSession,
        ) {
            faultLogTickHandle = null
            val reader = faultLogReader ?: return@postDelayedForSession
            if (!reader.poll(System.currentTimeMillis())) {
                scheduleFaultLogTick(session)
                return@postDelayedForSession
            }
            faultLogReader = null
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `handlePrintPayload`
     */
    private fun handlePrintPayload(body: ByteArray) {
        faultLogReader?.onPrintChunk(body, System.currentTimeMillis())
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `liveFaultCode`
     */
    private var liveFaultCode: Int? = FAULT_CODE_UNKNOWN
    private var lastFaultDispatchAtMs = 0L

    private fun launchWarningWrite(block: suspend () -> Unit) {
        CoreForegroundService.appDataScope.launch(
            warningWriteExceptionHandler + CoreForegroundService.warningWriteDispatcher,
        ) { block() }
    }

    private fun launchFaultWrite(block: suspend () -> Unit) {
        CoreForegroundService.appDataScope.launch(
            faultWriteExceptionHandler + CoreForegroundService.warningWriteDispatcher,
        ) { block() }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onWarningManuallyCleared`
     */
    private fun onWarningManuallyCleared(boardId: String, kind: String?) {
        scheduler.post {
            if (boardConfig?.appBoardId != boardId) return@post
            if (kind == null || kind == BoardWarningKind.CELL_SPREAD.wire) cellSpreadDetector.reset()
            if (kind == null || kind == BoardWarningKind.BATTERY_CONFIG_MISMATCH.wire) {
                batteryConfigMismatchDetector.reset()
            }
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
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `evaluateCellSpread`
     */
    private fun evaluateCellSpread(bms: BmsTelemetry) = guardWarningEval("cell_spread") {
        if (!boardWarningsEnabled) return@guardWarningEval
        val boardId = boardConfig?.appBoardId ?: return@guardWarningEval
        val finding = cellSpreadDetector.onFrame(
            cellVoltages = bms.cellVoltages,
            balancing = bms.balancing,
            vCharge = bms.vCharge,
            atMs = bms.capturedAt,
        ) ?: return@guardWarningEval
        val registry = BoardWarningRegistry.get(service.applicationContext)
        launchWarningWrite {
            registry.reportFinding(boardId, BoardWarningKind.CELL_SPREAD, finding.severity, finding.payloadJson)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `evaluateBatteryConfigMismatch`
     */
    private fun evaluateBatteryConfigMismatch(bms: BmsTelemetry) = guardWarningEval("battery_config_mismatch") {
        if (!boardWarningsEnabled) return@guardWarningEval
        val boardId = boardConfig?.appBoardId ?: return@guardWarningEval
        val seriesCount = (batteryConfigCache?.get("seriesCount") as? Number)?.toInt()
        val payloadJson = batteryConfigMismatchDetector.onFrame(bms.cellVoltages.size, seriesCount)
            ?: return@guardWarningEval
        val registry = BoardWarningRegistry.get(service.applicationContext)
        launchWarningWrite {
            registry.reportFinding(
                boardId,
                BoardWarningKind.BATTERY_CONFIG_MISMATCH,
                BoardWarningSeverity.WARN,
                payloadJson,
            )
        }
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
        CoreForegroundService.appDataScope.launch(CoreForegroundService.configPersistenceDispatcher) {
            try {
                when (origin) {
                    BoardConfigOperationOrigin.FreshRead -> {
                        repo.saveFreshBoardConfigValues(values)?.let { emitEvent("onBoardConfigChangeNotice", mapOf("notice" to it.toMap())) }
                        val boardId = values.boardId
                        if (boardId != null && linkAttemptId != null) {
                            CoreForegroundService.freshConfigPersisted?.invoke(boardId, BoardLinkConfigKind.Board, linkAttemptId)
                        }
                    }
                    is BoardConfigOperationOrigin.VescapeWrite -> {
                        repo.saveBoardConfigValues(values, origin.source, origin.tuneProfileId)
                    }
                }
            } catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Throwable) { RecordingStorageFailure.report("board_config_save", "write_failed", e) }
            finally {
                if (onPersisted != null) {
                    scheduler.post { onPersisted() }
                }
            }
        }
        evaluateConfigSafety(values)
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `restoredBoardConfigValues`
     */
    private fun restoreBoardConfigValues(config: SessionConfig) {
        val boardId = config.appBoardId ?: return
        val refloatBaseVersion = config.refloatBaseVersion ?: return
        val repo = AppDataRepository.get(service.applicationContext)
        val session = boardSession
        CoreForegroundService.appDataScope.launch(CoreForegroundService.configPersistenceDispatcher) {
            val restored = try { repo.getBoardConfigValues(boardId, refloatBaseVersion) }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Throwable) { RecordingStorageFailure.reportRead("board_config_restore", e); return@launch }
                ?: return@launch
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
        CoreForegroundService.appDataScope.launch {
            val restored = try { repo.getLatestMotorConfigValues(boardId) }
            catch (e: kotlinx.coroutines.CancellationException) { throw e }
            catch (e: Throwable) { RecordingStorageFailure.reportRead("motor_config_restore", e); return@launch }
                ?: return@launch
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
        legacyLightsConfigGate.reset()
        motorConfigValues = null
        alertCoordinator.updateBoardConfigValues(emptyMap())
        val boardId = boardConfig?.appBoardId ?: return
        val repo = AppDataRepository.get(service.applicationContext)
        CoreForegroundService.appDataScope.launch(CoreForegroundService.configPersistenceDispatcher) {
            repo.clearBoardConfigValues(boardId)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `evaluateConfigSafety`
     */
    private fun evaluateConfigSafety(values: BoardConfigValues) = guardWarningEval("config_safety") {
        if (!boardWarningsEnabled) return@guardWarningEval
        val boardId = boardConfig?.appBoardId ?: return@guardWarningEval
        val seriesCount = (batteryConfigCache?.get("seriesCount") as? Number)?.toInt()
        val perCellSupported = ConfigSafetyDetector.supportsPerCellVoltage(fwVersionString)
        val report = ConfigSafetyDetector.evaluate({ values.number(it) }, seriesCount, perCellSupported)
        val registry = BoardWarningRegistry.get(service.applicationContext)
        launchWarningWrite {
            for (finding in report.findings) {
                registry.reportFinding(boardId, finding.kind, finding.severity, finding.payloadJson)
            }
            for (kind in report.cleanKinds) {
                registry.reportCleanEvaluation(boardId, kind)
            }
            for (wire in BoardWarningKind.RETIRED_WIRE) {
                registry.reportCleanEvaluation(boardId, wire)
            }
        }
    }

    private fun triggerBoardConfigRead(session: BoardSession) {
        if (!isCurrentBoardSession(session)) return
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
        CoreForegroundService.linkConfigUnavailable?.invoke(boardId, kind, linkAttemptId, code, message)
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
                CoreForegroundService.appDataScope.launch {
                    try {
                        repo.saveFreshMotorConfigValues(values)?.let {
                            emitEvent("onBoardConfigChangeNotice", mapOf("notice" to it.toMap()))
                        }
                        val boardId = values.boardId
                        if (boardId != null && linkAttemptId != null) {
                            CoreForegroundService.freshConfigPersisted?.invoke(boardId, BoardLinkConfigKind.Motor, linkAttemptId)
                        }
                    } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                    catch (e: Throwable) { RecordingStorageFailure.report("motor_config_save", "write_failed", e) }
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
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift (setBmsSeriesFocused)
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
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift (setFocusedSeriesMetrics)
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
    @Volatile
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

    private fun stopPolling() {
        engine.stopPolling()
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
    private fun rideTogetherFrame(): RideTogetherFrame? {
        val roster = rideTogetherObserver.watchRoster ?: return null
        val rider = locationTracker.riderPosition
        return RideTogetherFrameBuilder.build(
            roster = roster,
            own = rider?.let { GeoPoint(it.latitude, it.longitude) },
            courseDeg = rider?.courseDeg,
            spanM = WatchRouteMirror.viewportSpanM,
            nowMs = System.currentTimeMillis(),
        )
    }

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
        val session = boardConfig ?: return
        if (!session.autoReconnect) {
            failSessionTerminal("TELEMETRY_STALE", "Telemetry stale")
            return
        }
        scheduleAutoReconnect(session, null, "telemetry stale")
    }

    private fun handleBoardReady() {
        reconnectScheduler.resetAttempts()
        boardError = null
        boardConfig?.let { recordingCoordinator.markBoardReady(it) }
        alertFeedback.wake()
        updateBoardLink { it.ready() }
        watchMirror.boardConnected(currentSessionId)
        setLinkLost(false)
        weatherCoordinator.refresh()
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

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `boardLights`
     */
    private var boardLights: BoardLightsState? = null

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `lightsEventBody` */
    fun lightsEventBody(): Map<String, Any?> = mapOf(
        "enabled" to boardLights?.enabled,
        "headlightsEnabled" to boardLights?.headlightsEnabled,
    )

    private fun publishBoardLights() {
        emitEvent("onBoardLights", lightsEventBody())
        pushWatchBoard()
    }

    private fun pushWatchBoard() {
        watchMirror.pushBoard(
            WatchBoard(
                lightsEnabled = boardLights?.enabled,
                headlightsEnabled = boardLights?.headlightsEnabled,
                lightsControllable = engine.firmwareCommandsTrusted && currentBoardTransport() != null,
            ),
        )
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setBoardLights`
     */
    @MainThread
    fun setBoardLights(enabled: Boolean, headlightsEnabled: Boolean): Boolean {
        if (!engine.firmwareCommandsTrusted) return false
        val baseVersion = boardConfig?.refloatBaseVersion
        if (!legacyLightsConfigGate.canSendLights(baseVersion, configController.isWriteInFlight)) return false
        val transport = currentBoardTransport() ?: return false
        val sent = sendPayloadWithRetry(
            buildLightsControlCommand(transport, lightsGeneration(), enabled, headlightsEnabled),
        )
        if (sent) legacyLightsConfigGate.onLightsCommandSent(baseVersion)
        return sent
    }

    private fun onLegacyLightsEchoTimeout() {
        boardConfigValues = boardConfigValues?.demotedToProvisional()
        captureDiagnostic(
            "board_lights_echo_timeout",
            diagnosticProperties(boardConfig, "config_rw"),
        )
    }

    private fun lightsGeneration(): BoardLightsGeneration =
        BoardLightsGeneration.forBaseVersion(boardConfig?.refloatBaseVersion)

    private fun onBoardLightsEcho(lights: BoardLightsState) {
        legacyLightsConfigGate.onLightsEchoReceived()
        boardLights = lights
        publishBoardLights()
        if (!lightsCommandChangesBoardConfig(boardConfig?.refloatBaseVersion)) return
        if (configController.isWriteInFlight) return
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
        CoreForegroundService.appDataScope.launch(CoreForegroundService.configPersistenceDispatcher) {
            repo.patchBoardConfigValues(boardId, baseVersion, patch)
        }
    }

    private fun syncBoardLightsFromConfig(values: BoardConfigValues) {
        if (lightsGeneration() == BoardLightsGeneration.Current && boardLights != null) return
        val enabled = values.flag(BoardConfigFlagField.LEDS_ON) ?: return
        val lights = BoardLightsState(enabled, values.flag(BoardConfigFlagField.HEADLIGHTS_ON) ?: false)
        if (lights == boardLights) return
        boardLights = lights
        publishBoardLights()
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
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `riderPosition`
     */
    fun riderPosition(): LocationSnapshot? = locationTracker.riderPosition

    fun remoteTiltState(): Map<String, Any?>? =
        remoteTiltWire(
            remoteTiltController.currentValue,
            remoteTiltController.phase,
            remoteTiltController.decayProgress,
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
        configController.onSessionTerminated("Board session stopped during Refloat config op")
        val stoppedConfig = boardConfig
        val wasReplay = devBoardActive
        reconnectScheduler.cancelAndReset()
        stopPolling()
        transport.disconnect(intentional = true)
        simulatedBoard = null
        virtualBoard?.close()
        virtualBoard = null
        alertCoordinator.stopAllGeiger()
        resetBoardLinkCues()
        alertFeedback.goIdle()
        weatherAlerts.rideEnded()
        recordGpsSessionSummary(stoppedConfig)
        recordingCoordinator.finishBoardSession(
            status = if (emitDisconnected) "disconnected" else "stopped",
            markerType = if (emitDisconnected) "disconnected" else "app_stop",
            config = stoppedConfig,
        )
        fwVersionString = null
        telemetry = null
        boardConfigValues = null
        legacyLightsConfigGate.reset()
        motorConfigValues = null
        motorConfigRequested = false
        boardLights = null
        publishBoardLights()
        engine.endSession()
        if (boardWarningsEnabled) stoppedConfig?.appBoardId?.let { boardId ->
            val cellSpreadClean = cellSpreadDetector.sessionEndClean()
            val mismatchClean = batteryConfigMismatchDetector.sessionEndClean()
            if (cellSpreadClean || mismatchClean) {
                val registry = BoardWarningRegistry.get(service.applicationContext)
                launchWarningWrite {
                    if (cellSpreadClean) registry.reportCleanEvaluation(boardId, BoardWarningKind.CELL_SPREAD)
                    if (mismatchClean) registry.reportCleanEvaluation(boardId, BoardWarningKind.BATTERY_CONFIG_MISMATCH)
                }
            }
        }
        bmsSeriesRing.clear()
        cancelFaultLogRead()
        telemetryPipeline.endSession()
        boardConfig = null
        boardError = null
        // @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `releaseGpsFromSession`
        if (wasReplay) locationTracker.resetTrail()
        clearDropoutGrace()
        publishPhase()
        refreshGpsDemand()
        if (notifyLinkEnded) {
            stoppedConfig?.linkAttemptId?.let {
                CoreForegroundService.linkSessionEnded?.invoke(it, SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
            }
        }
        pending?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
    }

    private fun persistLastBattery(percent: Double?, voltage: Double?, now: Long, force: Boolean = false) {
        if (percent == null) return
        val boardId = boardConfig?.appBoardId ?: return
        if (!force && now - lastBatteryPersistedAt < 30_000L) return
        lastBatteryPersistedAt = now
        CoreForegroundService.appDataScope.launch {
            try {
                AppDataRepository.get(service.applicationContext).updateLastBattery(boardId, percent, voltage, now)
                WatchLastBatteryPusher.push(service)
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
        CoreForegroundService.appDataScope.launch {
            try {
                AppDataRepository.get(service.applicationContext).updateLastOdometer(boardId, meters, now)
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
        updateBoardLink { it.failed() }
        stopCurrentBoardSession(emitDisconnected = true, notifyLinkEnded = false)
        setError(message)
        endedLinkAttemptId?.let { CoreForegroundService.linkSessionEnded?.invoke(it, code, message) }
        pending?.onError(code, message)
    }

    private fun failStartTerminal(start: PendingStart, code: String, message: String) {
        connectionCoordinator.clearPending()
        stopPolling()
        transport.disconnect(intentional = true)
        updateBoardLink { it.failed() }
        resetBoardLinkCues()
        setError(message)
        recordingCoordinator.failSession()
        start.onError(code, message)
    }

    private fun publishPhase() {
        val next = boardStatus
        if (next == publishedPhase) return
        publishedPhase = next
        publicRideBoardPhase(next)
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

    private fun isAppVisible(): Boolean {
        val state = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(state)
        return state.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    }

    private fun onAutoCloseFired() {
        if (!autoCloseEnabled || isBoardLinked() || isStoppingService) return
        if (isAppVisible() || rideTogetherObserver.publicRideNeedsGps) {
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
        resetIdlePause()
        if (boardStatus == BoardPhase.Connected || boardStatus == BoardPhase.Stale) {
            updateBoardLink { it.lost(SystemClock.elapsedRealtime()) }
        }
        setLinkLost(true)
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
    private fun gpsPhase(): GpsPhase = if (devBoardActive) GpsPhase.Active else gpsMonitor.phase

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
        CoreForegroundService.liveStateChanged?.invoke()
    }

    private fun emitEvent(name: String, body: Map<String, Any?>) {
        CoreForegroundService.emitEvent?.invoke(name, body)
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `riding`
     */
    private val riding: Boolean
        get() {
            if (boardConfig == null || idlePauseDetector.isPaused) return false
            return GpsDemand.ridingThroughDropout(linkLostAtMs, System.currentTimeMillis())
        }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `refreshGpsDemand`
     */
    fun refreshGpsDemand() {
        val mode = GpsDemand.resolve(
            appVisible = appVisible,
            riding = riding,
            watchNavigating = watchMirror.navigating,
            replayOwnsPosition = devBoardActive,
            manualPublicRide = rideTogetherObserver.publicRideNeedsGps,
        )
        val wasActive = gpsMonitor.active
        gpsMonitor.apply(mode)
        if (wasActive && mode == GpsPowerMode.Off) {
            val appContext = service.applicationContext
            CoreForegroundService.appDataScope.launch {
                TelemetryRepository.get(appContext).flushBlocking()
            }
        }
        emitState()
        if (wasActive != gpsMonitor.active) reassertForeground()
        if (!beginningSession && wasActive && !gpsMonitor.active) stopIfIdle()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `setLinkLost`
     */
    private fun setLinkLost(lost: Boolean) {
        if (!lost) {
            if (linkLostAtMs == null) return
            dropoutGraceHandle?.cancel()
            dropoutGraceHandle = null
            linkLostAtMs = null
            refreshGpsDemand()
            return
        }
        if (linkLostAtMs != null) return
        linkLostAtMs = System.currentTimeMillis()
        dropoutGraceHandle?.cancel()
        dropoutGraceHandle = scheduler.postDelayed(RIDE_DROPOUT_GRACE_MS) {
            dropoutGraceHandle = null
            weatherAlerts.rideEnded()
            alertFeedback.goIdle()
            refreshGpsDemand()
        }
        refreshGpsDemand()
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `updateBoardLink`
     */
    private fun updateBoardLink(decide: (BoardLinkCues) -> BoardLinkCue?) {
        val dueAtMs = boardLinkCues.parkedOffDueAtMs
        val cue = decide(boardLinkCues)
        if (boardLinkCues.parkedOffDueAtMs != dueAtMs) scheduleParkedOff()
        cue?.let { alertFeedback.boardLinkCue(it, playCue = connectionSoundsEnabled) }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `scheduleParkedOff`
     */
    private fun scheduleParkedOff() {
        parkedOffHandle?.cancel()
        parkedOffHandle = null
        val dueAtMs = boardLinkCues.parkedOffDueAtMs ?: return
        parkedOffHandle = scheduler.postDelayed(maxOf(0L, dueAtMs - SystemClock.elapsedRealtime())) {
            parkedOffHandle = null
            updateBoardLink { it.parkedOffDue(SystemClock.elapsedRealtime()) }
            if (parkedOffHandle == null) scheduleParkedOff()
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `resetBoardLinkCues`
     */
    private fun resetBoardLinkCues() {
        boardLinkCues = BoardLinkCues()
        scheduleParkedOff()
    }

    private fun clearDropoutGrace() {
        linkLostAtMs = null
        dropoutGraceHandle?.cancel()
        dropoutGraceHandle = null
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
        recordGpsFix(location)
        val snapshot = locationTracker.onLocationUpdated(location)
        recordRideTrackFix(snapshot)
        latestRiderPresence()?.let(rideTogetherObserver::pushPresence)
        rideTogetherObserver.refreshSignalAvailability()
        rideTogetherObserver.onFix(location.latitude, location.longitude)
        weatherCoordinator.onPosition(location.latitude, location.longitude)
    }

    private fun recordRideTrackFix(snapshot: LocationSnapshot) {
        if (idlePauseDetector.isPaused) return
        recordingCoordinator.recordGpsFix(snapshot.toCapture())
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `recordGpsSessionSummary`
     */
    private fun beginGpsSessionDiagnostics() {
        gpsSessionStartedAt = System.currentTimeMillis()
        gpsFixCount = 0
        gpsPreciseFixCount = 0
        gpsFirstFixAt = null
        gpsFirstPreciseFixAt = null
        gpsLastFixAt = null
    }

    private fun recordGpsFix(location: Location) {
        if (gpsSessionStartedAt == null) return
        val at = System.currentTimeMillis()
        gpsFixCount += 1
        if (gpsFirstFixAt == null) gpsFirstFixAt = at
        gpsLastFixAt = at
        val accuracyM = if (location.hasAccuracy()) location.accuracy.toDouble() else null
        if (isPreciseGpsFix(location.provider, accuracyM)) {
            gpsPreciseFixCount += 1
            if (gpsFirstPreciseFixAt == null) gpsFirstPreciseFixAt = at
        }
    }

    private fun recordGpsSessionSummary(config: SessionConfig?) {
        val startedAt = gpsSessionStartedAt ?: return
        val endedAt = System.currentTimeMillis()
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
                "fix_count" to gpsFixCount,
                "precise_fix_count" to gpsPreciseFixCount,
                "first_fix_delay_ms" to gpsFirstFixAt?.minus(startedAt),
                "first_precise_fix_delay_ms" to gpsFirstPreciseFixAt?.minus(startedAt),
                "last_fix_age_ms" to gpsLastFixAt?.let { endedAt - it },
                "duration_ms" to endedAt - startedAt,
                "foreground_permission" to fineGranted,
                "background_permission" to backgroundGranted,
                "gps_provider_enabled" to (locationManager?.isProviderEnabled(LocationManager.GPS_PROVIDER) ?: false),
                "network_provider_enabled" to (locationManager?.isProviderEnabled(LocationManager.NETWORK_PROVIDER) ?: false),
                "last_error" to gpsError,
            ),
        )
        gpsSessionStartedAt = null
    }

    /**
     * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `sendWeather`
     */
    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `storeWeatherObservation`
     */
    private fun storeWeatherObservation(weather: Weather?) {
        val observation = weather?.observation() ?: return
        val recorder = weatherObservationRecorder(service.applicationContext)
        val ticket = recorder.ticket()
        CoreForegroundService.appDataScope.launch {
            try {
                recorder.record(observation, ticket)
            } catch (error: kotlinx.coroutines.CancellationException) {
                throw error
            } catch (error: Exception) {
                RecordingStorageFailure.report("weather_observations", "write_failed", error)
            }
        }
    }

    private fun onWeatherChanged(weather: Weather?) {
        if (weather == null) return
        emitEvent("onWeather", mapOf("weather" to weather.toMap()))
        weatherAlerts.evaluate(weather)
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `latestRiderPresence` */
    private fun latestRiderPresence(): RiderPresence? {
        val location = rideTogetherPrivacy.presenceFix(locationTracker.latestPreciseLocation ?: locationTracker.latestLocation)
            ?: return null
        val currentTelemetry = telemetry
        val telemetryFresh = currentTelemetry != null && !isTelemetryStale()
        return RiderPresence(
            lat = location.latitude,
            lng = location.longitude,
            heading = location.bearingDeg,
            speed = if (telemetryFresh) currentTelemetry?.speed?.let { kotlin.math.abs(it) / 3.6 } else null,
            soc = if (telemetryFresh) latestBatterySoc?.let { (it / 100.0).coerceIn(0.0, 1.0) } else null,
            motorTemp = if (telemetryFresh) currentTelemetry?.tempMotor else null,
            ctrlTemp = if (telemetryFresh) currentTelemetry?.tempMosfet else null,
            phoneBattery = readPhoneBattery(service),
            boardName = if (boardConfig != null) (boardConfig?.deviceName ?: selectedBoardName) else null,
            target = rideTogetherTarget,
            atMs = location.timestamp,
        )
    }

    /** @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `riderSignalContext` */
    private fun riderSignalContext(): RiderSignalContext =
        rideTogetherPrivacy.signalContext(locationTracker.latestLocation, System.currentTimeMillis())

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `loadPrivacyZones`
     */
    suspend fun loadPrivacyZones(context: Context) {
        try {
            rideTogetherPrivacy.reload {
                AppDataRepository.get(context).getEnabledPrivacyZoneEntities()
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Failed to load privacy zones for presence gate: ${e.message}")
            RecordingStorageFailure.reportRead("ride_together_privacy_zones_read", e)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `loadRideTogetherTarget`
     */
    suspend fun loadRideTogetherTarget(context: Context) {
        val current = withContext(Dispatchers.Main.immediate) { rideTogetherTarget }
        val reload = reloadRideTogetherTarget(current, read = {
            AppDataRepository.get(context).getDirectionPoint()?.let { (latitude, longitude) ->
                TargetPoint(lat = latitude, lng = longitude)
            }
        })
        if (!reload.loaded) return
        withContext(Dispatchers.Main.immediate) {
            rideTogetherTarget = reload.target
            latestRiderPresence()?.let(rideTogetherObserver::pushPresence)
        }
    }

    /**
     * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `liveState`
     */
    fun liveStateMap(settings: AppSettings, includeRecent: Boolean = false): Map<String, Any?> {
        applyTelemetrySettings(settings)
        return liveStateMapWithoutStorage(settings, includeRecent)
    }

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
                latestLocation = locationTracker.latestLocation,
                latestPreciseLocation = locationTracker.latestPreciseLocation,
                recentLocations = recentLocationsValue,
                gpsError = gpsError,
                recordingEnabled = recordingCoordinator.telemetryRecordingEnabled,
                recordingPaused = idlePauseDetector.isPaused,
                remoteTiltValue = remoteTiltController.currentValue,
                remoteTiltPhase = remoteTiltController.phase,
                remoteTiltDecay = remoteTiltController.decayProgress,
                remoteTiltOwner = remoteInput.owner,
                linkIntegrity = engine.linkIntegrity,
                settings = settings,
            )
        )
    }

    suspend fun loadAlertRules(context: Context, generation: Long) {
        val boardId = withContext(Dispatchers.Main.immediate) { boardConfig?.appBoardId }
        if (boardId == null) {
            withContext(Dispatchers.Main.immediate) {
                if (CoreForegroundService.isLatestAlertRulesGeneration(generation)) {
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
            val speeds = jurisdictionCode?.let(legalPolicyCatalog::speeds)
            val rules = withLegalModeOverlay(
                repo.getEnabledAlertRules(boardId),
                boardId,
                enabled,
                speeds?.warningSpeedKmh,
                speeds?.limitSpeedKmh,
            )
            withContext(Dispatchers.Main.immediate) {
                if (!CoreForegroundService.isLatestAlertRulesGeneration(generation)) return@withContext
                alertCoordinator.replaceRules(rules)
                Log.d(VESC_SESSION_TAG, "Loaded ${rules.size} alert rule(s)")
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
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
        } catch (e: kotlinx.coroutines.CancellationException) {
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
                batteryConfigCache = board["batteryConfig"] as? Map<String, Any?>
            }
            refreshNotification(force = true)
            emitState()
        }
    }

    private fun loadBatteryConfig(config: SessionConfig?) {
        val appBoardId = config?.appBoardId
        if (appBoardId == null) {
            batteryConfigCache = null
            return
        }
        batteryConfigCache = try {
            val board = kotlinx.coroutines.runBlocking {
                val repo = AppDataRepository.get(service.applicationContext)
                repo.getBoard(appBoardId)
            }
            board?.get("batteryConfig") as? Map<String, Any?>
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Failed to load battery config: ${e.message}")
            RecordingStorageFailure.reportRead("board_battery_config_read", e)
            return
        }
    }

    private fun evaluateAlerts(t: RefloatTelemetry, batteryPercent: Double?): List<Map<String, Any?>> =
        alertCoordinator.evaluate(t, batteryPercent) { name, properties ->
            val batteryProperties = if (name == "battery_alert_fired") properties + mapOf("battery_config_loaded" to (batteryConfigCache != null)) else properties
            recordLocalDiagnostic(name, boardConfig, "alert", batteryProperties)
        }

    fun applyLiveHistoryLimitMinutes(minutes: Int) {
        telemetryPipeline.setLiveHistoryLimitMinutes(minutes)
        locationTracker.pruneRecentLocations(System.currentTimeMillis())
    }

    private fun refreshLiveHistoryLimit() {
        val settings = kotlinx.coroutines.runBlocking {
            AppDataRepository.get(service.applicationContext).getTypedSettings()
        }
        applyTelemetrySettings(settings)
    }

    suspend fun loadTelemetrySettings(context: Context) {
        val settings = AppDataRepository.get(context).getTypedSettings()
        withContext(Dispatchers.Main.immediate) { applyTelemetrySettings(settings) }
    }

    private fun applyTelemetrySettings(settings: AppSettings) {
        lastAppliedSettings = settings
        applyTelemetryPipelineSettings(settings)
        recordingCoordinator.applySettings(settings)
        socWindow.windowMs = settings.socEstimateWindowSeconds * 1000L
        connectionSoundsEnabled = settings.connectionSoundsEnabled
        alertCoordinator.distanceUnit = settings.distanceUnit
        alertCoordinator.temperatureUnit = settings.temperatureUnit
        alertFeedback.setSoundSettings(settings)
        weatherAlerts.settings = WeatherAlertSettings.of(
            settings.weatherRainAlertLevel,
            settings.weatherWindAlertLevel,
        )
        val coordinator = VescFaultCoordinator.get(service.applicationContext)
        val collectionWasEnabled = coordinator.collectionEnabled
        coordinator.collectionEnabled = settings.vescFaultCollectionEnabled
        VescFaultCaptureCoordinator.get(service.applicationContext)
            .setCollectionEnabled(settings.vescFaultCollectionEnabled)
        if (!collectionWasEnabled && settings.vescFaultCollectionEnabled) {
            liveFaultCode = FAULT_CODE_UNKNOWN
            lastFaultDispatchAtMs = 0L
        }
        val warningsWereEnabled = boardWarningsEnabled
        boardWarningsEnabled = settings.boardWarningsEnabled
        if (!warningsWereEnabled && boardWarningsEnabled) {
            scheduler.post {
                if (engine.linkIntegrity != LinkIntegrity.Trusted) return@post
                val values = boardConfigValues
                if (values != null && values.freshness == BoardConfigFreshness.FRESH) {
                    evaluateConfigSafety(values)
                } else {
                    boardConfigReadScheduled = false
                    scheduleBoardConfigRead()
                }
            }
        }
        configuredPollIntervalMs = pollIntervalMsForHz(settings.telemetryPollRateHz)
        engine.setPollIntervalMs(effectivePollIntervalMs())
        scheduler.post {
            watchMirror.applySettings(
                settings.toWatchSettings(),
                pollIntervalMsForHz(settings.wearPushRateHz),
                settings.wearAutoLaunchOnConnect,
            )
        }
        boardMoveStrengthPercent = settings.boardMoveStrengthPercent
        val autoCloseDelayChanged = autoCloseDelayMinutes != settings.autoCloseDelayMinutes
        autoCloseEnabled = settings.autoCloseEnabled
        autoCloseDelayMinutes = settings.autoCloseDelayMinutes
        scheduler.post {
            if (autoCloseDelayChanged) {
                autoCloseHandle?.cancel()
                autoCloseHandle = null
            }
            rescheduleAutoClose()
        }
    }

    private fun effectivePollIntervalMs(): Long =
        if (idlePauseDetector.isPaused && !(appVisible && imuSeriesFocused)) {
            maxOf(IDLE_PAUSE_POLL_INTERVAL_MS, configuredPollIntervalMs)
        } else configuredPollIntervalMs

    private fun updateIdlePause(capture: TelemetryCapture) {
        if (!recordingCoordinator.telemetryRecordingEnabled) {
            if (idlePauseDetector.isPaused) {
                resetIdlePause()
                emitState()
            }
            return
        }
        val transition = idlePauseDetector.onSample(
            state = capture.state,
        ) ?: return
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

private const val CONFIG_SAFETY_READ_DELAY_MS = 400L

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
