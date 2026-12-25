package expo.modules.vescapecore.database

import android.content.Context
import expo.modules.vescapecore.externalbattery.ExternalBatterySessionManager
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.sync.SyncCoordinator
import expo.modules.vescapecore.telemetry.MaintenanceRunner
import expo.modules.vescapecore.watch.WatchLastBatteryPusher
import expo.modules.vescapecore.watch.WatchStandaloneConfigPusher
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * @parity /modules/vescape-core/ios/database/DatabaseRestoreCoordinator.swift
 */
internal object DatabaseRestoreCoordinator {
  // @platform-diff Android owns BLE scan in VescapeCoreModule rather than BoardSessionController.
  @Volatile
  var stopScan: (() -> Unit)? = null

  suspend fun restore(context: Context, uri: String) {
    val appCtx = context.applicationContext
    stopNativeWork(appCtx)
    try {
      DatabaseBackupManager.restoreBackup(appCtx, uri)
    } finally {
      MaintenanceRunner.onDatabaseReplaced()
      SyncCoordinator.get(appCtx).onDatabaseReplaced()
      ExternalBatterySessionManager.load(appCtx)
      BoardConnects.get(appCtx).linkedBoardsChanged()
      BoardConnects.get(appCtx).launch()
    }
    WatchLastBatteryPusher.push(appCtx)
    WatchStandaloneConfigPusher.push(appCtx)
  }

  private suspend fun stopNativeWork(appCtx: Context) {
    withContext(Dispatchers.Main) { stopScan?.invoke() }
    val stopped = CompletableDeferred<Unit>()
    BoardConnects.get(appCtx).stop(byRider = false) {
      stopped.complete(Unit)
    }
    stopped.await()
    BoardSessionHost.stopGpsMonitoring(appCtx)
  }
}
