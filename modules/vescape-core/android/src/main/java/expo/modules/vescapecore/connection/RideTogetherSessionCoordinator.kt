package expo.modules.vescapecore.connection

import android.content.Context
import android.os.Handler
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import app.vescape.core.connection.BoardPhase
import app.vescape.core.location.LocationSnapshot
import app.vescape.core.protocol.RefloatTelemetry
import expo.modules.vescapecore.PublicRideStore
import expo.modules.vescapecore.PublicRideVisibility
import expo.modules.vescapecore.RideTogetherObserver
import expo.modules.vescapecore.RideTogetherOnlineGate
import expo.modules.vescapecore.RiderPresence
import expo.modules.vescapecore.RiderSignalContext
import expo.modules.vescapecore.TargetPoint
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.appstatus.watchNetwork
import expo.modules.vescapecore.auth.DeviceCredentialStore
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.watch.GeoPoint
import expo.modules.vescapecore.watch.RideTogetherFrame
import expo.modules.vescapecore.watch.RideTogetherFrameBuilder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.abs

internal data class RideTogetherTargetReload(val target: TargetPoint?, val loaded: Boolean)

internal suspend fun reloadRideTogetherTarget(
    current: TargetPoint?,
    read: suspend () -> TargetPoint?,
    report: (Throwable) -> Unit = {
        RecordingStorageFailure.reportRead("ride_together_target_read", it)
    },
): RideTogetherTargetReload = try {
    RideTogetherTargetReload(read(), loaded = true)
} catch (error: CancellationException) {
    throw error
} catch (error: Throwable) {
    report(error)
    RideTogetherTargetReload(current, loaded = false)
}

internal data class PresenceSnapshotInput(
    val latestLocation: LocationSnapshot?,
    val latestPreciseLocation: LocationSnapshot?,
    val telemetry: RefloatTelemetry?,
    val telemetryFresh: Boolean,
    val batterySoc: Double?,
    val boardName: String?,
)

/**
 * @parity /modules/vescape-core/ios/ridetogether/RideTogetherSessionCoordinator.swift `RideTogetherSessionCoordinator`
 */
