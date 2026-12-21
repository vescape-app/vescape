package expo.modules.vescapecore.service

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import expo.modules.vescapecore.telemetry.AppDataRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

private const val ACTION_PRESENCE_SCAN_RESULT = "expo.modules.vescapecore.ACTION_PRESENCE_SCAN_RESULT"

@AnyThread
internal object CompanionPresenceScan {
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
        val filters = addresses.map { ScanFilter.Builder().setDeviceAddress(it.uppercase()).build() }
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_POWER)
            .setCallbackType(ScanSettings.CALLBACK_TYPE_FIRST_MATCH)
            .build()
        try {
            scanner.stopScan(pendingIntent(context))
            val code = scanner.startScan(filters, settings, pendingIntent(context))
            Log.i(VESC_SESSION_TAG, "Presence scan armed for ${addresses.size} board(s), code=$code")
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Presence scan arm failed: ${e.message}")
        }
    }

    @SuppressLint("MissingPermission")
    fun disarm(context: Context) {
        val scanner = context.getSystemService(BluetoothManager::class.java)?.adapter?.bluetoothLeScanner ?: return
        try {
            scanner.stopScan(pendingIntent(context))
        } catch (e: Exception) {
            Log.w(VESC_SESSION_TAG, "Presence scan disarm failed: ${e.message}")
        }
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
        BoardSessionHost.onCompanionDeviceAppeared(context.applicationContext, address)
    }
}

class CompanionPresenceRearmReceiver : BroadcastReceiver() {
    @MainThread
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED -> rearm(context.applicationContext)
        }
    }

    private fun rearm(context: Context) {
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                CompanionPresence(context, activityProvider = { null }).refreshForSelectedBoardNow()
            } finally {
                pending.finish()
            }
        }
    }
}
