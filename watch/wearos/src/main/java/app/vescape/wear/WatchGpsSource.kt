package app.vescape.wear

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Looper
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import app.vescape.core.location.LocationSnapshot

private const val WATCH_GPS_MIN_INTERVAL_MS = 1_000L
private const val WATCH_NETWORK_MIN_INTERVAL_MS = 5_000L
private const val PRECISE_ACCURACY_MAX_M = 20.0

internal enum class WatchGpsStatus {
    OFF,
    WAITING,
    ACTIVE,
    APPROXIMATE,
    DENIED,
    UNAVAILABLE,
}

internal fun locationToSnapshot(location: Location, fallbackNowMs: Long): LocationSnapshot? {
    val lat = location.latitude
    val lon = location.longitude
    if (!lat.isFinite() || !lon.isFinite()) return null
    val accuracyM = if (location.hasAccuracy()) location.accuracy.toDouble().takeIf(Double::isFinite) else null
    val speedMps = if (location.hasSpeed()) location.speed.toDouble().takeIf(Double::isFinite) else null
    val bearingDeg = if (location.hasBearing()) location.bearing.toDouble().takeIf(Double::isFinite) else null
    val altitudeM = if (location.hasAltitude()) location.altitude.takeIf(Double::isFinite) else null
    val timestamp = location.time.takeIf { it > 0L } ?: fallbackNowMs
    val precise = accuracyM != null && accuracyM <= PRECISE_ACCURACY_MAX_M
    return LocationSnapshot(
        latitude = lat,
        longitude = lon,
        speedMps = speedMps,
        bearingDeg = bearingDeg,
        accuracyM = accuracyM,
        altitudeM = altitudeM,
        timestamp = timestamp,
        precise = precise,
        courseDeg = null,
        courseSourceTimestamp = null,
    )
}

internal fun resolveWatchGpsPermissionStatus(fineGranted: Boolean, coarseGranted: Boolean): WatchGpsStatus? = when {
    fineGranted -> null
    coarseGranted -> WatchGpsStatus.APPROXIMATE
    else -> WatchGpsStatus.DENIED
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

    private val listener = LocationListener { location ->
        val snapshot = locationToSnapshot(location, System.currentTimeMillis()) ?: return@LocationListener
        if (status != WatchGpsStatus.ACTIVE) updateStatus(WatchGpsStatus.ACTIVE)
        onFix(snapshot)
    }

    val currentStatus: WatchGpsStatus get() = status

    fun setWanted(active: Boolean) {
        wanted = active
        if (!active) {
            stopInternal(WatchGpsStatus.OFF)
            return
        }
        if (armed) return
        arm()
    }

    fun refreshPermission() {
        if (!wanted) return
        if (armed) {
            if (!hasPermission(Manifest.permission.ACCESS_FINE_LOCATION)) {
                stopInternal(permissionDenialStatus())
            }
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
        val providers = lm.allProviders
        var registeredAny = false
        try {
            if (LocationManager.GPS_PROVIDER in providers) {
                lm.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    WATCH_GPS_MIN_INTERVAL_MS,
                    0f,
                    listener,
                    Looper.getMainLooper(),
                )
                registeredAny = true
            }
            if (LocationManager.NETWORK_PROVIDER in providers) {
                lm.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    WATCH_NETWORK_MIN_INTERVAL_MS,
                    0f,
                    listener,
                    Looper.getMainLooper(),
                )
                registeredAny = true
            }
        } catch (error: RuntimeException) {
            WatchDiagnostics.recordStandaloneFailure("watch gps start", error)
            removeUpdatesQuietly(lm)
            updateStatus(WatchGpsStatus.UNAVAILABLE)
            return
        }
        if (!registeredAny) {
            updateStatus(WatchGpsStatus.UNAVAILABLE)
            return
        }
        locationManager = lm
        armed = true
        updateStatus(WatchGpsStatus.WAITING)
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
