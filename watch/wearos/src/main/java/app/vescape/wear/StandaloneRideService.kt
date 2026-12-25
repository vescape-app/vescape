package app.vescape.wear

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.app.Service
import android.bluetooth.BluetoothManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import androidx.annotation.MainThread
import androidx.compose.runtime.mutableStateOf
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import app.vescape.core.connection.BoardPhase
import app.vescape.core.connection.RideDropoutGrace
import app.vescape.core.protocol.RefloatTelemetry
import app.vescape.core.standalone.StandaloneBoard
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSeverity
import expo.modules.vescapecore.protocol.VescGattClient
import expo.modules.vescapecore.reconnect.ReconnectBleScanner
import expo.modules.vescapecore.runtime.HandlerScheduler
import expo.modules.vescapecore.watch.WatchFrameBuilder
import expo.modules.vescapecore.watch.WatchSnapshot

private const val ACTION_CONNECT = "app.vescape.wear.CONNECT"
private const val ACTION_DISCONNECT = "app.vescape.wear.DISCONNECT"
private const val EXTRA_BOARD_ID = "boardId"
private const val WAKE_LOCK_TAG = "vescape:standalone-ride"
private const val LAST_BATTERY_SAVE_INTERVAL_MS = 60_000L

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchMirrorCoordinator.kt `WATCH_FRAME_AMBIENT_INTERVAL_MS`
 */
private const val RESTING_FRAME_INTERVAL_MS = 5_000L

internal data class StandaloneRide(
    val boardId: String,
    val boardName: String,
    val phase: BoardPhase,
    val recording: Boolean = false,
    val idlePaused: Boolean = false,
    val gpsStatus: WatchGpsStatus = WatchGpsStatus.OFF,
)

@MainThread
internal object StandaloneRideState {
    val ride = mutableStateOf<StandaloneRide?>(null)
    val failure = mutableStateOf<String?>(null)
}

internal fun mirrorStatusFor(phase: BoardPhase): MirrorStatus = when (phase) {
    BoardPhase.Connected -> MirrorStatus.LIVE
    BoardPhase.Stale -> MirrorStatus.STALE
    else -> MirrorStatus.WAITING
}

internal fun standaloneFrameDue(wakeLevel: WakeLevel, lastShownAtMs: Long?, nowMs: Long): Boolean =
    wakeLevel == WakeLevel.ACTIVE || lastShownAtMs == null || nowMs - lastShownAtMs >= RESTING_FRAME_INTERVAL_MS

/**
 * TODO(watchOS parity): watchOS rides standalone inside an `HKWorkoutSession` (#839).
 */
