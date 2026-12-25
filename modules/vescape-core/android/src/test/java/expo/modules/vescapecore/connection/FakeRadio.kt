package expo.modules.vescapecore.connection

import android.Manifest
import android.app.Application
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.Intent
import android.location.LocationManager
import android.os.Looper
import android.provider.Settings
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowBluetoothLeScanner

@Implements(BluetoothLeScanner::class)
internal class RefusingLeScanner : ShadowBluetoothLeScanner() {
    @Implementation
    override fun startScan(filters: List<ScanFilter>?, settings: ScanSettings?, callback: ScanCallback?) {
        error("Bluetooth went away")
    }
}

internal class FakeRadio(private val context: Context) {
    private val adapter: BluetoothAdapter = context.getSystemService(BluetoothManager::class.java).adapter
    private val location = context.getSystemService(LocationManager::class.java)
    private val scanner: ShadowBluetoothLeScanner

    val callbacks: List<ScanCallback> get() = scanner.activeScans.mapNotNull { it.scanCallback() }
    val scans: Int get() = callbacks.size

    init {
        shadowOf(context as Application).grantPermissions(Manifest.permission.BLUETOOTH_SCAN)
        shadowOf(adapter).setEnabled(true)
        shadowOf(location).setLocationEnabled(true)
        val leScanner: BluetoothLeScanner = adapter.bluetoothLeScanner
        scanner = shadowOf(leScanner)
        ScanBudget::class.java.getDeclaredField("startsAtMs").apply { isAccessible = true }
            .let { (it.get(ScanBudget.shared) as ArrayDeque<*>).clear() }
    }

    fun advertise(address: String, to: List<ScanCallback> = callbacks, rssi: Int = -50) {
        val result = ScanResult(adapter.getRemoteDevice(address), null, rssi, 0L)
        to.forEach { it.onScanResult(ScanSettings.CALLBACK_TYPE_ALL_MATCHES, result) }
    }

    fun failScan(errorCode: Int = ScanCallback.SCAN_FAILED_INTERNAL_ERROR) = callbacks.forEach {
        adapter.bluetoothLeScanner.stopScan(it)
        it.onScanFailed(errorCode)
    }

    fun setScannerMissing(missing: Boolean) {
        Settings.Global.putInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, if (missing) 1 else 0)
    }

    fun setBluetoothOn(on: Boolean) {
        shadowOf(adapter).setEnabled(on)
        val state = if (on) BluetoothAdapter.STATE_ON else BluetoothAdapter.STATE_OFF
        shadowOf(adapter).setState(state)
        broadcast(Intent(BluetoothAdapter.ACTION_STATE_CHANGED).putExtra(BluetoothAdapter.EXTRA_STATE, state))
    }

    fun setLocationGranted(granted: Boolean) {
        val app = shadowOf(context as Application)
        if (granted) {
            app.grantPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
        } else {
            app.denyPermissions(Manifest.permission.ACCESS_FINE_LOCATION)
        }
    }

    fun setLocationOn(on: Boolean) {
        shadowOf(location).setLocationEnabled(on)
        broadcast(Intent(LocationManager.MODE_CHANGED_ACTION))
    }

    private fun broadcast(intent: Intent) {
        context.sendBroadcast(intent)
        shadowOf(Looper.getMainLooper()).idle()
    }
}
