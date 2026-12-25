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
private const val EXTRA_START_ID = "startId"
private const val WAKE_LOCK_TAG = "vescape:standalone-ride"
private const val LAST_BATTERY_SAVE_INTERVAL_MS = 60_000L
private const val DESTROY_SEAL_TIMEOUT_MS = 1_500L
private const val SEAL_WAKE_LOCK_TIMEOUT_MS = 30_000L

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchMirrorCoordinator.kt `WATCH_FRAME_AMBIENT_INTERVAL_MS`
 */
private const val RESTING_FRAME_INTERVAL_MS = 5_000L

internal data class StandaloneRide(
    val boardId: String,
    val boardName: String,
    val phase: BoardPhase,
    val recording: Boolean = false,
    val recordingWanted: Boolean = false,
    val storageFull: Boolean = false,
    val writeFailure: String? = null,
    val idlePaused: Boolean = false,
    val gpsStatus: WatchGpsStatus = WatchGpsStatus.OFF,
)

@MainThread
internal object StandaloneRideState {
    val ride = mutableStateOf<StandaloneRide?>(null)
    val failure = mutableStateOf<String?>(null)
    val notice = mutableStateOf<StandaloneNotice?>(null)
}

internal fun mirrorStatusFor(phase: BoardPhase): MirrorStatus = when (phase) {
    BoardPhase.Connected -> MirrorStatus.LIVE
    BoardPhase.Stale -> MirrorStatus.STALE
    else -> MirrorStatus.WAITING
}

internal fun standaloneFrameDue(wakeLevel: WakeLevel, lastShownAtMs: Long?, nowMs: Long): Boolean =
    wakeLevel == WakeLevel.ACTIVE || lastShownAtMs == null || nowMs - lastShownAtMs >= RESTING_FRAME_INTERVAL_MS

internal fun standaloneGpsWanted(
    recorderState: RecorderStateSnapshot?,
    idlePaused: Boolean,
    ridingThroughDropout: Boolean,
): Boolean = recorderState?.recording == true && !idlePaused && ridingThroughDropout

internal fun standaloneDisconnectEndMarker(): String = MARKER_DISCONNECTED

internal fun standaloneGiveUpEndMarker(everConnected: Boolean): String? =
    if (everConnected) MARKER_DISCONNECTED else null

@MainThread
internal class PendingConnect {
    private var lastStartId = 0L
    private var boardId: String? = null

    fun request(boardId: String): Long {
        this.boardId = boardId
        return ++lastStartId
    }

    fun take(startId: Long): String? {
        if (startId != lastStartId) return null
        return boardId.also { boardId = null }
    }

