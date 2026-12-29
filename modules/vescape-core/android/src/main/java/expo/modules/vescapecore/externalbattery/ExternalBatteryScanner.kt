package expo.modules.vescapecore.externalbattery

import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Handler
import androidx.annotation.MainThread
import app.vescape.core.battery.BmsDriver
import app.vescape.core.battery.BmsDrivers
import app.vescape.core.battery.ExternalBatteryScanLog
import expo.modules.vescapecore.connection.ScanBudget
import expo.modules.vescapecore.virtualboard.VirtualBatteries
import expo.modules.vescapecore.virtualboard.VirtualHubDevice
import expo.modules.vescapecore.virtualboard.VirtualHubScan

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
    private val handler: Handler,
    private val log: ExternalBatteryScanLog,
    private val onFound: (ExternalBatteryAdvertisement) -> Unit,
    private val onError: (String) -> Unit,
) {
    private var active: Pair<BluetoothLeScanner, ScanCallback>? = null
    private var hubScan: VirtualHubScan? = null

    fun start(context: Context) {
        stop()
        hubScan = VirtualBatteries.scan(context, handler, ::onHubDevice)
        val scanner = (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)
            ?.adapter
            ?.bluetoothLeScanner
            ?: return fail("bluetooth-unavailable", "Bluetooth is off or missing")
        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                if (active?.second !== this) return
                val name = result.scanRecord?.deviceName
                val driver = BmsDrivers.matchingName(name)
                val services = result.scanRecord?.serviceUuids.orEmpty().map { it.uuid.toString() }
                log.found(result.device.address, name, services, result.rssi, driver?.typeId)
                if (name == null || driver == null) return
                onFound(ExternalBatteryAdvertisement(result.device.address, name, driver, result.rssi))
            }

            override fun onScanFailed(errorCode: Int) {
                if (active?.second !== this) return
                active = null
                ScanBudget.shared.discoveryStopped(this@ExternalBatteryScanner)
                fail("scan-failed", "scan error $errorCode")
            }
        }
        val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
        try {
            scanner.startScan(null, settings, callback)
            active = scanner to callback
            ScanBudget.shared.discoveryStarted(this)
            log.started()
        } catch (error: SecurityException) {
            fail("bluetooth-unavailable", error.toString())
        } catch (error: IllegalStateException) {
            fail("bluetooth-unavailable", error.toString())
        }
    }

    private fun onHubDevice(device: VirtualHubDevice) {
        val driver = BmsDrivers.matchingName(device.name) ?: return
        onFound(ExternalBatteryAdvertisement(device.id, device.name, driver, device.rssi))
    }

    private fun fail(error: String, reason: String) {
        log.failed(reason)
        onError(error)
    }

    fun stop() {
        hubScan?.stop()
        hubScan = null
        val (scanner, callback) = active ?: return
        active = null
        ScanBudget.shared.discoveryStopped(this)
        log.stopped()
        try {
            scanner.stopScan(callback)
        } catch (_: SecurityException) {
            return
        } catch (_: IllegalStateException) {
            return
        }
    }
}
