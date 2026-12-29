package expo.modules.vescapecore.service

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.util.Log
import app.vescape.core.connection.BoardLinkConfigKind
import app.vescape.core.location.LocationSnapshot
import app.vescape.core.power.BoardPowerOffOutcome
import app.vescape.core.runtime.LinkIntegrity
import expo.modules.vescapecore.alerts.AlertFeedback
import expo.modules.vescapecore.alerts.alertSoundMaps
import app.vescape.core.config.BoardConfigRevisionSource
import app.vescape.core.config.BoardConfigValues
import expo.modules.vescapecore.config.PendingConfigRead
import expo.modules.vescapecore.config.PendingConfigWrite
import app.vescape.core.config.RefloatConfigErrorCode
import expo.modules.vescapecore.connection.BoardSessionController
import expo.modules.vescapecore.connection.SESSION_ENDED_ERROR_CODE
import expo.modules.vescapecore.connection.SESSION_ENDED_ERROR_MESSAGE
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.liveStateWithStorageFailure
import expo.modules.vescapecore.location.GpsPowerMode
import expo.modules.vescapecore.notification.NotificationController
import expo.modules.vescapecore.recording.RecordingCoordinator
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.recording.RecordingStorageFailureKind
import expo.modules.vescapecore.recording.recordingFailureState
import expo.modules.vescapecore.replay.SimulatedBoard
import expo.modules.vescapecore.telemetry.AccessoryPersistence
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.DEFAULT_LIVE_HISTORY_LIMIT_MINUTES
import expo.modules.vescapecore.telemetry.MAX_LIVE_HISTORY_LIMIT_MINUTES
import expo.modules.vescapecore.telemetry.MIN_LIVE_HISTORY_LIMIT_MINUTES
import expo.modules.vescapecore.telemetry.TelemetryRepository
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.isVirtualBoardId
import expo.modules.vescapecore.watch.WatchLightsSwitch
import expo.modules.vescapecore.watch.WatchMirrorWakeLevel
import expo.modules.vescapecore.watch.WatchSettingsPusher
import expo.modules.vescapecore.watch.toWatchSettings
import expo.modules.vescapecore.weather.WeatherAlertLine
import io.sentry.Sentry
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.atomic.AtomicLong

/**
 * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `shared`
 */
object BoardSessionHost {
    @Volatile var emitEvent: ((String, Map<String, Any?>) -> Unit)? = null
    @Volatile var liveStateChanged: (() -> Unit)? = null
    @Volatile var freshConfigPersisted: ((String, BoardLinkConfigKind, Long) -> Unit)? = null
    @Volatile var linkConfigUnavailable: ((String, BoardLinkConfigKind, Long, String, String) -> Unit)? = null
    @Volatile var linkSessionEnded: ((Long, String, String) -> Unit)? = null

    @Volatile
    private var activeService: CoreForegroundService? = null

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `appVisible`
     */
    @Volatile
    internal var appVisible: Boolean = false

    @Volatile
    private var gpsMonitoringWanted: Boolean = false

    @Volatile
    internal var cachedSettings: AppSettings? = null

    internal val pending = PendingServiceCommands()

    private val appDataExceptionHandler = CoroutineExceptionHandler { _, error ->
        Sentry.captureException(error) { scope ->
            scope.setTag("native.operation", "app_data_coroutine")
        }
    }
    internal val appDataScope = CoroutineScope(SupervisorJob() + Dispatchers.IO + appDataExceptionHandler)

    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    internal val configPersistenceDispatcher = Dispatchers.IO.limitedParallelism(1)

    internal val warningWriteDispatcher =
        Executors.newSingleThreadExecutor { runnable -> Thread(runnable, "vesc-warning-writes") }
            .asCoroutineDispatcher()

    private val alertRulesGeneration = AtomicLong(0)
    private val alertRulesReloadMutex = Mutex()

    private val mainHandler = Handler(Looper.getMainLooper())

    internal fun attach(service: CoreForegroundService) {
        activeService = service
        service.controller.appVisible = appVisible
    }

    internal fun detach(service: CoreForegroundService) {
        if (activeService === service) activeService = null
    }

    private fun onMain(block: () -> Unit) {
        if (Looper.myLooper() == Looper.getMainLooper()) block() else mainHandler.post(block)
    }

