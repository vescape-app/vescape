package app.vescape.wear

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import app.vescape.core.location.LocationSnapshot

private const val WATCH_GPS_MIN_INTERVAL_MS = 1_000L
private const val PRECISE_ACCURACY_MAX_M = 20.0
private const val NANOS_PER_MS = 1_000_000L

internal enum class WatchGpsStatus {
    OFF,
    WAITING,
    ACTIVE,
    APPROXIMATE,
    DENIED,
    UNAVAILABLE,
}

internal fun watchLocationTimestampMs(
    elapsedRealtimeNanos: Long,
    locationTimeMs: Long,
    wallNowMs: Long,
    elapsedNowMs: Long,
): Long {
    if (elapsedRealtimeNanos > 0L) {
        val fixElapsedMs = elapsedRealtimeNanos / NANOS_PER_MS
        val ageMs = (elapsedNowMs - fixElapsedMs).coerceAtLeast(0L)
        return wallNowMs - ageMs
    }
    return locationTimeMs.takeIf { it > 0L } ?: wallNowMs
}

internal fun watchLocationDataToSnapshot(
    provider: String?,
    latitude: Double,
    longitude: Double,
    accuracyM: Double?,
    speedMps: Double?,
    bearingDeg: Double?,
    altitudeM: Double?,
    elapsedRealtimeNanos: Long,
    locationTimeMs: Long,
    wallNowMs: Long,
    elapsedNowMs: Long,
): LocationSnapshot? {
    if (provider != LocationManager.GPS_PROVIDER) return null
    if (!latitude.isFinite() || !longitude.isFinite()) return null
    val validAccuracy = accuracyM?.takeIf(Double::isFinite)
    val timestamp = watchLocationTimestampMs(
        elapsedRealtimeNanos = elapsedRealtimeNanos,
        locationTimeMs = locationTimeMs,
        wallNowMs = wallNowMs,
        elapsedNowMs = elapsedNowMs,
    )
    val precise = validAccuracy != null && validAccuracy <= PRECISE_ACCURACY_MAX_M
    return LocationSnapshot(
        latitude = latitude,
        longitude = longitude,
        speedMps = speedMps?.takeIf(Double::isFinite),
        bearingDeg = bearingDeg?.takeIf(Double::isFinite),
        accuracyM = validAccuracy,
        altitudeM = altitudeM?.takeIf(Double::isFinite),
        timestamp = timestamp,
        precise = precise,
        courseDeg = null,
        courseSourceTimestamp = null,
    )
}

internal fun locationToSnapshot(
    location: Location,
    wallNowMs: Long = System.currentTimeMillis(),
    elapsedNowMs: Long = SystemClock.elapsedRealtime(),
): LocationSnapshot? = watchLocationDataToSnapshot(
    provider = location.provider,
    latitude = location.latitude,
    longitude = location.longitude,
    accuracyM = if (location.hasAccuracy()) location.accuracy.toDouble() else null,
    speedMps = if (location.hasSpeed()) location.speed.toDouble() else null,
    bearingDeg = if (location.hasBearing()) location.bearing.toDouble() else null,
    altitudeM = if (location.hasAltitude()) location.altitude else null,
    elapsedRealtimeNanos = location.elapsedRealtimeNanos,
    locationTimeMs = location.time,
    wallNowMs = wallNowMs,
    elapsedNowMs = elapsedNowMs,
)

internal fun resolveWatchGpsPermissionStatus(fineGranted: Boolean, coarseGranted: Boolean): WatchGpsStatus? = when {
    fineGranted -> null
    coarseGranted -> WatchGpsStatus.APPROXIMATE
    else -> WatchGpsStatus.DENIED
}

internal fun resolveWatchGpsProviderStatus(hasGpsProvider: Boolean, gpsEnabled: Boolean): WatchGpsStatus = when {
    !hasGpsProvider || !gpsEnabled -> WatchGpsStatus.UNAVAILABLE
    else -> WatchGpsStatus.WAITING
}

/**
 * TODO(watchOS parity): watchOS CoreLocation GPS source arrives with #843.
 */
