package expo.modules.vescapecore.connection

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
import android.os.Handler
import android.util.Log
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import expo.modules.vescapecore.protocol.NUS_SERVICE_UUID
import expo.modules.vescapecore.service.BoardConnects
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

    /** @parity /modules/vescape-core/src/index.ts `ScanStatus` */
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
    private var bluetoothWatch: BroadcastReceiver? = null

    /**
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `scan`
     */
    @MainThread
    fun start() {
        stopScans()
        BoardConnects.get(context).addBoardScanChanged(true)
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
        watchBluetooth()
        startBleScan()
    }

    @MainThread
    fun stop() {
        stopScans()
        BoardConnects.get(context).addBoardScanChanged(false)
    }

    @MainThread
    private fun stopScans() {
        hubScan?.stop()
        hubScan = null
        bluetoothWatch?.let { context.applicationContext.unregisterReceiver(it) }
        bluetoothWatch = null
        stopBleScan()
        setState("idle", null)
    }

    @MainThread
    private fun watchBluetooth() {
        val receiver = object : BroadcastReceiver() {
            @MainThread
            override fun onReceive(context: Context, intent: Intent) {
                if (bluetoothWatch !== this) return
                when (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)) {
                    BluetoothAdapter.STATE_ON -> if (callback == null) {
                        registrationRetries = 0
                        startBleScan()
                    }
                    BluetoothAdapter.STATE_TURNING_OFF, BluetoothAdapter.STATE_OFF -> {
                        stopBleScan()
                        reportBluetoothOff()
                    }
                }
            }
        }
        ContextCompat.registerReceiver(
            context.applicationContext,
            receiver,
            IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        bluetoothWatch = receiver
    }

    @MainThread
    private fun startBleScan() {
        val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
            ?: return fail("This phone has no Bluetooth")
        val leScanner = adapter.bluetoothLeScanner ?: return reportBluetoothOff()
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
        ScanBudget.shared.recordStart()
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
     * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `onScanBlocked`
     */
    @MainThread
    private fun reportBluetoothOff() = setState("bluetooth-off", "Bluetooth is off")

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
