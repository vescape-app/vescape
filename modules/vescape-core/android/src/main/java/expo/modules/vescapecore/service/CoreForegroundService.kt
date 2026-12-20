package expo.modules.vescapecore.service

import app.vescape.core.connection.BoardLinkConfigKind
import expo.modules.vescapecore.accessory.AccessorySessionManager
import expo.modules.vescapecore.externalbattery.ExternalBatterySessionManager
import expo.modules.vescapecore.alerts.AlertFeedback
import expo.modules.vescapecore.connection.BoardSessionController
import expo.modules.vescapecore.connection.SESSION_ENDED_ERROR_CODE
import expo.modules.vescapecore.connection.SESSION_ENDED_ERROR_MESSAGE
import expo.modules.vescapecore.weather.WeatherAlertLine
import app.vescape.core.protocol.BoardTransport
import expo.modules.vescapecore.replay.ReplayRecording
import expo.modules.vescapecore.replay.SimulatedBoard
import expo.modules.vescapecore.notification.NotificationController
import expo.modules.vescapecore.config.BoardConfigRevisionSource
import expo.modules.vescapecore.config.BoardConfigValues
import expo.modules.vescapecore.config.PendingConfigRead
import expo.modules.vescapecore.config.PendingConfigWrite
import expo.modules.vescapecore.config.RefloatConfigErrorCode
import expo.modules.vescapecore.alerts.alertSoundMaps

import android.annotation.SuppressLint
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import expo.modules.vescapecore.recording.RecordingCoordinator
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.recording.RecordingStorageFailureKind
import expo.modules.vescapecore.recording.recordingFailureState
import expo.modules.vescapecore.liveStateWithStorageFailure
import app.vescape.core.location.LocationSnapshot
import expo.modules.vescapecore.location.GpsPowerMode
import app.vescape.core.runtime.LinkIntegrity
import expo.modules.vescapecore.telemetry.AccessoryPersistence
import expo.modules.vescapecore.watch.WatchSettingsPusher
import expo.modules.vescapecore.watch.toWatchSettings
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.DEFAULT_LIVE_HISTORY_LIMIT_MINUTES
import expo.modules.vescapecore.telemetry.MAX_LIVE_HISTORY_LIMIT_MINUTES
import expo.modules.vescapecore.telemetry.MIN_LIVE_HISTORY_LIMIT_MINUTES
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.telemetry.TelemetryRepository
import expo.modules.vescapecore.watch.WatchLightsSwitch
import expo.modules.vescapecore.watch.WatchMirrorWakeLevel
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong
import io.sentry.Sentry
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.isVirtualBoardId

internal const val VESC_SESSION_TAG = "VescSession"
internal const val ACTION_START_SESSION = "expo.modules.vescapecore.ACTION_START_SESSION"
private const val ACTION_STOP_SESSION = "expo.modules.vescapecore.ACTION_STOP_SESSION"
internal const val ACTION_EXIT_FROM_NOTIFICATION = "expo.modules.vescapecore.ACTION_EXIT_FROM_NOTIFICATION"
internal const val ACTION_CONNECT_FROM_NOTIFICATION = "expo.modules.vescapecore.ACTION_CONNECT_FROM_NOTIFICATION"
internal const val ACTION_DISCONNECT_FROM_NOTIFICATION = "expo.modules.vescapecore.ACTION_DISCONNECT_FROM_NOTIFICATION"
internal const val ACTION_START_GPS_MONITORING = "expo.modules.vescapecore.ACTION_START_GPS_MONITORING"
private const val ACTION_STOP_GPS_MONITORING = "expo.modules.vescapecore.ACTION_STOP_GPS_MONITORING"
internal const val ACTION_START_RIDE_TOGETHER_OBSERVE = "expo.modules.vescapecore.ACTION_START_RIDE_TOGETHER_OBSERVE"
internal const val ACTION_AUTO_CONNECT_SELECTED_BOARD = "expo.modules.vescapecore.ACTION_AUTO_CONNECT_SELECTED_BOARD"
internal const val ACTION_AUTO_CONNECT_ACCESSORIES = "expo.modules.vescapecore.ACTION_AUTO_CONNECT_ACCESSORIES"
internal const val ACTION_COMPANION_DEVICE_APPEARED = "expo.modules.vescapecore.ACTION_COMPANION_DEVICE_APPEARED"
internal const val EXTRA_COMPANION_ADDRESS = "expo.modules.vescapecore.EXTRA_COMPANION_ADDRESS"