    /**
     * @parity /modules/vescape-core/ios/runtime/MainThread.swift `onMainSync`
     */
    internal fun <T> onMainSync(block: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        val task = FutureTask(block)
        mainHandler.post(task)
        return try {
            task.get()
        } catch (e: ExecutionException) {
            throw e.cause ?: e
        }
    }

    internal fun startBoardSession(
        context: Context,
        boardConfig: SessionConfig,
        onSuccess: () -> Unit,
        onError: (String, String) -> Unit,
    ) {
        val virtualBoard = boardConfig.virtualBoardId() != null && VirtualBoards.settings(context).available
        val next = PendingStart(boardConfig, onSuccess, onError)
        var replaced: PendingStart? = null
        val result = CoreForegroundServiceLauncher.startBoardSession(context, virtualBoard) {
            replaced = pending.replacePendingStart(next)
        }
        if (!result.started) {
            pending.clearPendingStartIfSame(next)
            replaced?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
            onError(result.errorCode(), result.errorMessage("Board session service start skipped"))
            return
        }
        replaced?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
        onMain { activeService?.controller?.consumePendingStart() }
    }

    fun stopBoardSession(context: Context, onSuccess: () -> Unit = {}) {
        val service = activeService
        if (service == null) {
            pending.setPendingStop(null)
            pending.claimPendingStart()?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
            onSuccess()
            return
        }
        pending.setPendingStop(PendingStop(onSuccess))
        val intent = Intent(context, CoreForegroundService::class.java).apply {
            action = ACTION_STOP_SESSION
        }
        context.startService(intent)
        onMain { activeService?.controller?.consumePendingStop() }
    }

    fun exitApp(context: Context) {
        val controller = activeService?.controller
        if (controller == null) {
            NotificationController.closeAppTask(context.applicationContext)
        } else {
            onMain { controller.exitFromNotification() }
        }
    }

    fun onCompanionDeviceAppeared(context: Context, address: String) {
        if (CompanionRestartGate.isSuppressed(context.applicationContext)) {
            Log.i(VESC_SESSION_TAG, "Companion service start skipped: manual exit")
            return
        }
        CoreForegroundServiceLauncher.onCompanionDeviceAppeared(context, address).logIfSkipped(
            "Companion service start skipped",
        )
    }

