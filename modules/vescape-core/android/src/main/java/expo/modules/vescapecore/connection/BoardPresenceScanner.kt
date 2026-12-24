package expo.modules.vescapecore.connection

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.util.Log
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.VirtualHubScan
import expo.modules.vescapecore.virtualboard.isVirtualBoardId

private const val TAG = "BoardPresence"
private const val START_SETTLE_MS = 250L
private const val RENEW_AFTER_MS = 8 * 60_000L
private const val FAILURE_RETRY_MS = 5_000L
private const val FAILURE_LIMIT = 3

/** @parity /modules/vescape-core/ios/connection/BoardPresenceScanner.swift */
@MainThread
@SuppressLint("MissingPermission")
internal class BoardPresenceScanner(
    context: Context,
    private val handler: Handler,
    private val budget: ScanBudget,
    private val onSeen: (bleId: String) -> Unit,
    private val onBlind: () -> Unit,
) {
    private val context = context.applicationContext
    private var watched: Set<String> = emptySet()
    private var hubScan: VirtualHubScan? = null
    private var active: Pair<BluetoothLeScanner, ScanCallback>? = null
    private var pendingStart: Runnable? = null
    private var radioWatch: BroadcastReceiver? = null
    private var failures = 0

    init {
        budget.onDiscoveriesChanged = ::onDiscoveriesChanged
    }

    fun watch(bleIds: Set<String>) {
        stop()
        watched = bleIds
        if (bleIds.isEmpty()) return
        if (bleIds.any { !isVirtualBoardId(it) }) watchRadio()
        scheduleStart(START_SETTLE_MS)
    }

    fun canScan(bleId: String): Boolean = isVirtualBoardId(bleId) || !bluetoothOn() || resultsVisible()

    private fun stop() {
        watched = emptySet()
        failures = 0
        radioWatch?.let { context.unregisterReceiver(it) }
        radioWatch = null
        hubScan?.stop()
        hubScan = null
        stopBleScan()
    }

    private fun scheduleStart(delayMs: Long) {
        pendingStart?.let(handler::removeCallbacks)
        val start = Runnable {
            pendingStart = null
            start()
        }
        pendingStart = start
        handler.postDelayed(start, delayMs)
    }

    private fun start() {
        if (hubScan == null && watched.any(::isVirtualBoardId)) {
            hubScan = VirtualBoards.scan(context, handler, { report(it.id) }, {})
        }
        startBleScan()
    }

    private fun startBleScan() {
        if (active != null || watched.all(::isVirtualBoardId) || budget.discoveryActive || !bluetoothOn()) return
        if (!resultsVisible()) return onBlind()
        val delayMs = budget.presenceDelayMs()
        if (delayMs > 0) return scheduleStart(delayMs)
        val scanner = adapter()?.bluetoothLeScanner ?: return onFailed("scanner unavailable")
        val callback = object : ScanCallback() {
            @MainThread
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                if (active?.second !== this) return
                failures = 0
                report(result.device.address)
            }

            @MainThread
            override fun onScanFailed(errorCode: Int) {
                if (active?.second !== this) return
                active = null
                onFailed("error $errorCode")
            }
        }
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_BALANCED).build()
        active = scanner to callback
        budget.recordStart()
        try {
            scanner.startScan(null, settings, callback)
        } catch (error: SecurityException) {
            Log.w(TAG, "Presence scan refused: ${error.message}")
            active = null
            return onBlind()
        } catch (error: IllegalStateException) {
            active = null
            return onFailed(error.toString())
        }
        if (active?.second === callback) scheduleRenewal()
    }

    private fun scheduleRenewal() {
        val renew = Runnable {
            pendingStart = null
            stopBleScan()
            startBleScan()
        }
        pendingStart = renew
        handler.postDelayed(renew, RENEW_AFTER_MS)
    }

    private fun stopBleScan() {
        pendingStart?.let(handler::removeCallbacks)
        pendingStart = null
        val (scanner, callback) = active ?: return
        active = null
        try {
            scanner.stopScan(callback)
        } catch (error: SecurityException) {
            Log.w(TAG, "Presence scan stop refused: ${error.message}")
        } catch (error: IllegalStateException) {
            Log.w(TAG, "Presence scan stop failed: ${error.message}")
        }
    }

    private fun onFailed(reason: String) {
        if (!bluetoothOn()) return
        failures += 1
        Log.w(TAG, "Presence scan failed ($failures/$FAILURE_LIMIT): $reason")
        if (failures >= FAILURE_LIMIT) onBlind() else scheduleStart(FAILURE_RETRY_MS)
    }

    private fun report(bleId: String) {
        watched.firstOrNull { it.equals(bleId, ignoreCase = true) }?.let(onSeen)
    }

    private fun onDiscoveriesChanged() {
        if (watched.isEmpty()) return
        if (budget.discoveryActive) {
            stopBleScan()
        } else if (active == null) {
            scheduleStart(START_SETTLE_MS)
        }
    }

    private fun watchRadio() {
        val receiver = object : BroadcastReceiver() {
            @MainThread
            override fun onReceive(context: Context, intent: Intent) {
                if (radioWatch !== this) return
                when {
                    !bluetoothOn() -> stopBleScan()
                    active == null -> {
                        failures = 0
                        scheduleStart(START_SETTLE_MS)
                    }
                    !resultsVisible() -> {
                        stopBleScan()
                        onBlind()
                    }
                }
            }
        }
        ContextCompat.registerReceiver(
            context,
            receiver,
            IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED).apply { addAction(LocationManager.MODE_CHANGED_ACTION) },
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        radioWatch = receiver
    }

    private fun adapter(): BluetoothAdapter? = context.getSystemService(BluetoothManager::class.java)?.adapter

    private fun bluetoothOn(): Boolean = adapter()?.isEnabled == true

    private fun resultsVisible(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !granted(Manifest.permission.BLUETOOTH_SCAN)) return false
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION)) return false
        return LocationManagerCompat.isLocationEnabled(context.getSystemService(LocationManager::class.java))
    }

    private fun granted(permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
}