    fun cancel(boardId: String) {
        if (this.boardId == boardId) this.boardId = null
    }
}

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
    private var endingRecorder: StandaloneRideRecorder? = null
    private var ending: StandaloneRideEnd? = null
    private var nextBoardId: String? = null
    private var gps: WatchGpsSource? = null
    private var dropoutGrace: RideDropoutGrace? = null
    private var lastBattery: StandaloneLastBattery? = null
    private var lastBatterySavedAtMs = 0L
    private var lastFaultCode: Int? = null
    private var latestFrame: ByteArray? = null
    private var lastFrameShownAtMs: Long? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_CONNECT -> takePendingConnect(intent.getLongExtra(EXTRA_START_ID, 0L))?.let(::connect)
            ACTION_DISCONNECT -> stopRide(endMarker = standaloneDisconnectEndMarker())
        }
        if (session == null && ending == null) stopSelf()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        stopRide(endMarker = MARKER_APP_STOP)
        if (endingRecorder?.awaitFinished(DESTROY_SEAL_TIMEOUT_MS) == false) {
            WatchDiagnostics.recordStandalone("ride save still running at service stop", warn = true)
        }
        super.onDestroy()
    }

    private fun connect(boardId: String?) {
        if (session != null) return
        if (ending != null) {
            nextBoardId = boardId
            return
        }
        StandaloneConfigState.attach(this)
        StandaloneClockSync.attach(this)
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
        running = this
        activeBoard = board
        promotedWithLocation = false
        cleanup.add("ride state") {
            activeBoard = null
            StandaloneRideState.ride.value = null
            MirrorIntakeState.apply { endStandalone(SystemClock.elapsedRealtime()) }
        }
        promote(board, BoardPhase.Connecting)
        StandaloneRideState.ride.value = StandaloneRide(board.id, board.name, BoardPhase.Connecting)
        StandaloneHandoverRuntime.get(this).rideStarted(board.id, board.name)
        MirrorIntakeState.apply { beginStandalone(settings.units) }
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
            readClockOffsetMs = { StandaloneClockSync.currentOffsetMs(applicationContext) },
            store = StandaloneSyncRuntime.store(this),
            onQueueChanged = { StandaloneSyncRuntime.onRecorderQueueChanged(applicationContext, it) },
            onBatchSealed = { StandaloneSyncRuntime.kick(applicationContext) },
            onRecorderStateChanged = {
                handler.post {
                    if (activeBoard?.id == board.id) {
                        refreshGps()
                        publishRideState(board)
                    }
                }
            },
            initiallyFull = StandaloneQueueState.snapshot.value.storageLevel == StandaloneStorageLevel.FULL,
        )
        recorder = rideRecorder
        StandaloneSyncRuntime.start(this)
        val next = StandaloneSession(
            board = board,
            bleId = address,
            settings = settings,
            scheduler = scheduler,
            openTransport = { listener ->
                StandaloneGattTransport(VescGattClient(applicationContext, handler, listener))
            },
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
            latestFrame = null
            lastFrameShownAtMs = null
            lastFaultCode = null
            saveLastBattery(board.id)
        }
        cleanup.add("link", next::end)
        session = next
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

    private fun stopRide(
        endMarker: String?,
        failure: String? = null,
        onFinished: (StandaloneFinishSummary?) -> Unit = {},
    ) {
        nextBoardId = null
        ending?.let { return it.whenDone(onFinished) }
        if (!cleanup.pending) return onFinished(null)
        val end = StandaloneRideEnd()
        ending = end
        val finalRecorder = recorder
        val finalSession = session
        recorder = null
        endingRecorder = finalRecorder
        wakeLock.acquire(SEAL_WAKE_LOCK_TIMEOUT_MS)
        cleanup.run()
        StandaloneRideState.failure.value = failure
        WatchDiagnostics.recordStandalone(failure ?: "standalone ended", warn = failure != null)
        end.whenDone { finishRide() }
        end.whenDone(onFinished)
        end.whenDone { startNextRideOrStop() }
        if (finalRecorder == null) end.onSealed(null)
        else finalRecorder.finishAsync(endMarker) { summary ->
            handler.post {
                if (summary.seal is RideSealResult.Failed) StandaloneSyncRuntime.kick(applicationContext)
                end.onSealed(summary)
            }
        }
        if (finalSession == null) end.onLinkReleased()
        else finalSession.whenLinkReleased(end::onLinkReleased)
    }

    private fun finishRide() {
        ending = null
        endingRecorder = null
        StandaloneHandoverRuntime.get(this).rideEnded()
        if (wakeLock.isHeld) wakeLock.release()
    }

    private fun startNextRideOrStop() {
        nextBoardId?.let { boardId ->
            nextBoardId = null
            connect(boardId)
        }
        if (session != null || ending != null) return
        running = null
        promotedWithLocation = false
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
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
        val nextEnabled = !activeRecorder.stateSnapshot.recordingWanted
        activeRecorder.setRecordingEnabled(nextEnabled)
        refreshGps()
        publishRideState(board)
    }

    private fun refreshGps() {
        val wanted = standaloneGpsWanted(
            recorderState = recorder?.stateSnapshot,
            idlePaused = session?.isIdlePaused == true,
            ridingThroughDropout = dropoutGrace?.isRidingThroughDropout() == true,
        )
        gps?.setWanted(wanted)
    }

    private fun publishRideState(board: StandaloneBoard, phase: BoardPhase = session?.phase ?: BoardPhase.Connecting) {
        val state = recorder?.stateSnapshot ?: RecorderStateSnapshot()
        StandaloneRideState.ride.value = StandaloneRide(
            boardId = board.id,
            boardName = board.name,
            phase = phase,
            recording = state.recording,
            recordingWanted = state.recordingWanted,
            storageFull = state.storageFull,
            writeFailure = state.writeFailure,
            idlePaused = session?.isIdlePaused == true,
            gpsStatus = gps?.currentStatus ?: WatchGpsStatus.OFF,
        )
        StandaloneHandoverRuntime.get(this).rideChanged(phase, state.recording)
    }

    @SuppressLint("WakelockTimeout")
    private fun acquireWakeLock() = wakeLock.acquire()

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
                endMarker = standaloneGiveUpEndMarker(everConnected),
                failure = message,
            )
        }
    }

    @MainThread
    internal companion object {
        private var running: StandaloneRideService? = null
        private var wakeLevel = WakeLevel.ASLEEP
        private val pendingConnect = PendingConnect()

        fun connect(context: Context, boardId: String) {
            if (!StandalonePermissions.boardGranted(context)) return
            try {
                context.startService(
                    Intent(context, StandaloneRideService::class.java)
                        .setAction(ACTION_CONNECT)
                        .putExtra(EXTRA_START_ID, pendingConnect.request(boardId)),
                )
            } catch (error: RuntimeException) {
                pendingConnect.cancel(boardId)
                if (error !is SecurityException && error !is IllegalStateException) throw error
                refuseConnect("Could not start", "service not allowed: ${error.message}")
            }
        }

        fun cancelPendingConnect(boardId: String) {
            pendingConnect.cancel(boardId)
            running?.let { if (it.nextBoardId == boardId) it.nextBoardId = null }
        }

        private fun takePendingConnect(startId: Long): String? = pendingConnect.take(startId)

        private fun refuseConnect(failure: String, reason: String) {
            StandaloneRideState.failure.value = failure
            WatchDiagnostics.recordStandalone("standalone connect refused, $reason", warn = true)
        }

        fun disconnect() = stopRide(endMarker = standaloneDisconnectEndMarker())

        fun stopRide(endMarker: String? = null, onFinished: (StandaloneFinishSummary?) -> Unit = {}) {
            val service = running ?: return onFinished(null)
            service.stopRide(endMarker = endMarker, onFinished = onFinished)
        }

        fun toggleRecording() {
            running?.toggleRecordingInternal()
        }

        fun refreshLocationPermission() {
            running?.refreshLocationPermissionInternal()
        }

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