internal data class SessionConfig(
    val appBoardId: String?,
    val deviceId: String?,
    val deviceName: String,
    val transport: BoardTransport?,
    val linkVersion: Int? = null,
    val hasBms: Boolean? = null,
    val vescFirmwareVersion: String? = null,
    val refloatVersion: String? = null,
    val refloatBaseVersion: String? = null,
    val pollIntervalMs: Long,
    val recordingEnabled: Boolean,
    val autoReconnect: Boolean = false,
    val linkAttemptId: Long? = null,
    val replay: ReplaySpec? = null,
)

internal fun SessionConfig.virtualBoardId(): String? = deviceId?.takeIf { replay == null && isVirtualBoardId(it) }

/**
 * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `ReplaySpec`
 */
internal data class ReplaySpec(
    val recording: ReplayRecording,
    val warmupMs: Long,
    val loop: Boolean,
)

internal data class PendingStart(
    val boardConfig: SessionConfig,
    val onSuccess: () -> Unit,
    val onError: (String, String) -> Unit,
)

internal data class PendingStop(val onSuccess: () -> Unit)

@SuppressLint("MissingPermission")
class CoreForegroundService : Service() {
    companion object {
        @Volatile var emitEvent: ((String, Map<String, Any?>) -> Unit)? = null

        @Volatile var liveStateChanged: (() -> Unit)? = null

        @Volatile var freshConfigPersisted: ((String, BoardLinkConfigKind, Long) -> Unit)? = null

        @Volatile var linkConfigUnavailable: ((String, BoardLinkConfigKind, Long, String, String) -> Unit)? = null

        @Volatile var linkSessionEnded: ((Long, String, String) -> Unit)? = null

        @Volatile
        private var instance: CoreForegroundService? = null

        private fun onMain(block: () -> Unit) {
            if (Looper.myLooper() == Looper.getMainLooper()) block() else Handler(Looper.getMainLooper()).post(block)
        }

        /**
         * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `onMainSync`
         */
        internal fun <T> onMainSync(block: () -> T): T {
            if (Looper.myLooper() == Looper.getMainLooper()) return block()
            val task = FutureTask(block)
            Handler(Looper.getMainLooper()).post(task)
            return try {
                task.get()
            } catch (e: ExecutionException) {
                throw e.cause ?: e
            }
        }
        internal var pendingStart: PendingStart? = null
        internal var pendingStop: PendingStop? = null
        internal var pendingGpsStart = false
        @Volatile internal var pendingRideTogetherUrl: String? = null
        @Volatile internal var lookAroundRequested = false

        /**
         * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `appVisible`
         */
        internal var appVisible = false
        private val appDataExceptionHandler = CoroutineExceptionHandler { _, error ->
            Sentry.captureException(error) { scope ->
                scope.setTag("native.operation", "app_data_coroutine")
            }
        }
        internal val appDataScope = CoroutineScope(SupervisorJob() + Dispatchers.IO + appDataExceptionHandler)

        @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
        internal val configPersistenceDispatcher = Dispatchers.IO.limitedParallelism(1)
        private val alertRulesGeneration = AtomicLong(0)
        private val alertRulesReloadMutex = Mutex()

        internal val warningWriteDispatcher =
            Executors.newSingleThreadExecutor { runnable -> Thread(runnable, "vesc-warning-writes") }
                .asCoroutineDispatcher()

        private val pendingLock = Any()

        internal fun claimPendingStart(): PendingStart? = synchronized(pendingLock) {
            pendingStart.also { pendingStart = null }
        }

        internal fun claimPendingStop(): PendingStop? = synchronized(pendingLock) {
            pendingStop.also { pendingStop = null }
        }

        internal fun claimPendingGpsStart(): Boolean = synchronized(pendingLock) {
            pendingGpsStart.also { pendingGpsStart = false }
        }

        internal fun claimPendingRideTogetherUrl(): String? = synchronized(pendingLock) {
            pendingRideTogetherUrl.also { pendingRideTogetherUrl = null }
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
                synchronized(pendingLock) {
                    replaced = pendingStart
                    pendingStart = next
                }
            }
            if (!result.started) {
                synchronized(pendingLock) {
                    if (pendingStart === next) pendingStart = null
                }
                replaced?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
                onError(result.errorCode(), result.errorMessage("Board session service start skipped"))
                return
            }
            replaced?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
            onMain { instance?.controller?.consumePendingStart() }
        }

