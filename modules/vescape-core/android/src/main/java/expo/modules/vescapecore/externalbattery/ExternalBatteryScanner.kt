package expo.modules.vescapecore.externalbattery

import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import androidx.annotation.MainThread
import app.vescape.core.battery.BmsDriver
import app.vescape.core.battery.BmsDrivers

/** @parity /modules/vescape-core/ios/externalbattery/ExternalBatteryScanner.swift `ExternalBatteryAdvertisement` */
internal data class ExternalBatteryAdvertisement(
    val deviceId: String,
    val name: String,
    val driver: BmsDriver,
    val rssi: Int,
)

/**
 * @parity /modules/vescape-core/ios/externalbattery/ExternalBatteryScanner.swift
 * @parity /modules/vescape-core/src/index.ts `ExternalBatteryScanErrorEvent`
 */
@MainThread
internal class ExternalBatteryScanner(
    private val onFound: (ExternalBatteryAdvertisement) -> Unit,
    private val onError: (String) -> Unit,
) {
    private var active: Pair<BluetoothLeScanner, ScanCallback>? = null

    fun start(context: Context) {
        stop()
        val scanner = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)
            ?.adapter
            ?.bluetoothLeScanner
            ?: return onError("bluetooth-unavailable")
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val name = result.scanRecord?.deviceName ?: return
                val driver = BmsDrivers.matchingName(name) ?: return
                onFound(ExternalBatteryAdvertisement(result.device.address, name, driver, result.rssi))
            }

            override fun onScanFailed(errorCode: Int) {
                active = null
                onError("scan-failed")
            }
        }
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(null, settings, callback)
            active = scanner to callback
        } catch (_: SecurityException) {
            onError("bluetooth-unavailable")
        }
    }

    fun stop() {
        val (scanner, callback) = active ?: return
        active = null
        try {
            scanner.stopScan(callback)
        } catch (_: SecurityException) {
            return
        } catch (_: IllegalStateException) {
            return
        }
    }
}