    fun autoConnectSelectedBoard(context: Context) {
        if (BoardProbeAutoStartGate.active) {
            Log.i(VESC_SESSION_TAG, "Auto-connect skipped: Board Probe active")
            return
        }
        appDataScope.launch {
            val appContext = context.applicationContext
            val repository = AppDataRepository.get(appContext)
            val settings = repository.getTypedSettings()
            cachedSettings = settings
            if (ManualDisconnectAutoStartGate.isSuppressed(appContext, settings.selectedBoardId)) {
                Log.i(VESC_SESSION_TAG, "Auto-connect service start skipped: manual disconnect")
                return@launch
            }
            if (CompanionRestartGate.isSuppressed(appContext)) {
                Log.i(VESC_SESSION_TAG, "Auto-connect service start skipped: manual exit")
                return@launch
            }
            val virtualBoard = settings.autoConnect && VirtualBoards.settings(appContext).available &&
                settings.selectedBoardId?.let { boardId ->
                    val board = repository.getBoard(boardId)
                    val link = board?.get("link") as? Map<*, *>
                    isVirtualBoardId(link?.get("bleId") as? String)
                } == true
            val result = CoreForegroundServiceLauncher.autoConnectSelectedBoard(
                context = appContext,
                autoConnectEnabled = settings.autoConnect,
                selectedBoardId = settings.selectedBoardId,
                virtualBoard = virtualBoard,
            )
            if (!result.started) {
                result.logIfSkipped("Auto-connect service start skipped")
                return@launch
            }
            onMain { activeService?.controller?.autoConnectSelectedBoard() }
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/VescapeLaunchSubscriber.swift
     */
    fun autoConnectAccessories(context: Context) {
        val app = context.applicationContext
        appDataScope.launch {
            val enrolled = try {
                AccessoryPersistence(VescapeDatabase.get(app).vescapeDao()).getAccessories()
            } catch (e: Exception) {
                Log.w(VESC_SESSION_TAG, "Accessory auto-connect read failed: ${e.message}")
                return@launch
            }
            if (enrolled.isEmpty()) return@launch
            CoreForegroundServiceLauncher.autoConnectAccessories(app)
                .logIfSkipped("Accessory session service start skipped")
        }
    }

    fun refreshBoardConfigValues(
        onSuccess: (Map<String, Any?>) -> Unit,
        onError: (String, String) -> Unit,
    ) {
        onMain {
            val service = activeService
            if (service == null) {
                onError(
                    RefloatConfigErrorCode.BOARD_NOT_CONNECTED.name,
                    "Board must be connected before reading Refloat config",
                )
                return@onMain
            }
            service.controller.consumeConfigRead(PendingConfigRead(onSuccess, onError))
        }
    }

    fun getBoardConfigValues(): Map<String, Any?>? = onMainSync { activeService?.controller?.boardConfigValuesMap() }

    internal fun currentBoardConfigValues(): BoardConfigValues? =
        onMainSync { activeService?.controller?.currentBoardConfigValues() }

    fun getMotorConfigValues(): Map<String, Any?>? = onMainSync { activeService?.controller?.motorConfigValuesMap() }

    fun readVescFaultLog(
        boardId: String,
        onSuccess: (String) -> Unit,
        onError: (String, String) -> Unit,
    ) {
        onMain {
            val service = activeService
            if (service == null) {
                onError("VESC_FAULT_LOG_BOARD_NOT_CONNECTED", "Matching Board must be connected")
                return@onMain
            }
            service.controller.readVescFaultLog(boardId, onSuccess, onError)
        }
    }

    internal fun replayPlayback(): SimulatedBoard? = onMainSync { activeService?.controller?.replayPlayback }

    fun setRemoteTilt(value: Int): Boolean = onMainSync { activeService?.controller?.setRemoteTilt(value) ?: false }

    fun lockRemoteTilt(value: Int): Boolean = onMainSync { activeService?.controller?.lockRemoteTilt(value) ?: false }

    fun releaseRemoteTilt(value: Int, durationMs: Long): Boolean =
        onMainSync { activeService?.controller?.releaseRemoteTilt(value, durationMs) ?: false }

    fun releaseRemoteTiltOverDistance(value: Int, distanceM: Double): Boolean =
        onMainSync { activeService?.controller?.releaseRemoteTiltOverDistance(value, distanceM) ?: false }

    fun stopRemoteTilt(): Boolean = onMainSync { activeService?.controller?.stopRemoteTilt() ?: false }

    fun setBoardLights(enabled: Boolean, headlightsEnabled: Boolean): Boolean =
        onMainSync { activeService?.controller?.setBoardLights(enabled, headlightsEnabled) ?: false }

    fun lightsEventBody(): Map<String, Any?> =
        onMainSync { activeService?.controller?.lightsEventBody() } ?: mapOf("enabled" to null, "headlightsEnabled" to null)

    fun startBoardMove(input: Int): Boolean = onMainSync { activeService?.controller?.startBoardMove(input) ?: false }

    fun stopBoardMove(): Boolean = onMainSync { activeService?.controller?.stopBoardMove() ?: false }

    fun powerOffBoard(onComplete: (BoardPowerOffOutcome) -> Unit) {
        onMain {
            val controller = activeService?.controller
            if (controller == null) {
                onComplete(BoardPowerOffOutcome.NotConnected)
            } else {
                controller.powerOffBoard(onComplete)
            }
        }
    }

    fun watchMove(direction: Int) {
        onMain { activeService?.controller?.watchMove(direction) }
    }

    internal fun watchLights(switch: WatchLightsSwitch, on: Boolean) {
        onMain { activeService?.controller?.watchLights(switch, on) }
    }

    fun watchTiltLock(value: Int) {
        onMain { activeService?.controller?.watchTiltLock(value) }
    }

    fun watchTiltCancel() {
        onMain { activeService?.controller?.watchTiltCancel() }
    }

    internal fun watchMirrorWakeLevel(level: WatchMirrorWakeLevel) {
        onMain { activeService?.controller?.watchMirrorWakeLevel(level) }
    }

    internal fun applyBoardConfigChangeset(
        boardId: String,
        changes: Map<String, Any?>,
        onSuccess: (Map<String, Any?>) -> Unit,
        onError: (String, String) -> Unit,
        source: BoardConfigRevisionSource = BoardConfigRevisionSource.APP,
        expectedSchemaHash: String? = null,
    ) {
        onMain {
            val service = activeService
            if (service == null) {
                onError(
                    RefloatConfigErrorCode.BOARD_NOT_CONNECTED.name,
                    "Board must be connected before pushing config",
                )
                return@onMain
            }
            service.controller.consumeConfigWrite(
                PendingConfigWrite.Changeset(boardId, changes, onSuccess, onError, source, expectedSchemaHash),
            )
        }
    }

    fun pushProfileToBoard(
        profileId: String,
        onSuccess: (Map<String, Any?>) -> Unit,
        onError: (String, String) -> Unit,
    ) {
        onMain {
            val service = activeService
            if (service == null) {
                onError(
                    RefloatConfigErrorCode.BOARD_NOT_CONNECTED.name,
                    "Board must be connected before pushing config",
                )
                return@onMain
            }
            service.controller.consumeConfigWrite(PendingConfigWrite.Profile(profileId, onSuccess, onError))
        }
    }

    fun setAppVisible(context: Context, visible: Boolean) {
        appVisible = visible
        onMain {
            val controller = activeService?.controller
            if (controller != null) {
                controller.appVisible = visible
            } else if (visible && gpsMonitoringWanted) {
                startGpsMonitoring(context.applicationContext)
            }
        }
    }

    fun startGpsMonitoring(context: Context) {
        gpsMonitoringWanted = true
        val result = CoreForegroundServiceLauncher.startGpsMonitoring(context) {
            pending.setPendingGpsStart(true)
        }
        if (!result.started) {
            pending.setPendingGpsStart(false)
            result.logIfSkipped("GPS service start skipped")
        }
    }

    fun stopGpsMonitoring(context: Context) {
        gpsMonitoringWanted = false
        pending.setPendingGpsStart(false)
        if (activeService == null) return
        val intent = Intent(context, CoreForegroundService::class.java).apply {
            action = ACTION_STOP_GPS_MONITORING
        }
        context.startService(intent)
    }

    fun startRideTogetherObserve(context: Context, url: String) {
        val result = CoreForegroundServiceLauncher.startRideTogetherObserve(context) {
            pending.setPendingRideTogetherUrl(url)
        }
        if (!result.started) {
            pending.setPendingRideTogetherUrl(null)
            result.logIfSkipped("Ride Together observe service start skipped")
            return
        }
        onMain { activeService?.controller?.consumePendingRideTogetherObserve() }
    }

    fun stopRideTogetherObserve() {
        pending.setPendingRideTogetherUrl(null)
        onMain { activeService?.controller?.stopRideTogetherObserve() }
    }

    fun resyncRideTogether() {
        onMain { activeService?.controller?.resyncRideTogether() }
    }

    fun replayRideTogetherEvent(name: String) {
        onMain { activeService?.controller?.replayRideTogetherEvent(name) }
    }

    fun sendRideTogetherSignal(kind: String) {
        onMain { activeService?.controller?.sendRideTogetherSignal(kind) }
    }

    fun clearRideTogetherSignal() {
        onMain { activeService?.controller?.clearRideTogetherSignal() }
    }

    fun sendRideTogetherHazard(kind: String) {
        onMain { activeService?.controller?.sendRideTogetherHazard(kind) }
    }

    fun clearRideTogetherHazard() {
        onMain { activeService?.controller?.clearRideTogetherHazard() }
    }

    fun setPublicRide(on: Boolean, until: Long?) {
        onMain { activeService?.controller?.setPublicRide(on, until) }
    }

    fun setPublicRideVisibility(visibility: String) {
        onMain { activeService?.controller?.setPublicRideVisibility(visibility) }
    }

    fun setManualPublicRideSharing(enabled: Boolean) {
        onMain { activeService?.controller?.setManualPublicRideSharing(enabled) }
    }

    fun watchPublicRiders() {
        pending.setLookAroundRequested(true)
        onMain { activeService?.controller?.watchPublicRiders() }
    }

    fun stopWatchingPublicRiders() {
        pending.setLookAroundRequested(false)
        onMain { activeService?.controller?.stopWatchingPublicRiders() }
    }

    fun setTelemetryRecordingEnabled(context: Context, enabled: Boolean) {
        onMainSync {
            val controller = activeService?.controller
            if (controller != null) {
                RecordingCoordinator.requestTelemetryRecording(enabled)
                controller.setTelemetryRecordingEnabled(enabled)
            } else if (enabled) {
                RecordingCoordinator.requestTelemetryRecording(false)
                emitEvent?.invoke("onError", mapOf("message" to "Recording requires a connected board"))
            } else {
                RecordingCoordinator.requestTelemetryRecording(false)
            }
        }
        if (!enabled && RecordingStorageFailure.value() == null) {
            TelemetryRepository.get(context.applicationContext).flushBlocking()
        }
    }

    fun setBmsSeriesFocused(focused: Boolean) {
        onMain { activeService?.controller?.setBmsSeriesFocused(focused) }
    }

    fun setFocusedSeriesMetrics(metrics: List<String>) {
        onMain { activeService?.controller?.setFocusedSeriesMetrics(metrics) }
    }

    fun setLiveSeriesMetrics(metrics: List<String>) {
        onMain { activeService?.controller?.setLiveSeriesMetrics(metrics) }
    }

    fun recentTelemetry(): List<Map<String, Any?>> =
        onMainSync { activeService?.controller?.recentTelemetry().orEmpty() }

    fun setLiveHistoryLimit(limit: Number?) {
        val minutes = (limit?.toInt() ?: DEFAULT_LIVE_HISTORY_LIMIT_MINUTES)
            .coerceIn(MIN_LIVE_HISTORY_LIMIT_MINUTES, MAX_LIVE_HISTORY_LIMIT_MINUTES)
        onMain { activeService?.controller?.applyLiveHistoryLimitMinutes(minutes) }
    }

    fun reloadTelemetrySettings(context: Context) {
        val appContext = context.applicationContext
        appDataScope.launch {
            val settings = AppDataRepository.get(appContext).getTypedSettings()
            cachedSettings = settings
            val controller = activeService?.controller
            if (controller != null) {
                onMain { activeService?.controller?.applyTelemetrySettings(settings) }
            } else {
                WatchSettingsPusher.get(appContext, appDataScope).push(settings.toWatchSettings())
            }
        }
    }

    fun reloadAlertRules(context: Context) {
        val generation = alertRulesGeneration.incrementAndGet()
        appDataScope.launch {
            alertRulesReloadMutex.withLock {
                activeService?.controller?.loadAlertRules(context.applicationContext, generation)
            }
        }
    }

    internal fun isLatestAlertRulesGeneration(generation: Long): Boolean =
        alertRulesGeneration.get() == generation

    internal fun legalModeEnableError(boardId: String): Pair<String, String>? {
        val controller = activeService?.controller
            ?: return "LEGAL_MODE_BOARD_NOT_CONNECTED" to "Matching active Board Session required"
        return onMainSync { controller.legalModeEnableError(boardId) }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `reloadPrivacyZonesIntoRecorder`
     */
    suspend fun reloadPrivacyZonesIntoRecorder(context: Context) {
        val appContext = context.applicationContext
        val zones = AppDataRepository.get(appContext).getEnabledPrivacyZoneEntities()
        TelemetryRepository.get(appContext).reloadPrivacyZones(zones)
        appDataScope.launch {
            activeService?.controller?.loadPrivacyZones(appContext)
        }
    }

    fun reloadRideTogetherTarget(context: Context) {
        appDataScope.launch {
            activeService?.controller?.loadRideTogetherTarget(context.applicationContext)
        }
    }

    fun reloadBoardData() {
        appDataScope.launch {
            activeService?.controller?.reloadBoardDataForActiveBoard()
        }
    }

    fun previewAlertSound(context: Context, spec: String) {
        val controller = activeService?.controller
        if (controller != null) return onMain { controller.previewAlertSound(spec) }
        val appCtx = context.applicationContext
        appDataScope.launch {
            val audioSource = AppDataRepository.get(appCtx).getTypedSettings().audioSource
            AlertFeedback.preview(appCtx, spec, audioSource)
        }
    }

    internal fun previewWeatherAlert(context: Context, line: WeatherAlertLine) {
        val controller = activeService?.controller
        if (controller != null) return onMain { controller.previewWeatherAlert(line) }
        val appCtx = context.applicationContext
        appDataScope.launch {
            val audioSource = AppDataRepository.get(appCtx).getTypedSettings().audioSource
            AlertFeedback.previewVoice(appCtx, line.voiceAnnouncement(), audioSource)
        }
    }

    fun playPackSound(context: Context, pack: String, slot: String) {
        val appCtx = context.applicationContext
        appDataScope.launch {
            val audioSource = AppDataRepository.get(appCtx).getTypedSettings().audioSource
            AlertFeedback.previewPackSound(appCtx, pack, slot, audioSource)
        }
    }

    fun alertSoundPresets(): List<Map<String, Any>> = alertSoundMaps()

    suspend fun currentLiveStateSuspend(context: Context, includeRecent: Boolean = true): Map<String, Any?> {
        val appCtx = context.applicationContext
        RecordingStorageFailure.initialize(appCtx)
        val settings = AppDataRepository.get(appCtx).getTypedSettings()
        cachedSettings = settings
        return liveStateSnapshot(settings, includeRecent)
    }

    fun currentLiveState(context: Context, includeRecent: Boolean = true): Map<String, Any?> {
        val appCtx = context.applicationContext
        RecordingStorageFailure.initialize(appCtx)
        val settings = if (Looper.myLooper() == Looper.getMainLooper()) {
            cachedSettings ?: AppSettings()
        } else {
            runBlocking { AppDataRepository.get(appCtx).getTypedSettings() }.also { cachedSettings = it }
        }
        return liveStateSnapshot(settings, includeRecent)
    }

    fun liveStateSnapshot(settings: AppSettings, includeRecent: Boolean = false): Map<String, Any?> =
        onMainSync {
            activeService?.controller?.liveStateMap(settings, includeRecent)
        } ?: idleState(settings)

    fun storageUnavailableLiveState(): Map<String, Any?> =
        liveStateWithStorageFailure(
            onMainSync { activeService?.controller?.liveStateMapWithoutStorage() } ?: idleState(null),
            RecordingStorageFailure.value() ?: RecordingStorageFailureKind.StorageUnavailable,
        )

    fun currentRemoteTiltState(): Map<String, Any?>? = onMainSync { activeService?.controller?.remoteTiltState() }

    fun currentGroundClearanceTilt(): Map<String, Any?> =
        onMainSync { activeService?.controller?.groundClearanceTiltState() }
            ?: mapOf("bound" to false, "driving" to false, "release" to null)

    fun currentRiderPosition(): LocationSnapshot? = onMainSync { activeService?.controller?.riderPosition() }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `virtualHeadingDeg`
     */
    fun currentVirtualHeadingDeg(): Double? = onMainSync { activeService?.controller?.currentVirtualHeadingDeg() }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `refreshVirtualWorld`
     */
    fun refreshVirtualWorld() {
        onMain { activeService?.controller?.refreshVirtualWorld() }
    }

    private fun idleState(settings: AppSettings?): Map<String, Any?> = mapOf(
        "board" to mapOf(
            "phase" to "idle",
            "selectedBoardId" to settings?.selectedBoardId,
            "connectedBoardId" to null,
            "bleId" to null,
            "name" to null,
            "connectionSeq" to 0L,
            "lastTelemetryAt" to null,
            "recentTelemetry" to emptyList<Map<String, Any?>>(),
            "error" to null,
            "autoConnect" to (settings?.autoConnect ?: false),
            "linkIntegrity" to LinkIntegrity.Unknown.wireValue,
            "remoteTilt" to null,
        ),
        "gps" to mapOf(
            // @platform-diff Android defers GPS arming to the foreground service; iOS has
            // no serviceless window, its monitor reports `starting` itself.
            "phase" to if (pending.isPendingGpsStart()) "starting" else "idle",
            "mode" to GpsPowerMode.Off.slug,
            "trailGeneration" to 0L,
            "latestFix" to null,
            "latestApproximateFix" to null,
            "latestPreciseFix" to null,
            "recentLocations" to emptyList<Map<String, Any?>>(),
            "error" to null,
        ),
        "scan" to mapOf(
            "phase" to "idle",
            "devices" to emptyList<Map<String, Any?>>(),
            "error" to null,
        ),
        "recording" to mapOf(
            "enabled" to false,
            "paused" to false,
            "activeBoardId" to null,
            "startedAt" to null,
            "failure" to RecordingStorageFailure.value()?.let(::recordingFailureState),
        ),
    )
}