@MainThread
class StandaloneRideService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private val scheduler = HandlerScheduler(handler)
    private val wakeLock by lazy {
        getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG)
            .apply { setReferenceCounted(false) }
    }
    private val cleanup = RideCleanup { step, error -> WatchDiagnostics.recordStandaloneFailure("$step cleanup", error) }
    private var activeBoard: StandaloneBoard? = null
    private var promotedWithLocation = false
    private var session: StandaloneSession? = null
    private var recorder: StandaloneRideRecorder? = null
    private var gps: WatchGpsSource? = null
    private var dropoutGrace: RideDropoutGrace? = null
    private var lastBattery: StandaloneLastBattery? = null
    private var lastBatterySavedAtMs = 0L
    private var lastFaultCode: Int? = null
    private var latestFrame: ByteArray? = null
    private var lastFrameShownAtMs: Long? = null
    private var pendingEndMarker: String? = null
    private var pendingEndMarkerMessage: String? = null
    private var pendingErrorMessage: String? = null
    private var lastFinishSummary: StandaloneFinishSummary? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CONNECT -> connect(intent.getStringExtra(EXTRA_BOARD_ID))
            ACTION_DISCONNECT -> stopRide(endMarker = MARKER_RECORDING_STOP, endMarkerMessage = "Recording stopped")
        }
        if (session == null) stopSelf()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        stopRide(endMarker = MARKER_APP_STOP)
        super.onDestroy()
    }

    private fun connect(boardId: String?) {
        if (session != null) return
        StandaloneConfigState.attach(this)
        StandaloneClockSync.attach(this)
        StandaloneSyncRuntime.start(this)
        StandaloneRideState.failure.value = null
        val config = StandaloneConfigState.config.value
        val board = config?.boards?.firstOrNull { it.id == boardId }
        val address = bleAddress(board?.bleId)
        if (config == null || board == null || address == null) return refuseConnect("Could not start", "no Board address")
        if (getSystemService(BluetoothManager::class.java)?.adapter == null) {
            return refuseConnect("Bluetooth unavailable", "no Bluetooth adapter")
        }
        try {
            startRide(board, address, config.settings)
        } catch (error: RuntimeException) {
            WatchDiagnostics.recordStandaloneFailure("standalone start", error)
            stopRide(endMarker = null, failure = "Could not start")
        }
    }

    private fun startRide(board: StandaloneBoard, address: String, settings: StandaloneSettings) {
        activeBoard = board
        promotedWithLocation = false
        cleanup.add("foreground") {
            promotedWithLocation = false
            activeBoard = null
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        }
        promote(board, BoardPhase.Connecting)
        cleanup.add("ride state") {
            StandaloneRideState.ride.value = null
            MirrorIntakeState.apply { endStandalone(SystemClock.elapsedRealtime()) }
        }
        StandaloneRideState.ride.value = StandaloneRide(board.id, board.name, BoardPhase.Connecting)
        MirrorIntakeState.apply { beginStandalone(settings.units) }
        cleanup.add("wake lock", ::releaseWakeLock)
        acquireWakeLock()
        val output = WristAlertPlayer(this)
        cleanup.add("alert player", output::release)
        val watchGps = WatchGpsSource(
            context = this,
            onFix = { snapshot -> recorder?.onGpsFix(snapshot, session?.isIdlePaused == true) },
            onStatusChanged = { publishRideState(board) },
        )
        gps = watchGps
        cleanup.add("gps") {
            watchGps.stop()
            gps = null
        }
        val grace = RideDropoutGrace(
            scheduler = scheduler,
            nowMs = SystemClock::elapsedRealtime,
            onGraceExpired = { WatchDiagnostics.recordStandalone("gps dropout grace ended") },
            onDemandChanged = { refreshGps() },
        )
        dropoutGrace = grace
        cleanup.add("dropout grace") {
            grace.clear()
            dropoutGrace = null
        }
        val rideRecorder = StandaloneRideRecorder(
            board = board,
            settings = settings,
            clockOffsetMs = StandaloneClockSync.currentOffsetMs(this),
            store = StandaloneSyncRuntime.store(this),
            onQueueChanged = StandaloneSyncRuntime::publishSnapshot,
            onBatchSealed = { StandaloneSyncRuntime.kick(applicationContext) },
            onStorageWarning = { level ->
                if (level == StandaloneStorageLevel.FULL) {
                    handler.post { refreshGps() }
                }
            },
            initiallyFull = StandaloneQueueState.snapshot.value.storageLevel == StandaloneStorageLevel.FULL,
        )
        recorder = rideRecorder
        cleanup.add("recorder") {
            val summary = rideRecorder.finish(
                endMarker = pendingEndMarker,
                endMarkerMessage = pendingEndMarkerMessage,
                errorMessage = pendingErrorMessage,
            )
            lastFinishSummary = summary
            recorder = null
        }
        val next = StandaloneSession(
            board = board,
            bleId = address,
            settings = settings,
            scheduler = scheduler,
            openTransport = { listener -> VescGattClient(applicationContext, handler, listener) },
            reconnectPort = ReconnectBleScanner(
                scanner = { getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner },
                scheduler = scheduler,
                appForeground = { wakeLevel == WakeLevel.ACTIVE },
            ),
            alerts = WristAlerts(scheduler, SystemClock::elapsedRealtime, output),
            listener = SessionEvents(board),
            elapsedMs = SystemClock::elapsedRealtime,
        )
        cleanup.add("session") {
            session = null
            running = null
            latestFrame = null
            lastFrameShownAtMs = null
            lastFaultCode = null
            saveLastBattery(board.id)
        }
        cleanup.add("link", next::end)
        session = next
        running = this
        next.wakeLevel = wakeLevel
        WatchDiagnostics.recordStandalone("standalone connect")
        next.start()
    }

    private fun promote(board: StandaloneBoard, phase: BoardPhase) {
        val hasLocation = StandalonePermissions.locationGranted(this)
        val location = if (hasLocation) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
        ServiceCompat.startForeground(
            this,
            STANDALONE_NOTICE.id,
            notification(board.name, phase),
            ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or location,
        )
        promotedWithLocation = hasLocation
    }

    internal fun stopRide(
        endMarker: String?,
        endMarkerMessage: String? = null,
        failure: String? = null,
    ): StandaloneFinishSummary? {
        if (!cleanup.pending) return null
        pendingEndMarker = endMarker
        pendingEndMarkerMessage = endMarkerMessage
        pendingErrorMessage = failure
        lastFinishSummary = null
        try {
            cleanup.run()
        } finally {
            pendingEndMarker = null
            pendingEndMarkerMessage = null
            pendingErrorMessage = null
        }
        StandaloneRideState.failure.value = failure
        WatchDiagnostics.recordStandalone(failure ?: "standalone ended", warn = failure != null)
        stopSelf()
        return lastFinishSummary
    }

    private fun refreshLocationPermissionInternal() {
        val board = activeBoard ?: return
        val activeSession = session ?: return
        if (!promotedWithLocation && StandalonePermissions.locationGranted(this)) {
            try {
                promote(board, activeSession.phase)
            } catch (error: RuntimeException) {
                WatchDiagnostics.recordStandaloneFailure("location foreground promote", error)
            }
        }
        gps?.refreshPermission()
        publishRideState(board)
    }

    private fun toggleRecordingInternal() {
        val board = activeBoard ?: return
        val activeRecorder = recorder ?: return
        val nextEnabled = !activeRecorder.isRecording
        activeRecorder.setRecordingEnabled(nextEnabled)
        refreshGps()
        publishRideState(board)
    }

    private fun refreshGps() {
        val wanted = recorder?.let { it.isRecording && !it.isStorageFull } == true &&
            session?.isIdlePaused != true &&
            dropoutGrace?.isRidingThroughDropout() == true
        gps?.setWanted(wanted)
    }

    private fun publishRideState(board: StandaloneBoard, phase: BoardPhase = session?.phase ?: BoardPhase.Connecting) {
        StandaloneRideState.ride.value = StandaloneRide(
            boardId = board.id,
            boardName = board.name,
            phase = phase,
            recording = recorder?.isRecording == true,
            idlePaused = session?.isIdlePaused == true,
            gpsStatus = gps?.currentStatus ?: WatchGpsStatus.OFF,
        )
    }

    @SuppressLint("WakelockTimeout")
    private fun acquireWakeLock() = wakeLock.acquire()

    private fun releaseWakeLock() {
        if (wakeLock.isHeld) wakeLock.release()
    }

    private fun onWakeLevelChanged(level: WakeLevel) {
        session?.wakeLevel = level
        if (level == WakeLevel.ACTIVE) showLatestFrame()
    }

    private fun showLatestFrame() {
        val frame = latestFrame ?: return
        lastFrameShownAtMs = SystemClock.elapsedRealtime()
        MirrorIntakeState.apply { acceptStandaloneTelemetry(frame) }
    }

    private fun saveLastBattery(boardId: String) {
        val battery = lastBattery ?: return
        lastBattery = null
        lastBatterySavedAtMs = SystemClock.elapsedRealtime()
        StandaloneConfigState.recordLastBattery(boardId, battery)
    }

    private fun notification(boardName: String, phase: BoardPhase) = ongoingNotification(
        context = this,
        notice = STANDALONE_NOTICE,
        text = standalonePhaseLabel(phase, boardName),
        action = NotificationCompat.Action.Builder(
            R.drawable.ic_vescape_notification,
            "Disconnect",
            PendingIntent.getService(
                this,
                0,
                Intent(this, StandaloneRideService::class.java).setAction(ACTION_DISCONNECT),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            ),
        ).build(),
    )

    @SuppressLint("MissingPermission")
    private fun showPhase(board: StandaloneBoard, phase: BoardPhase) {
        publishRideState(board, phase)
        MirrorIntakeState.apply { acceptStandaloneStatus(mirrorStatusFor(phase)) }
        if (OngoingActivityController(this).canPostNotifications()) {
            NotificationManagerCompat.from(this).notify(STANDALONE_NOTICE.id, notification(board.name, phase))
        }
    }

    private inner class SessionEvents(private val board: StandaloneBoard) : StandaloneSessionListener {
        override fun onPhaseChanged(phase: BoardPhase) {
            if (mirrorStatusFor(phase) == MirrorStatus.WAITING) {
                latestFrame = null
                lastFrameShownAtMs = null
            }
            showPhase(board, phase)
        }

        override fun onBoardReady() {
            dropoutGrace?.setLinkLost(false)
            recorder?.onBoardReady()
            refreshGps()
            publishRideState(board)
        }

        override fun onTelemetry(telemetry: RefloatTelemetry, batteryPercent: Double?) {
            recorder?.onTelemetry(telemetry, batteryPercent, session?.isIdlePaused == true)
            val snapshot = WatchSnapshot(
                speed = telemetry.speed,
                dutyCycle = telemetry.dutyCycle,
                dutyExcluded = false,
                batterySoc = batteryPercent,
                motorTemp = telemetry.tempMotor,
                ctrlTemp = telemetry.tempMosfet,
            )
            latestFrame = WatchFrameBuilder.encode(WatchFrameBuilder.build(snapshot, stale = false))
            val nowMs = SystemClock.elapsedRealtime()
            if (standaloneFrameDue(wakeLevel, lastFrameShownAtMs, nowMs)) showLatestFrame()
            if (batteryPercent != null) {
                lastBattery = StandaloneLastBattery(batteryPercent, telemetry.batteryVoltage, telemetry.lastPacketAt)
                if (nowMs - lastBatterySavedAtMs >= LAST_BATTERY_SAVE_INTERVAL_MS) saveLastBattery(board.id)
            }
        }

        override fun onOdometer(meters: Double) {
            recorder?.onOdometer(meters)
        }

        override fun onIdlePauseChanged(paused: Boolean) {
            recorder?.onIdlePauseChanged(paused)
            refreshGps()
            publishRideState(board)
        }

        override fun onConnectionLost(lastTelemetryAtMs: Long?, reason: String) {
            dropoutGrace?.setLinkLost(true)
            recorder?.onConnectionLost(lastTelemetryAtMs, reason)
            refreshGps()
        }

        override fun onFaultObserved(faultCode: Int?, telemetry: RefloatTelemetry) {
            recorder?.onFaultObserved(faultCode, telemetry.lastPacketAt)
            if (faultCode == lastFaultCode) return
            lastFaultCode = faultCode
            if (faultCode == null) WatchDiagnostics.recordStandalone("VESC fault cleared")
            else WatchDiagnostics.recordStandalone("VESC fault $faultCode", warn = true)
        }

        override fun onBoardWarning(kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) {
            recorder?.onBoardWarning(kind, severity, payloadJson)
            WatchDiagnostics.recordStandalone("${kind.wire} ${severity.wire}", warn = true)
        }

        override fun onLightsChanged(lights: WatchBoardLights) =
            MirrorIntakeState.apply { acceptStandaloneLights(lights) }

        override fun onDiagnostic(eventName: String) = WatchDiagnostics.recordStandalone(eventName)

        override fun onFailure(site: String, error: Throwable) {
            recorder?.onError("$site: ${error.message ?: error.javaClass.simpleName}")
            WatchDiagnostics.recordStandaloneFailure(site, error)
        }

        override fun onGaveUp(everConnected: Boolean) {
            val message = if (everConnected) "Lost ${board.name}" else "Could not reach ${board.name}"
            stopRide(
                endMarker = if (everConnected) MARKER_DISCONNECTED else null,
                failure = message,
            )
        }
    }

    @MainThread
    internal companion object {
        private var running: StandaloneRideService? = null
        private var wakeLevel = WakeLevel.ASLEEP

        fun connect(context: Context, boardId: String) {
            if (!StandalonePermissions.boardGranted(context)) return
            try {
                context.startService(
                    Intent(context, StandaloneRideService::class.java)
                        .setAction(ACTION_CONNECT)
                        .putExtra(EXTRA_BOARD_ID, boardId),
                )
            } catch (error: RuntimeException) {
                if (error !is SecurityException && error !is IllegalStateException) throw error
                refuseConnect("Could not start", "service not allowed: ${error.message}")
            }
        }

        private fun refuseConnect(failure: String, reason: String) {
            StandaloneRideState.failure.value = failure
            WatchDiagnostics.recordStandalone("standalone connect refused, $reason", warn = true)
        }

        fun disconnect() {
            running?.stopRide(endMarker = MARKER_RECORDING_STOP, endMarkerMessage = "Recording stopped")
        }

        fun toggleRecording() {
            running?.toggleRecordingInternal()
        }

        fun refreshLocationPermission() {
            running?.refreshLocationPermissionInternal()
        }

        fun activePartialId(): String? = running?.recorder?.activePartialId

        fun setLights(switch: LightSwitch, on: Boolean) {
            running?.session?.setLights(switch, on)
        }

        fun setWakeLevel(level: WakeLevel) {
            if (wakeLevel == level) return
            wakeLevel = level
            running?.onWakeLevelChanged(level)
        }
    }
}
