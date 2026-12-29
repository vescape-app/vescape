package expo.modules.vescapecore.service

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log

internal enum class ForegroundServiceStartAction {
    BoardSession,
    AccessorySessions,
    GpsMonitoring,
    RideTogetherObserve,
}

internal enum class ForegroundServiceLaunchSkipReason {
    BluetoothPermissionMissing,
    LocationPermissionMissing,
}

internal data class ForegroundServiceLaunchPreflight(
    val action: ForegroundServiceStartAction,
    val bluetoothConnectGranted: Boolean = true,
    val locationGranted: Boolean = true,
    val virtualBoard: Boolean = false,
)

internal data class ForegroundServiceLaunchResult(
    val started: Boolean,
    val skipReason: ForegroundServiceLaunchSkipReason? = null,
    val failureMessage: String? = null,
) {
    fun errorCode(): String =
        when (skipReason) {
            ForegroundServiceLaunchSkipReason.BluetoothPermissionMissing -> "BLUETOOTH_PERMISSION"
            ForegroundServiceLaunchSkipReason.LocationPermissionMissing -> "LOCATION_PERMISSION"
            null -> "FOREGROUND_SERVICE_START"
        }

    fun errorMessage(prefix: String): String =
        failureMessage ?: "$prefix: ${skipReason?.message ?: "unknown start failure"}"

    fun logIfSkipped(prefix: String) {
        if (started) return
        Log.w(VESC_SESSION_TAG, errorMessage(prefix))
    }
}

private val ForegroundServiceLaunchSkipReason.message: String
    get() = when (this) {
        ForegroundServiceLaunchSkipReason.BluetoothPermissionMissing -> "Bluetooth permission not granted"
        ForegroundServiceLaunchSkipReason.LocationPermissionMissing -> "location permission not granted"
    }

internal fun foregroundServiceLaunchSkipReason(
    preflight: ForegroundServiceLaunchPreflight,
): ForegroundServiceLaunchSkipReason? =
    when (preflight.action) {
        ForegroundServiceStartAction.BoardSession -> {
            if (!preflight.bluetoothConnectGranted && !preflight.virtualBoard) {
                ForegroundServiceLaunchSkipReason.BluetoothPermissionMissing
            } else {
                null
            }
        }
        ForegroundServiceStartAction.AccessorySessions -> {
            if (!preflight.bluetoothConnectGranted) {
                ForegroundServiceLaunchSkipReason.BluetoothPermissionMissing
            } else {
                null
            }
        }
        ForegroundServiceStartAction.GpsMonitoring -> {
            if (!preflight.locationGranted) {
                ForegroundServiceLaunchSkipReason.LocationPermissionMissing
            } else {
                null
            }
        }
        ForegroundServiceStartAction.RideTogetherObserve -> null
    }

internal object CoreForegroundServiceLauncher {
    fun boardSessionRefusal(context: Context, virtualBoard: Boolean): ForegroundServiceLaunchResult? =
        foregroundServiceLaunchSkipReason(
            ForegroundServiceLaunchPreflight(
                action = ForegroundServiceStartAction.BoardSession,
                bluetoothConnectGranted = hasBluetoothConnectPermission(context),
                virtualBoard = virtualBoard,
            ),
        )?.let { ForegroundServiceLaunchResult(started = false, skipReason = it) }

    fun startBoardSession(context: Context, virtualBoard: Boolean): ForegroundServiceLaunchResult =
        boardSessionRefusal(context, virtualBoard) ?: startForegroundService(
            context = context,
            intentAction = ACTION_START_SESSION,
            failurePrefix = "Board session service start",
        )

    fun startForAutoStart(context: Context): ForegroundServiceLaunchResult =
        boardSessionRefusal(context, virtualBoard = false) ?: startForegroundService(
            context = context,
            intentAction = ACTION_COMPANION_DEVICE_APPEARED,
            failurePrefix = "Auto start service start",
        )

    fun autoConnectAccessories(context: Context): ForegroundServiceLaunchResult {
        val skipReason = foregroundServiceLaunchSkipReason(
            ForegroundServiceLaunchPreflight(
                action = ForegroundServiceStartAction.AccessorySessions,
                bluetoothConnectGranted = hasBluetoothConnectPermission(context),
            ),
        )
        if (skipReason != null) return ForegroundServiceLaunchResult(started = false, skipReason = skipReason)
        return startForegroundService(
            context = context,
            intentAction = ACTION_AUTO_CONNECT_ACCESSORIES,
            failurePrefix = "Accessory session service start",
        )
    }

    fun startGpsMonitoring(context: Context, beforeStart: () -> Unit): ForegroundServiceLaunchResult {
        val skipReason = foregroundServiceLaunchSkipReason(
            ForegroundServiceLaunchPreflight(
                action = ForegroundServiceStartAction.GpsMonitoring,
                locationGranted = hasLocationPermission(context),
            ),
        )
        if (skipReason != null) return ForegroundServiceLaunchResult(started = false, skipReason = skipReason)
        return startForegroundService(
            context = context,
            intentAction = ACTION_START_GPS_MONITORING,
            failurePrefix = "GPS service start",
            beforeStart = beforeStart,
        )
    }

    fun startRideTogetherObserve(context: Context, beforeStart: () -> Unit): ForegroundServiceLaunchResult {
        val intent = Intent(context, CoreForegroundService::class.java).apply {
            action = ACTION_START_RIDE_TOGETHER_OBSERVE
        }
        beforeStart()
        return try {
            context.startService(intent)
            ForegroundServiceLaunchResult(started = true)
        } catch (e: Exception) {
            ForegroundServiceLaunchResult(started = false, failureMessage = "Ride Together observe service start failed: ${e.message}")
        }
    }

    private fun startForegroundService(
        context: Context,
        intentAction: String,
        failurePrefix: String,
        beforeStart: () -> Unit = {},
    ): ForegroundServiceLaunchResult {
        val intent = Intent(context, CoreForegroundService::class.java).apply {
            action = intentAction
        }
        beforeStart()
        return try {
            context.startForegroundService(intent)
            ForegroundServiceLaunchResult(started = true)
        } catch (e: Exception) {
            ForegroundServiceLaunchResult(started = false, failureMessage = "$failurePrefix failed: ${e.message}")
        }
    }

    private fun hasBluetoothConnectPermission(context: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

    private fun hasLocationPermission(context: Context): Boolean =
        context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            context.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
}