@MainThread
internal class RideTogetherSessionCoordinator(
    private val appContext: Context,
    private val mainHandler: Handler,
    private val ioScope: CoroutineScope,
    private val emit: (String, Map<String, Any?>) -> Unit,
    private val onCue: (String) -> Unit,
    private val ownLocation: () -> Pair<Double, Double>?,
    private val latestLocation: () -> LocationSnapshot?,
    private val presenceInput: () -> PresenceSnapshotInput,
    private val lastKnownLocation: () -> Pair<Double, Double>?,
    private val isStopping: () -> Boolean,
    private val onGpsDemandChanged: () -> Unit,
    private val onBecameIdle: () -> Unit,
) {
    private val credentialStore = DeviceCredentialStore(appContext)
    private val privacy = PrivacyZoneReadState()
    private var target: TargetPoint? = null
    private var jsObserving = false
    private var credentialUnsubscribe: (() -> Unit)? = null

    private val observer: RideTogetherObserver = RideTogetherObserver(
        handler = mainHandler,
        emit = emit,
        online = AppStatusCoordinator.get(appContext),
        onCue = onCue,
        ownLocation = ownLocation,
        signalContext = ::signalContext,
        deviceCredential = { credentialStore.readOrNull("ride_together_credential_read", "ride_together") },
        onPublicRideDemandChanged = {
            syncPublicRideLink()
            mainHandler.post { if (!isStopping()) onGpsDemandChanged() }
        },
        persistPublicRide = { PublicRideStore(appContext).write(it) },
        lastKnownLocation = lastKnownLocation,
        watchNetwork = { onNewNetwork -> watchNetwork(appContext, onNewNetwork) },
    )

    val active: Boolean get() = observer.active

    val publicRideNeedsGps: Boolean get() = observer.publicRideNeedsGps

    fun loadPublicRide() {
        ioScope.launch {
            val stored = PublicRideStore(appContext).read()
            val accountId = credentialStore.readOrNull("public_ride_credential_read", "ride_together")?.accountId
            mainHandler.post {
                observer.loadPublicRide(stored, accountId)
                credentialUnsubscribe?.invoke()
                credentialUnsubscribe = DeviceCredentialStore.addChangeListener {
                    ioScope.launch {
                        val account = credentialStore.readOrNull("public_ride_credential_read", "ride_together")?.accountId
                        mainHandler.post { observer.setAccount(account) }
                    }
                }
            }
        }
    }

    fun startObserve(url: String, lookAroundRequested: Boolean) {
        ioScope.launch {
            loadPrivacyZones(appContext)
            loadTarget(appContext)
        }
        jsObserving = true
        observer.start(url)
        if (lookAroundRequested) watchPublicRiders()
    }

    fun stopObserve() {
        jsObserving = false
        if (observer.publicRideNeedsLink) return
        observer.stop()
        onBecameIdle()
    }

    fun resync() {
        observer.resync()
    }

    fun replayEvent(name: String) {
        observer.replayEvent(name)
    }

    fun sendSignal(kind: String) {
        observer.sendSignal(kind)
    }

    fun clearSignal() {
        observer.clearSignal()
    }

    fun sendHazard(kind: String) {
        observer.sendHazard(kind)
    }

    fun clearHazard() {
        observer.clearHazard()
    }

    fun setPublicRide(on: Boolean, until: Long?) {
        observer.setPublicRide(on, until)
        syncPublicRideLink()
    }

    fun setPublicRideVisibility(visibility: String) {
        observer.setPublicRideVisibility(PublicRideVisibility.fromWire(visibility))
        syncPublicRideLink()
    }

    fun setManualPublicRideSharing(enabled: Boolean) {
        observer.setManualPublicRideSharing(enabled)
    }

    fun watchPublicRiders() {
        observer.watchPublicRiders()
        syncPublicRideLink()
    }

    fun stopWatchingPublicRiders() {
        observer.stopWatchingPublicRiders()
        syncPublicRideLink()
    }

    fun onBoardPhaseChanged(phase: BoardPhase) {
        val connected = when (phase) {
            BoardPhase.Connected -> true
            BoardPhase.Idle, BoardPhase.Disconnecting, BoardPhase.Error -> false
            else -> return
        }
        observer.setBoardConnected(connected)
        syncPublicRideLink()
    }

    fun onLocationFix(latitude: Double, longitude: Double) {
        latestRiderPresence()?.let(observer::pushPresence)
        observer.refreshSignalAvailability()
        observer.onFix(latitude, longitude)
    }

    fun watchFrame(rider: LocationSnapshot?, viewportSpanM: Double?, nowMs: Long): RideTogetherFrame? {
        val roster = observer.watchRoster ?: return null
        return RideTogetherFrameBuilder.build(
            roster = roster,
            own = rider?.let { GeoPoint(it.latitude, it.longitude) },
            courseDeg = rider?.courseDeg,
            spanM = viewportSpanM,
            nowMs = nowMs,
        )
    }

    @AnyThread
    suspend fun loadPrivacyZones(context: Context) {
        val loaded = try {
            AppDataRepository.get(context).getEnabledPrivacyZoneEntities()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Failed to load privacy zones for presence gate: ${e.message}")
            RecordingStorageFailure.reportRead("ride_together_privacy_zones_read", e)
            withContext(Dispatchers.Main.immediate) { privacy.markReadFailed() }
            return
        }
        withContext(Dispatchers.Main.immediate) { privacy.applyLoaded(loaded) }
    }

    @AnyThread
    suspend fun loadTarget(context: Context) {
        val current = withContext(Dispatchers.Main.immediate) { target }
        val reload = reloadRideTogetherTarget(current, read = {
            AppDataRepository.get(context).getDirectionPoint()?.let { (latitude, longitude) ->
                TargetPoint(lat = latitude, lng = longitude)
            }
        })
        if (!reload.loaded) return
        withContext(Dispatchers.Main.immediate) {
            target = reload.target
            latestRiderPresence()?.let(observer::pushPresence)
        }
    }

    fun stop() {
        credentialUnsubscribe?.invoke()
        credentialUnsubscribe = null
        observer.stop()
    }

    private fun syncPublicRideLink() {
        mainHandler.post {
            if (isStopping()) return@post
            val needed = observer.publicRideNeedsLink
            if (needed && !observer.active) {
                ioScope.launch {
                    loadPrivacyZones(appContext)
                    loadTarget(appContext)
                }
                observer.start(RideTogetherOnlineGate.webSocketUrl(AppStatusCoordinator.serverBaseUrl(appContext)))
            } else if (!needed && !jsObserving && observer.active) {
                observer.stop()
                onBecameIdle()
            }
        }
    }

    private fun latestRiderPresence(): RiderPresence? {
        val input = presenceInput()
        val location = privacy.presenceFix(input.latestPreciseLocation ?: input.latestLocation) ?: return null
        val telemetry = input.telemetry
        return RiderPresence(
            lat = location.latitude,
            lng = location.longitude,
            heading = location.bearingDeg,
            speed = if (input.telemetryFresh) telemetry?.speed?.let { abs(it) / 3.6 } else null,
            soc = if (input.telemetryFresh) input.batterySoc?.let { (it / 100.0).coerceIn(0.0, 1.0) } else null,
            motorTemp = if (input.telemetryFresh) telemetry?.tempMotor else null,
            ctrlTemp = if (input.telemetryFresh) telemetry?.tempMosfet else null,
            phoneBattery = readPhoneBattery(appContext),
            boardName = input.boardName,
            target = target,
            atMs = location.timestamp,
        )
    }

    private fun signalContext(): RiderSignalContext =
        privacy.signalContext(latestLocation(), System.currentTimeMillis())
}
