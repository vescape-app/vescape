package expo.modules.vescapecore.service

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import androidx.core.content.ContextCompat
import expo.modules.vescapecore.connection.ScanBudget

private const val ACTION_PRESENCE_SCAN_RESULT = "expo.modules.vescapecore.ACTION_PRESENCE_SCAN_RESULT"

@AnyThread
internal object CompanionPresenceScan {
    @Synchronized
    @SuppressLint("MissingPermission")
    fun arm(context: Context, addresses: Collection<String>) {
        if (addresses.isEmpty()) {
            disarm(context)
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        val adapter = context.getSystemService(BluetoothManager::class.java)?.adapter ?: return
        if (!adapter.isOffloadedFilteringSupported) {
            Log.i(VESC_SESSION_TAG, "Presence scan unavailable: no offloaded filtering")
            return
        }
        val scanner = adapter.bluetoothLeScanner ?: return
        try {
            val filters = addresses.map { ScanFilter.Builder().setDeviceAddress(it.uppercase()).build() }
            val settings = ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
                .setCallbackType(ScanSettings.CALLBACK_TYPE_FIRST_MATCH)
                .build()
            scanner.stopScan(pendingIntent(context))
            ScanBudget.shared.recordStart()
            val code = scanner.startScan(filters, settings, pendingIntent(context))
            Log.i(VESC_SESSION_TAG, "Presence scan armed for ${addresses.size} board(s), code=$code")
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Presence scan arm failed: ${e.message}")
        }
    }

    @Synchronized
    @SuppressLint("MissingPermission")
    fun disarm(context: Context) {
        val scanner = context.getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner ?: return
        try {
            scanner.stopScan(pendingIntent(context))
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Presence scan disarm failed: ${e.message}")
        }
    }

    private var bluetoothWatch: BroadcastReceiver? = null

    @Synchronized
    fun rearmWhenBluetoothReturns(context: Context) {
        if (bluetoothWatch != null) return
        val receiver = object : BroadcastReceiver() {
            @MainThread
            override fun onReceive(context: Context, intent: Intent) {
                if (intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR) != BluetoothAdapter.STATE_ON) {
                    return
                }
                CompanionPresence.refreshForSelectedBoard(context)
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

    private fun pendingIntent(context: Context): PendingIntent =
        PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, CompanionPresenceScanReceiver::class.java).setAction(ACTION_PRESENCE_SCAN_RESULT),
            PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
}

class CompanionPresenceScanReceiver : BroadcastReceiver() {
    @MainThread
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != ACTION_PRESENCE_SCAN_RESULT) return
        val error = intent.getIntExtra(BluetoothLeScanner.EXTRA_ERROR_CODE, 0)
        if (error != 0) {
            Log.w(VESC_SESSION_TAG, "Presence scan failed: $error")
            return
        }
        val results = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableArrayListExtra(BluetoothLeScanner.EXTRA_LIST_SCAN_RESULT, ScanResult::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableArrayListExtra(BluetoothLeScanner.EXTRA_LIST_SCAN_RESULT)
        }
        val address = results?.firstOrNull()?.device?.address ?: return
        Log.d(VESC_SESSION_TAG, "Presence scan matched: $address")
        val broadcast: PendingResult? = goAsync()
        BoardConnects.get(context).autoStart(address) { broadcast?.finish() }
    }
}
