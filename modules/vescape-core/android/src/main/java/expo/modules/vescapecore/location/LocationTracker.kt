package expo.modules.vescapecore.location

import app.vescape.core.location.LocationSnapshot

import android.content.Context
import android.location.Location
import expo.modules.vescapecore.navigation.NavigationController
import expo.modules.vescapecore.recording.RecordingCoordinator
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.TelemetryPipeline
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

// @parity /modules/vescape-core/ios/location/LocationTracker.swift
internal class LocationTracker(
    private val applicationContext: Context,
    private val appDataScope: CoroutineScope,
    private val emitEvent: (String, Map<String, Any?>) -> Unit,
    private val recordingCoordinator: RecordingCoordinator,
    private val telemetryPipeline: TelemetryPipeline,
) {
    private val recentLocations = ArrayDeque<Map<String, Any?>>()
    private val courseDeriver = GpsCourseDeriver()
    var latestLocation: LocationSnapshot? = null
        private set
    var latestPreciseLocation: LocationSnapshot? = null
        private set
    var trailGeneration: Long = 0L
        private set
    private var lastGpsPersistedAt = 0L
    private var clearTrailOnNextFix = false
    private var hasSimulatedFixes = false

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `liveLocation`
     */
    val liveLocation: LocationSnapshot?
        get() = if (clearTrailOnNextFix) null else latestLocation

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `livePreciseLocation`
     */
    val livePreciseLocation: LocationSnapshot?
        get() = if (clearTrailOnNextFix) null else latestPreciseLocation

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `riderPosition`
     */
    val riderPosition: LocationSnapshot?
        get() = latestLocation ?: latestPreciseLocation

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `onLocationUpdated`
     */
    fun onLocationUpdated(location: Location, persist: Boolean = true): LocationSnapshot {
        val trailReset = clearTrailOnNextFix
        if (trailReset) {
            resetTrail()
            clearTrailOnNextFix = false
            hasSimulatedFixes = !persist
        }
        val snapshot = track(location)
        // @parity /modules/vescape-core/ios/location/LocationTracker.swift `onLocationUpdated`
        NavigationController.get(applicationContext)
            .onFix(snapshot.latitude, snapshot.longitude, snapshot.speedMps)
        if (persist && snapshot.precise) persistLastGpsLocation(snapshot)
        val payload = if (trailReset) snapshot.toMap() + ("trailReset" to true) else snapshot.toMap()
        emitEvent("onLocation", payload)
        if (snapshot.precise) recordingCoordinator.recordLocation(snapshot)
        return snapshot
    }

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `prefill`
     */
    fun prefill(location: Location) {
        if (clearTrailOnNextFix) {
            resetTrail()
            clearTrailOnNextFix = false
            hasSimulatedFixes = true
        }
        track(location)
    }

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `beginSimulatedSource`
     */
    fun beginSimulatedSource() {
        flushLastGpsLocation()
        clearTrailOnNextFix = true
    }

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `endSimulatedSource`
     */
    fun endSimulatedSource() {
        clearTrailOnNextFix = false
        if (hasSimulatedFixes) {
            resetTrail()
            hasSimulatedFixes = false
        }
    }

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `flushLastGpsLocation`
     */
    fun flushLastGpsLocation() {
        if (hasSimulatedFixes) return
        val precise = latestPreciseLocation ?: return
        persistLastGpsLocation(precise, force = true)
    }

    private fun track(location: Location): LocationSnapshot {
        val accuracyM = if (location.hasAccuracy()) location.accuracy.toDouble() else null
        val speedMps = if (location.hasSpeed()) location.speed.toDouble() else null
        val bearingDeg = if (location.hasBearing()) location.bearing.toDouble() else null
        val precise = isPreciseGpsFix(location.provider, accuracyM)
        val course = if (precise) {
            courseDeriver.derive(
                latitude = location.latitude,
                longitude = location.longitude,
                speedMps = speedMps,
                bearingDeg = bearingDeg,
                timestamp = location.time,
            )
        } else {
            null
        }
        val snapshot = LocationSnapshot(
            latitude = location.latitude,
            longitude = location.longitude,
            speedMps = speedMps,
            bearingDeg = bearingDeg,
            accuracyM = accuracyM,
            altitudeM = if (location.hasAltitude()) location.altitude else null,
            timestamp = location.time,
            precise = precise,
            courseDeg = course?.bearingDeg,
            courseSourceTimestamp = course?.sourceTimestamp,
        )
        latestLocation = snapshot
        if (snapshot.precise) {
            latestPreciseLocation = snapshot
            recentLocations.addLast(snapshot.toMap())
            pruneRecentLocations(snapshot.timestamp)
        }
        return snapshot
    }

    fun recentLocations(): List<Map<String, Any?>> = recentLocations.toList()

    fun pruneRecentLocations(nowMs: Long) {
        val oldest = nowMs - telemetryPipeline.recentWindowMs()
        while (recentLocations.isNotEmpty()) {
            val timestamp = (recentLocations.first()["timestamp"] as? Number)?.toLong() ?: break
            if (timestamp >= oldest) break
            recentLocations.removeFirst()
        }
    }

    /**
     * @parity /modules/vescape-core/ios/location/LocationTracker.swift `resetTrail`
     */
    fun resetTrail() {
        latestLocation = null
        latestPreciseLocation = null
        courseDeriver.reset()
        recentLocations.clear()
        trailGeneration += 1L
    }

    // @parity /modules/vescape-core/ios/location/LastGpsLocationPersistence.swift `onLocationUpdated`
    private fun persistLastGpsLocation(location: LocationSnapshot, force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (!force && now - lastGpsPersistedAt < LAST_GPS_PERSIST_INTERVAL_MS) return
        lastGpsPersistedAt = now
        val timestamp = location.timestamp.takeIf { it > 0L } ?: now
        appDataScope.launch {
            AppDataRepository.get(applicationContext)
                .updateLastGpsLocation(location.latitude, location.longitude, timestamp)
        }
    }
}
