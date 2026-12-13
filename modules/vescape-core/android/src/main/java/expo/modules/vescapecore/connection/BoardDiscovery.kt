package expo.modules.vescapecore.connection

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Handler
import android.util.Log
import androidx.annotation.MainThread
import expo.modules.vescapecore.protocol.NUS_SERVICE_UUID
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.VirtualHubScan

private const val TAG = "BoardDiscovery"
private const val REGISTRATION_RETRY_LIMIT = 3
private const val REGISTRATION_RETRY_STEP_MS = 750L
internal const val SCANNER_SLOTS_EXHAUSTED_MESSAGE =
    "Your phone's Bluetooth is stuck and can't scan. Turn Bluetooth off and back on, then try again."

@SuppressLint("MissingPermission")
internal class BoardDiscovery(
    private val context: Context,
    private val mainHandler: Handler,
    private val listener: Listener,
) {
    interface Listener {
        fun onDevice(device: Map<String, Any?>)
        fun onDeviceLost(id: String)
        fun onFailure(message: String)
        fun onStateChanged()
    }

    @Volatile
    var phase: String = "idle"
        private set

    @Volatile
    var error: String? = null
        private set

    private var scanner: BluetoothLeScanner? = null
    private var callback: ScanCallback? = null
    private var hubScan: VirtualHubScan? = null
    private var registrationRetries = 0
    private var registrationRetry: Runnable? = null

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `scan`
     */
    @MainThread
    fun start() {
        stop()
        registrationRetries = 0
        hubScan = VirtualBoards.scan(context, mainHandler, { device ->
            listener.onDevice(
                mapOf(
                    "id" to device.id,
                    "name" to device.name,
                    "rssi" to device.rssi,
                    "serviceUUIDs" to listOf(NUS_SERVICE_UUID.toString()),
                ),
            )
        }, listener::onDeviceLost)
        startBleScan()
    }

    @MainThread
    fun stop() {
        hubScan?.stop()
        hubScan = null
        stopBleScan()
        setState("idle", null)
    }

    @MainThread
    private fun startBleScan() {
        val leScanner = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)
            ?.adapter?.bluetoothLeScanner
            ?: return fail("BLE scanner unavailable (BT off?)")
        val cb = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                if (callback !== this) return
                val device = result.device
                listener.onDevice(
                    mapOf(
                        "id" to device.address,
                        "name" to (result.scanRecord?.deviceName ?: device.name ?: ""),
                        "rssi" to result.rssi,
                        "serviceUUIDs" to (result.scanRecord?.serviceUuids?.map { it.uuid.toString() } ?: emptyList()),
                    ),
                )
            }

            override fun onBatchScanResults(results: MutableList<ScanResult>) {
                results.forEach { onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, it) }
            }

            override fun onScanFailed(errorCode: Int) {
                if (callback !== this) return
                onBleScanFailed(errorCode)
            }
        }
        scanner = leScanner
        callback = cb
        try {
            leScanner.startScan(
                null,
                ScanSettings.Builder()
                    .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
                    .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES)
                    .build(),
                cb,
            )
        } catch (e: Exception) {
            scanner = null
            callback = null
            return fail(e.message ?: "Bluetooth scan could not start")
        }
        Log.d(TAG, "scan started")
        setState("scanning", null)
    }

    @MainThread
    private fun onBleScanFailed(errorCode: Int) {
        Log.e(TAG, "Scan failed errorCode=$errorCode")
        scanner = null
        callback = null
        if (errorCode != ScanCallback.SCAN_FAILED_APPLICATION_REGISTRATION_FAILED) {
            return fail("Scan failed: $errorCode")
        }
        if (registrationRetries >= REGISTRATION_RETRY_LIMIT) {
            return fail(SCANNER_SLOTS_EXHAUSTED_MESSAGE)
        }
        registrationRetries += 1
        val delayMs = REGISTRATION_RETRY_STEP_MS * registrationRetries
        Log.w(TAG, "Retrying scan after registration failure in ${delayMs}ms")
        val retry = Runnable {
            registrationRetry = null
            startBleScan()
        }
        registrationRetry = retry
        mainHandler.postDelayed(retry, delayMs)
    }

    @MainThread
    private fun stopBleScan() {
        registrationRetry?.let { mainHandler.removeCallbacks(it) }
        registrationRetry = null
        val cb = callback ?: return
        val leScanner = scanner
        callback = null
        scanner = null
        try {
            leScanner?.stopScan(cb)
        } catch (e: Exception) {
            Log.w(TAG, "stopScan failed: ${e.message}")
        }
    }

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onScanFailure`
     */
    @MainThread
    private fun fail(message: String) {
        setState("error", message)
        listener.onFailure(message)
    }

    @MainThread
    private fun setState(nextPhase: String, nextError: String?) {
        if (phase == nextPhase && error == nextError) return
        phase = nextPhase
        error = nextError
        listener.onStateChanged()
    }
}
