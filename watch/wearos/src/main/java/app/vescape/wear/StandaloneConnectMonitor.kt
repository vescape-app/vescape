package app.vescape.wear

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.MainThread
import expo.modules.vescapecore.connection.ScanBudget

private const val CONNECT_TICK_MS = 1_000L

/**
 * @platform-diff Watches only while the wrist is awake on screen, so it never scans in ambient.
 * TODO(watchOS parity): the watchOS presence scan arrives with #839.
 */
@MainThread
@SuppressLint("MissingPermission")
internal class StandaloneConnectMonitor(context: Context) {
    private val context = context.applicationContext
    private val handler = Handler(Looper.getMainLooper())
    private val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter
    private val seenAtMs = HashMap<String, Long>()
    private var watchingSinceMs = 0L
    private var scan: PresenceScan? = null

    private class PresenceScan(val scanner: BluetoothLeScanner, val callback: ScanCallback, val addresses: Set<String>)

    fun start() {
        handler.removeCallbacksAndMessages(null)
        watchingSinceMs = SystemClock.elapsedRealtime()
        tick()
    }

    fun stop() {
        handler.removeCallbacksAndMessages(null)
        stopScan()
        seenAtMs.clear()
        StandaloneOfferState.offer.value = StandaloneOffer.Hidden
    }

    private fun tick() {
        val facts = StandaloneConnectFacts(
            nowMs = SystemClock.elapsedRealtime(),
            watchingSinceMs = watchingSinceMs,
            lastPhoneFrameAtMs = MirrorIntakeState.lastPhoneFrameAtMs,
            riding = StandaloneRideState.ride.value != null,
            radio = radio(),
            boards = StandaloneConfigState.config.value?.boards.orEmpty(),
            seenAtMs = seenAtMs,
            handingOver = StandaloneRideState.notice.value != null,
        )
        updateScan(facts.scanAddresses)
        if (facts.lastPhoneFrameAtMs != null && !facts.phoneSilent) StandaloneRideState.failure.value = null
        StandaloneOfferState.offer.value = standaloneOffer(facts)
        handler.postDelayed(::tick, CONNECT_TICK_MS)
    }

    private fun radio(): StandaloneRadio = when {
        !StandalonePermissions.boardGranted(context) -> StandaloneRadio.PERMISSION_MISSING
        adapter?.isEnabled != true -> StandaloneRadio.BLUETOOTH_OFF
        Build.VERSION.SDK_INT < Build.VERSION_CODES.S &&
            context.getSystemService(LocationManager::class.java)?.isLocationEnabled != true -> StandaloneRadio.LOCATION_OFF
        else -> StandaloneRadio.READY
    }

    private fun updateScan(addresses: Set<String>) {
        when (presenceScanStep(scan?.addresses, addresses, ScanBudget.shared.presenceDelayMs())) {
            PresenceScanStep.KEEP -> Unit
            PresenceScanStep.STOP -> stopScan()
            PresenceScanStep.RESTART -> {
                stopScan()
                startScan(addresses)
            }
        }
        seenAtMs.keys.retainAll(addresses)
    }

    private fun startScan(addresses: Set<String>) {
        val scanner = adapter?.bluetoothLeScanner ?: return
        val callback = object : ScanCallback() {
            @MainThread
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                if (scan?.callback !== this) return
                val address = bleAddress(result.device.address) ?: return
                if (address in addresses) seenAtMs[address] = SystemClock.elapsedRealtime()
            }

            @MainThread
            override fun onScanFailed(errorCode: Int) {
                if (scan?.callback !== this) return
                scan = null
                WatchDiagnostics.recordStandalone("board scan failed $errorCode", warn = true)
            }
        }
        val filters = addresses.map { ScanFilter.Builder().setDeviceAddress(it).build() }
        scan = PresenceScan(scanner, callback, addresses)
        ScanBudget.shared.recordStart()
        try {
            scanner.startScan(filters, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_BALANCED).build(), callback)
        } catch (error: RuntimeException) {
            if (error !is SecurityException && error !is IllegalStateException) throw error
            scan = null
            WatchDiagnostics.recordStandalone("board scan refused: ${error.message}", warn = true)
        }
    }

    private fun stopScan() {
        val stopping = scan ?: return
        scan = null
        try {
            stopping.scanner.stopScan(stopping.callback)
        } catch (error: RuntimeException) {
            if (error !is SecurityException && error !is IllegalStateException) throw error
            WatchDiagnostics.recordStandalone("board scan stop refused: ${error.message}", warn = true)
        }
    }
}