@MainThread
internal class WatchGpsSource(
    private val context: Context,
    private val onFix: (LocationSnapshot) -> Unit,
    private val onStatusChanged: (WatchGpsStatus) -> Unit,
) {
    private var locationManager: LocationManager? = null
    private var armed = false
    private var status: WatchGpsStatus = WatchGpsStatus.OFF
    private var wanted = false

    private val listener = object : LocationListener {
        override fun onLocationChanged(location: Location) {
            val snapshot = locationToSnapshot(
                location = location,
                wallNowMs = System.currentTimeMillis(),
                elapsedNowMs = SystemClock.elapsedRealtime(),
            ) ?: return
            if (status != WatchGpsStatus.ACTIVE) updateStatus(WatchGpsStatus.ACTIVE)
            onFix(snapshot)
        }

        override fun onProviderEnabled(provider: String) {
            if (provider != LocationManager.GPS_PROVIDER || !wanted || !armed) return
            if (status == WatchGpsStatus.UNAVAILABLE) updateStatus(WatchGpsStatus.WAITING)
        }

        override fun onProviderDisabled(provider: String) {
            if (provider != LocationManager.GPS_PROVIDER || !wanted) return
            updateStatus(WatchGpsStatus.UNAVAILABLE)
        }
    }

    val currentStatus: WatchGpsStatus get() = status

    fun setWanted(active: Boolean) {
        wanted = active
        if (!active) {
            stopInternal(WatchGpsStatus.OFF)
            return
        }
        if (armed) {
            syncProviderEnabledState()
            return
        }
        arm()
    }

    fun refreshPermission() {
        if (!wanted) return
        if (armed) {
            if (!hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)) {
                stopInternal(permissionDenialStatus())
                return
            }
            syncProviderEnabledState()
            return
        }
        arm()
    }

    fun stop() {
        wanted = false
        stopInternal(WatchGpsStatus.OFF)
    }

    @SuppressLint("MissingPermission")
    private fun arm() {
        val denied = resolveWatchGpsPermissionStatus(
            fineGranted = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION),
            coarseGranted = hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION),
        )
        if (denied != null) {
            updateStatus(denied)
            return
        }
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager
        if (lm == null) {
            updateStatus(WatchGpsStatus.UNAVAILABLE)
            return
        }
        val hasGpsProvider = LocationManager.GPS_PROVIDER in lm.allProviders
        if (!hasGpsProvider) {
            updateStatus(WatchGpsStatus.UNAVAILABLE)
            return
        }
        val gpsEnabled = try {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
        } catch (error: RuntimeException) {
            WatchDiagnostics.recordStandaloneFailure("watch gps provider check", error)
            false
        }
        try {
            lm.requestLocationUpdates(
                LocationManager.GPS_PROVIDER,
                WATCH_GPS_MIN_INTERVAL_MS,
                0f,
                listener,
                Looper.getMainLooper(),
            )
        } catch (error: RuntimeException) {
            WatchDiagnostics.recordStandaloneFailure("watch gps start", error)
            removeUpdatesQuietly(lm)
            updateStatus(WatchGpsStatus.UNAVAILABLE)
            return
        }
        locationManager = lm
        armed = true
        updateStatus(resolveWatchGpsProviderStatus(hasGpsProvider = true, gpsEnabled = gpsEnabled))
    }

    private fun syncProviderEnabledState() {
        val lm = locationManager ?: return
        val enabled = try {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
        } catch (error: RuntimeException) {
            WatchDiagnostics.recordStandaloneFailure("watch gps provider check", error)
            false
        }
        if (!enabled) {
            updateStatus(WatchGpsStatus.UNAVAILABLE)
        } else if (status == WatchGpsStatus.UNAVAILABLE) {
            updateStatus(WatchGpsStatus.WAITING)
        }
    }

    private fun stopInternal(nextStatus: WatchGpsStatus) {
        locationManager?.let(::removeUpdatesQuietly)
        locationManager = null
        armed = false
        updateStatus(nextStatus)
    }

    private fun removeUpdatesQuietly(lm: LocationManager) {
        try {
            lm.removeUpdates(listener)
        // intentional-suppression: location listener teardown is best effort
        } catch (_: RuntimeException) {
        }
    }

    private fun permissionDenialStatus(): WatchGpsStatus =
        resolveWatchGpsPermissionStatus(
            fineGranted = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION),
            coarseGranted = hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION),
        ) ?: WatchGpsStatus.DENIED

    private fun hasPermission(permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    private fun updateStatus(next: WatchGpsStatus) {
        if (status == next) return
        status = next
        onStatusChanged(next)
    }
}
