package expo.modules.vescapecore.accessory

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.util.Log
import expo.modules.vescapecore.connection.ScanBudget
import java.util.UUID

private const val TAG = "VescapeAccessory"

/**
 * @parity /modules/vescape-core/ios/accessory/AccessoryDiscovery.swift
 */
@SuppressLint("MissingPermission")
object AccessoryDiscovery {
    var emit: ((String, Map<String, Any?>) -> Unit)? = null

    private val handler = Handler(Looper.getMainLooper())
    private var scanCallback: ScanCallback? = null
    private var scanContext: Context? = null
    private var inFlight: AccessoryGattHandshake? = null

    fun startScan(context: Context) {
        handler.post { startScanNow(context) }
    }

    private fun startScanNow(context: Context) {
        stopScanNow()
        val app = context.applicationContext
        val scanner = (app.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)
            ?.adapter
            ?.bluetoothLeScanner
        if (scanner == null) {
            emit?.invoke("onAccessoryScanError", mapOf("error" to "bluetooth-unavailable"))
            return
        }
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                emit?.invoke(
                    "onAccessoryDevice",
                    mapOf(
                        "id" to result.device.address,
                        "name" to (result.scanRecord?.deviceName ?: result.device.name),
                        "rssi" to result.rssi,
                    ),
                )
            }

            override fun onBatchScanResults(results: MutableList<ScanResult>) {
                results.forEach { onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, it) }
            }

            override fun onScanFailed(errorCode: Int) {
                if (scanCallback !== this) return
                scanFailed("scan-failed")
            }
        }
        scanCallback = callback
        scanContext = app
        ScanBudget.shared.discoveryStarted(this)
        val filters = listOf(
            ScanFilter.Builder()
                .setServiceUuid(ParcelUuid(AccessoryProtocol.SERVICE_UUID))
                .build(),
        )
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(filters, settings, callback)
        } catch (error: SecurityException) {
            Log.w(TAG, "scan refused: ${error.message}")
            scanFailed("bluetooth-unavailable")
        } catch (error: IllegalStateException) {
            Log.w(TAG, "scan start failed: ${error.message}")
            scanFailed("bluetooth-unavailable")
        }
    }

    private fun scanFailed(error: String) {
        scanCallback = null
        scanContext = null
        ScanBudget.shared.discoveryStopped(this)
        emit?.invoke("onAccessoryScanError", mapOf("error" to error))
    }

    fun stopScan() {
        handler.post { stopScanNow() }
    }

    private fun stopScanNow() {
        val callback = scanCallback ?: return
        val app = scanContext
        scanCallback = null
        scanContext = null
        ScanBudget.shared.discoveryStopped(this)
        try {
            (app?.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)
                ?.adapter
                ?.bluetoothLeScanner
                ?.stopScan(callback)
        } catch (e: Exception) {
            Log.w(TAG, "scan stop failed: ${e.message}")
        }
    }

    fun inspect(context: Context, deviceId: String, onResult: (Map<String, Any?>) -> Unit) {
        handler.post {
            if (inFlight != null) {
                onResult(payload(deviceId, null, null, "busy"))
                return@post
            }
            stopScanNow()
            val sessionId = UUID.randomUUID().toString()
            val handshake = AccessoryGattHandshake(
                context.applicationContext,
                handler,
                deviceId,
                sessionId,
            ) { outcome ->
                inFlight = null
                onResult(
                    when (outcome) {
                        is AccessoryHandshakeOutcome.Ok ->
                            payload(deviceId, outcome.advertisedName, outcome.manifest, null)
                        is AccessoryHandshakeOutcome.Failed ->
                            payload(deviceId, outcome.advertisedName, null, outcome.error)
                    },
                )
            }
            inFlight = handshake
            handshake.start()
        }
    }

    fun cancelInspection() {
        handler.post { inFlight?.cancel() }
    }

    private fun payload(
        deviceId: String,
        advertisedName: String?,
        manifest: AccessoryManifest?,
        error: String?,
    ): Map<String, Any?> = mapOf(
        "deviceId" to deviceId,
        "advertisedName" to advertisedName,
        "manifest" to manifest?.toMap(),
        "error" to error,
    )
}