        fun stopBoardSession(context: Context, onSuccess: () -> Unit = {}) {
            val service = instance
            if (service == null) {
                pendingStop = null
                claimPendingStart()?.onError(SESSION_ENDED_ERROR_CODE, SESSION_ENDED_ERROR_MESSAGE)
                onSuccess()
                return
            }
            pendingStop = PendingStop(onSuccess)
            val intent = Intent(context, CoreForegroundService::class.java).apply {
                action = ACTION_STOP_SESSION
            }
            context.startService(intent)
            onMain { instance?.controller?.consumePendingStop() }
        }

        fun exitApp(context: Context) {
            val controller = instance?.controller
            if (controller == null) {
                NotificationController.closeAppTask(context.applicationContext)
            } else {
                onMain { controller.exitFromNotification() }
            }
        }

        fun onCompanionDeviceAppeared(context: Context, address: String) {
            CoreForegroundServiceLauncher.onCompanionDeviceAppeared(context, address).logIfSkipped(
                "Companion service start skipped",
            )
        }

        fun autoConnectSelectedBoard(context: Context) {
            if (BoardProbeAutoStartGate.active) {
                android.util.Log.i(VESC_SESSION_TAG, "Auto-connect skipped: Board Probe active")
                return
            }
            appDataScope.launch {
                val appContext = context.applicationContext
                val repository = AppDataRepository.get(appContext)
                val settings = repository.getTypedSettings()
                if (ManualDisconnectAutoStartGate.isSuppressed(appContext, settings.selectedBoardId)) {
                    android.util.Log.i(VESC_SESSION_TAG, "Auto-connect service start skipped: manual disconnect")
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
                onMain { instance?.controller?.autoConnectSelectedBoard() }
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
                    android.util.Log.w(VESC_SESSION_TAG, "Accessory auto-connect read failed: ${e.message}")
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
                val service = instance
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

        fun getBoardConfigValues(): Map<String, Any?>? = onMainSync { instance?.controller?.boardConfigValuesMap() }

        internal fun currentBoardConfigValues(): BoardConfigValues? = onMainSync { instance?.controller?.currentBoardConfigValues() }

        fun getMotorConfigValues(): Map<String, Any?>? = onMainSync { instance?.controller?.motorConfigValuesMap() }

        fun readVescFaultLog(
            boardId: String,
            onSuccess: (String) -> Unit,
            onError: (String, String) -> Unit,
        ) {
            val service = instance
            if (service == null) {
                onError("VESC_FAULT_LOG_BOARD_NOT_CONNECTED", "Matching Board must be connected")
                return
            }
            onMain { service.controller.readVescFaultLog(boardId, onSuccess, onError) }
        }

        internal fun replayPlayback(): SimulatedBoard? = instance?.controller?.replayPlayback

        fun setRemoteTilt(value: Int): Boolean = onMainSync { instance?.controller?.setRemoteTilt(value) ?: false }

        fun lockRemoteTilt(value: Int): Boolean = onMainSync { instance?.controller?.lockRemoteTilt(value) ?: false }

        fun releaseRemoteTilt(value: Int, durationMs: Long): Boolean =
            onMainSync { instance?.controller?.releaseRemoteTilt(value, durationMs) ?: false }

        fun stopRemoteTilt(): Boolean = onMainSync { instance?.controller?.stopRemoteTilt() ?: false }

        fun setBoardLights(enabled: Boolean, headlightsEnabled: Boolean): Boolean =
            onMainSync { instance?.controller?.setBoardLights(enabled, headlightsEnabled) ?: false }

        fun lightsEventBody(): Map<String, Any?> =
            onMainSync { instance?.controller?.lightsEventBody() } ?: mapOf("enabled" to null, "headlightsEnabled" to null)

        fun startBoardMove(input: Int): Boolean = onMainSync { instance?.controller?.startBoardMove(input) ?: false }

        fun stopBoardMove(): Boolean = onMainSync { instance?.controller?.stopBoardMove() ?: false }

        fun watchMove(direction: Int) {
            onMain { instance?.controller?.watchMove(direction) }
        }

        internal fun watchLights(switch: WatchLightsSwitch, on: Boolean) {
            onMain { instance?.controller?.watchLights(switch, on) }
        }

        fun watchTiltLock(value: Int) {
            onMain { instance?.controller?.watchTiltLock(value) }
        }

        fun watchTiltCancel() {
            onMain { instance?.controller?.watchTiltCancel() }
        }

        internal fun watchMirrorWakeLevel(level: WatchMirrorWakeLevel) {
            onMain { instance?.controller?.watchMirrorWakeLevel(level) }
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
                val service = instance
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
                val service = instance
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

        fun setAppVisible(@Suppress("UNUSED_PARAMETER") context: Context, visible: Boolean) {
            appVisible = visible
            onMain { instance?.controller?.appVisible = visible }
        }

        fun startGpsMonitoring(context: Context) {
            val result = CoreForegroundServiceLauncher.startGpsMonitoring(context) {
                pendingGpsStart = true
            }
            if (!result.started) {
                pendingGpsStart = false
                result.logIfSkipped("GPS service start skipped")
            }
        }

        fun stopGpsMonitoring(context: Context) {
            pendingGpsStart = false
            if (instance == null) return
            val intent = Intent(context, CoreForegroundService::class.java).apply {
                action = ACTION_STOP_GPS_MONITORING
            }
            context.startService(intent)
        }

        fun startRideTogetherObserve(context: Context, url: String) {
            val result = CoreForegroundServiceLauncher.startRideTogetherObserve(context) {
                pendingRideTogetherUrl = url
            }
            if (!result.started) {
                pendingRideTogetherUrl = null
                result.logIfSkipped("Ride Together observe service start skipped")
                return
            }
            onMain { instance?.controller?.consumePendingRideTogetherObserve() }
        }

        fun stopRideTogetherObserve() {
            pendingRideTogetherUrl = null
            onMain { instance?.controller?.stopRideTogetherObserve() }
        }

        fun resyncRideTogether() {
            onMain { instance?.controller?.resyncRideTogether() }
        }

        fun replayRideTogetherEvent(name: String) {
            onMain { instance?.controller?.replayRideTogetherEvent(name) }
        }

        fun sendRideTogetherSignal(kind: String) {
            onMain { instance?.controller?.sendRideTogetherSignal(kind) }
        }

        fun clearRideTogetherSignal() {
            onMain { instance?.controller?.clearRideTogetherSignal() }
        }

        fun sendRideTogetherHazard(kind: String) {
            onMain { instance?.controller?.sendRideTogetherHazard(kind) }
        }

        fun clearRideTogetherHazard() {
            onMain { instance?.controller?.clearRideTogetherHazard() }
        }

        fun setPublicRide(on: Boolean, until: Long?) {
            onMain { instance?.controller?.setPublicRide(on, until) }
        }

        fun setPublicRideVisibility(visibility: String) {
            onMain { instance?.controller?.setPublicRideVisibility(visibility) }
        }

        fun setManualPublicRideSharing(enabled: Boolean) {
            onMain { instance?.controller?.setManualPublicRideSharing(enabled) }
        }

        fun watchPublicRiders() {
            lookAroundRequested = true
            onMain { instance?.controller?.watchPublicRiders() }
        }

        fun stopWatchingPublicRiders() {
            lookAroundRequested = false
            onMain { instance?.controller?.stopWatchingPublicRiders() }
        }

        fun setTelemetryRecordingEnabled(context: Context, enabled: Boolean) {
            onMainSync {
                val controller = instance?.controller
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
            onMain { instance?.controller?.setBmsSeriesFocused(focused) }
        }

        fun setFocusedSeriesMetrics(metrics: List<String>) {
            onMain { instance?.controller?.setFocusedSeriesMetrics(metrics) }
        }

        fun setLiveSeriesMetrics(metrics: List<String>) {
            onMain { instance?.controller?.setLiveSeriesMetrics(metrics) }
        }

        fun recentTelemetry(): List<Map<String, Any?>> = onMainSync { instance?.controller?.recentTelemetry().orEmpty() }

        fun setLiveHistoryLimit(limit: Number?) {
            val minutes = (limit?.toInt() ?: DEFAULT_LIVE_HISTORY_LIMIT_MINUTES)
                .coerceIn(MIN_LIVE_HISTORY_LIMIT_MINUTES, MAX_LIVE_HISTORY_LIMIT_MINUTES)
            onMain { instance?.controller?.applyLiveHistoryLimitMinutes(minutes) }
        }

        fun reloadTelemetrySettings(context: Context) {
            appDataScope.launch {
                val controller = instance?.controller
                if (controller != null) {
                    controller.loadTelemetrySettings(context.applicationContext)
                } else {
                    val settings = AppDataRepository.get(context.applicationContext).getTypedSettings()
                    WatchSettingsPusher.get(context.applicationContext, appDataScope).push(settings.toWatchSettings())
                }
            }
        }

        fun reloadAlertRules(context: Context) {
            val generation = alertRulesGeneration.incrementAndGet()
            appDataScope.launch {
                alertRulesReloadMutex.withLock {
                    instance?.controller?.loadAlertRules(context.applicationContext, generation)
                }
            }
        }

        internal fun isLatestAlertRulesGeneration(generation: Long): Boolean =
            alertRulesGeneration.get() == generation

        internal fun legalModeEnableError(boardId: String): Pair<String, String>? {
            val controller = instance?.controller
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
                instance?.controller?.loadPrivacyZones(appContext)
            }
        }

        fun reloadRideTogetherTarget(context: Context) {
            appDataScope.launch {
                instance?.controller?.loadRideTogetherTarget(context.applicationContext)
            }
        }

        fun reloadBoardData() {
            appDataScope.launch {
                instance?.controller?.reloadBoardDataForActiveBoard()
            }
        }

        fun previewAlertSound(context: Context, spec: String) {
            val controller = instance?.controller
            if (controller != null) return onMain { controller.previewAlertSound(spec) }
            AlertFeedback.preview(context, spec, kotlinx.coroutines.runBlocking { AppDataRepository.get(context).getTypedSettings().audioSource })
        }

        internal fun previewWeatherAlert(context: Context, line: WeatherAlertLine) {
            val controller = instance?.controller
            if (controller != null) return onMain { controller.previewWeatherAlert(line) }
            AlertFeedback.previewVoice(context, line.voiceAnnouncement(), kotlinx.coroutines.runBlocking { AppDataRepository.get(context).getTypedSettings().audioSource })
        }

        fun playPackSound(context: Context, pack: String, slot: String) {
            AlertFeedback.previewPackSound(context, pack, slot, kotlinx.coroutines.runBlocking { AppDataRepository.get(context).getTypedSettings().audioSource })
        }

        fun alertSoundPresets(): List<Map<String, Any>> = alertSoundMaps()

        fun currentLiveState(context: Context, includeRecent: Boolean = true): Map<String, Any?> {
            RecordingStorageFailure.initialize(context.applicationContext)
            val repository = AppDataRepository.get(context.applicationContext)
            val controller = instance?.controller ?: return idleState(repository)
            val settings = kotlinx.coroutines.runBlocking { repository.getTypedSettings() }
            return onMainSync { controller.liveStateMap(settings, includeRecent) }
        }

        fun storageUnavailableLiveState(): Map<String, Any?> =
            liveStateWithStorageFailure(
                onMainSync { instance?.controller?.liveStateMapWithoutStorage() } ?: idleState(null),
                RecordingStorageFailure.value() ?: RecordingStorageFailureKind.StorageUnavailable,
            )

        fun currentRemoteTiltState(): Map<String, Any?>? = onMainSync { instance?.controller?.remoteTiltState() }

        fun currentGroundClearanceTilt(): Map<String, Any?> =
            onMainSync { instance?.controller?.groundClearanceTiltState() }
                ?: mapOf("bound" to false, "driving" to false, "release" to null)

        fun currentRiderPosition(): LocationSnapshot? = onMainSync { instance?.controller?.riderPosition() }

        private fun idleState(repository: AppDataRepository?): Map<String, Any?> {
            val settings = repository?.let { kotlinx.coroutines.runBlocking { it.getTypedSettings() } }
            return mapOf(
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
                    "phase" to if (pendingGpsStart) "starting" else "idle",
                    "mode" to GpsPowerMode.Off.slug,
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
    }

    internal lateinit var controller: BoardSessionController
        private set

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        RecordingStorageFailure.initialize(applicationContext)
        controller = BoardSessionController(this)
        instance = this
        controller.onCreate()
        controller.appVisible = appVisible
        ExternalBatterySessionManager.load(applicationContext)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START_SESSION -> controller.consumePendingStart()
            ACTION_STOP_SESSION -> controller.consumePendingStop()
            ACTION_EXIT_FROM_NOTIFICATION -> controller.exitFromNotification()
            ACTION_CONNECT_FROM_NOTIFICATION -> controller.connectSelectedBoardFromNotification()
            ACTION_DISCONNECT_FROM_NOTIFICATION -> controller.disconnectFromNotification()
            ACTION_START_GPS_MONITORING -> controller.consumePendingGpsStart()
            ACTION_STOP_GPS_MONITORING -> controller.stopGpsMonitoring()
            ACTION_START_RIDE_TOGETHER_OBSERVE -> controller.consumePendingRideTogetherObserve()
            ACTION_AUTO_CONNECT_SELECTED_BOARD -> {
                controller.promoteConnectedDeviceForeground()
                controller.autoConnectSelectedBoard()
            }
            ACTION_AUTO_CONNECT_ACCESSORIES -> {
                controller.promoteConnectedDeviceForeground()
                AccessorySessionManager.start(applicationContext)
            }
            ACTION_COMPANION_DEVICE_APPEARED -> {
                controller.promoteConnectedDeviceForeground()
                intent.getStringExtra(EXTRA_COMPANION_ADDRESS)?.let(controller::connectCompanionDevice)
                    ?: controller.stopIfIdle()
            }
            else -> controller.stopIfIdle()
        }
        return if (controller.isStopping) START_NOT_STICKY else START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        controller.exitFromNotification()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        AccessorySessionManager.stopAll()
        controller.onServiceDestroy()
        instance = null
        super.onDestroy()
    }
}
