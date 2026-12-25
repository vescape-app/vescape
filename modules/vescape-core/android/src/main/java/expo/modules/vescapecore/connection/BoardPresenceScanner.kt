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
import java.util.SortedSet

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
    private val listener: Listener,
) {
    @MainThread
    interface Listener {
        fun onSeen(bleId: String, rssi: Int)
        fun onWithdrawn(bleId: String)
        fun onBluetoothOff()
        fun onBlind()
    }

    private val context = context.applicationContext
    private var watched: SortedSet<String> = sortedSetOf(String.CASE_INSENSITIVE_ORDER)
    private var hubScan: VirtualHubScan? = null
    private val announced = HashMap<String, Int>()
    private var active: Pair<BluetoothLeScanner, ScanCallback>? = null
    private var pendingStart: Runnable? = null
    private var radioWatch: BroadcastReceiver? = null
    private var failures = 0

    init {
        budget.onDiscoveriesChanged = ::onDiscoveriesChanged
    }

    fun watch(bleIds: Set<String>) {
        val added = bleIds.filterNot(watched::contains)
        val watchedRadio = watchesRadio
        watched = bleIds.toSortedSet(String.CASE_INSENSITIVE_ORDER)
        syncHubScan()
        if (watchesRadio && !watchedRadio) {
            failures = 0
            watchRadio()
            scheduleStart(START_SETTLE_MS)
        } else if (!watchesRadio) {
            stopRadio()
        }
        added.forEach { bleId -> announced[bleId]?.let { listener.onSeen(bleId, it) } }
    }

    fun retry() {
        if (!watchesRadio || active != null || pendingStart != null || budget.discoveryActive) return
        failures = 0
        scheduleStart(START_SETTLE_MS)
    }

    fun canScan(bleId: String): Boolean = isVirtualBoardId(bleId) || !bluetoothOn() || resultsVisible()

    fun canSeeNow(bleId: String): Boolean = isVirtualBoardId(bleId) || (bluetoothOn() && resultsVisible())

    fun isAnnounced(bleId: String): Boolean = bleId in announced

    private val watchesRadio: Boolean get() = watched.any { !isVirtualBoardId(it) }

    private fun syncHubScan() {
        if (watched.none(::isVirtualBoardId)) {
            hubScan?.stop()
            hubScan = null
            announced.clear()
        } else if (hubScan == null) {
            hubScan = VirtualBoards.scan(context, handler, { onAnnounced(it.id, it.rssi) }, ::onWithdrawn)
        }
    }

    private fun onAnnounced(bleId: String, rssi: Int) {
        announced[bleId] = rssi
        report(bleId, rssi)
    }

    private fun onWithdrawn(bleId: String) {
        announced.remove(bleId)
        listener.onWithdrawn(bleId)
    }

    private fun stopRadio() {
        radioWatch?.let { context.unregisterReceiver(it) }
        radioWatch = null
        stopBleScan()
    }

    private fun scheduleStart(delayMs: Long) {
        cancelPendingStart()
        val start = Runnable {
            pendingStart = null
            startBleScan()
        }
        pendingStart = start
        handler.postDelayed(start, delayMs)
    }

    private fun cancelPendingStart() {
        pendingStart?.let(handler::removeCallbacks)
        pendingStart = null
    }

    private fun startBleScan() {
        if (active != null || !watchesRadio || budget.discoveryActive || !bluetoothOn()) return
        if (!resultsVisible()) return listener.onBlind()
        val delayMs = budget.presenceDelayMs()
        if (delayMs > 0) return scheduleStart(delayMs)
        val scanner = adapter()?.bluetoothLeScanner ?: return onFailed("scanner unavailable")
        val callback = object : ScanCallback() {
            @MainThread
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                if (active?.second !== this) return
                failures = 0
                report(result.device.address, result.rssi)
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
            return listener.onBlind()
        } catch (error: IllegalStateException) {
            active = null
            return onFailed(error.toString())
        }
        if (active?.second === callback) scheduleRenewal(RENEW_AFTER_MS)
    }

    private fun scheduleRenewal(delayMs: Long) {
        val renew = Runnable {
            pendingStart = null
            val budgetDelayMs = budget.presenceDelayMs()
            if (budgetDelayMs > 0) return@Runnable scheduleRenewal(budgetDelayMs)
            stopBleScan()
            startBleScan()
        }
        pendingStart = renew
        handler.postDelayed(renew, delayMs)
    }

    private fun stopBleScan() {
        cancelPendingStart()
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
        cancelPendingStart()
        if (!bluetoothOn()) return
        failures += 1
        Log.w(TAG, "Presence scan failed ($failures/$FAILURE_LIMIT): $reason")
        if (failures >= FAILURE_LIMIT) listener.onBlind() else scheduleStart(FAILURE_RETRY_MS)
    }

    private fun report(bleId: String, rssi: Int) {
        if (bleId in watched) listener.onSeen(bleId, rssi)
    }

    private fun onDiscoveriesChanged() {
        if (!watchesRadio) return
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
                    !bluetoothOn() -> {
                        stopBleScan()
                        listener.onBluetoothOff()
                    }
                    !resultsVisible() -> {
                        stopBleScan()
                        listener.onBlind()
                    }
                    active == null -> {
                        failures = 0
                        scheduleStart(START_SETTLE_MS)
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
