package expo.modules.vescapecore

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.util.Log
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.auth.NativeAuthCoordinator
import expo.modules.vescapecore.runtime.FrontendVisibility
import expo.modules.vescapecore.sync.SyncCoordinator
import expo.modules.vescapecore.sync.SyncDeleteScope
import expo.modules.vescapecore.sync.SyncStatusSnapshot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val TAG = "VescapeSync"

/**
 * @parity /modules/vescape-core/ios/VescapeSyncModule.swift
 */
class VescapeSyncModule : VescapeModuleBase() {
  private var syncStatusUnsub: (() -> Unit)? = null
  private var foregroundUnsub: (() -> Unit)? = null

  override fun definition() = ModuleDefinition {
    Name("VescapeSync")

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeSyncEvents`
    observeEvents("onSyncStatusChange") {
      emitSyncStatus(SyncCoordinator.get(appCtx).statusSnapshot())
      moduleScope.launch { SyncCoordinator.get(appCtx).refreshStatus() }
    }

    OnCreate {
      syncStatusUnsub?.invoke()
      syncStatusUnsub = SyncCoordinator.get(appCtx).addListener(::emitSyncStatus)
      foregroundUnsub = FrontendVisibility.addForegroundListener {
        emitSyncStatus(SyncCoordinator.get(appCtx).statusSnapshot())
      }
    }

    OnDestroy {
      syncStatusUnsub?.invoke()
      syncStatusUnsub = null
      foregroundUnsub?.invoke()
      foregroundUnsub = null
      teardownBase()
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `provisionDeviceCredential`
    AsyncFunction("provisionDeviceCredential") Coroutine {
      serverUrl: String, deviceToken: String, accountId: String ->
      NativeAuthCoordinator.get(context).provision(serverUrl, deviceToken, accountId)
    }

    Function("getDeviceCredentialState") {
      NativeAuthCoordinator.get(context).stateMap()
    }

    AsyncFunction("revokeDeviceCredential") Coroutine { ->
      NativeAuthCoordinator.get(context).revoke()
    }

    Function("clearDeviceCredential") {
      NativeAuthCoordinator.get(context).clear()
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `teardownSyncForAccountDeletion`
    // @parity /modules/vescape-core/src/index.ts `teardownSyncForAccountDeletion`
    AsyncFunction("teardownSyncForAccountDeletion") Coroutine { ->
      SyncCoordinator.get(context).teardownForAccountDeletion()
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `getSyncStatus`
    // @parity /modules/vescape-core/src/index.ts `getSyncStatus`
    AsyncFunction("getSyncStatus") Coroutine { ->
      withContext(Dispatchers.IO) { SyncCoordinator.get(context).refreshStatus().toMap() }
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `triggerSync`
    // @parity /modules/vescape-core/src/index.ts `triggerSync`
    AsyncFunction("triggerSync") Coroutine { ->
      withContext(Dispatchers.IO) { SyncCoordinator.get(context).triggerManualSync() }
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `setSyncWifiOnly`
    // @parity /modules/vescape-core/src/index.ts `setSyncWifiOnly`
    AsyncFunction("setSyncWifiOnly") Coroutine { enabled: Boolean ->
      withContext(Dispatchers.IO) { SyncCoordinator.get(context).setWifiOnly(enabled).toMap() }
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `setSyncEnabled`
    // @parity /modules/vescape-core/src/index.ts `setSyncEnabled`
    AsyncFunction("setSyncEnabled") Coroutine { enabled: Boolean ->
      withContext(Dispatchers.IO) { SyncCoordinator.get(context).setSyncEnabled(enabled).toMap() }
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `setSyncRidesEnabled`
    // @parity /modules/vescape-core/src/index.ts `setSyncRidesEnabled`
    AsyncFunction("setSyncRidesEnabled") Coroutine { enabled: Boolean ->
      withContext(Dispatchers.IO) { SyncCoordinator.get(context).setRidesSyncEnabled(enabled).toMap() }
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `setSyncPlacesEnabled`
    // @parity /modules/vescape-core/src/index.ts `setSyncPlacesEnabled`
    AsyncFunction("setSyncPlacesEnabled") Coroutine { enabled: Boolean ->
      withContext(Dispatchers.IO) { SyncCoordinator.get(context).setPlacesSyncEnabled(enabled).toMap() }
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `deleteSyncServerCopy`
    // @parity /modules/vescape-core/src/index.ts `deleteSyncServerCopy`
    AsyncFunction("deleteSyncServerCopy") Coroutine { scope: String ->
      val deleteScope = requireNotNull(SyncDeleteScope.byWire[scope]) { "Unknown sync delete scope: $scope" }
      withContext(Dispatchers.IO) { SyncCoordinator.get(context).deleteServerCopy(deleteScope).toMap() }
    }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `requestAppleAuthorizationCode`
    // @platform-diff Sign in with Apple token revocation is iOS-only.
    // @parity /modules/vescape-core/src/index.ts `requestAppleAuthorizationCode`
    AsyncFunction("requestAppleAuthorizationCode") { null as String? }

    // @parity /modules/vescape-core/ios/VescapeSyncModule.swift `openAppUpdate`
    // @platform-diff Android uses the stable Android download route.
    // @parity /modules/vescape-core/src/index.ts `openAppUpdate`
    Function("openAppUpdate") {
      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(AppStatusCoordinator.androidDownloadUrl()))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(intent)
      } catch (e: ActivityNotFoundException) {
        Log.w(TAG, "Cannot open the download route: ${e.message}")
      }
    }
  }

  /**
   * @parity /modules/vescape-core/ios/VescapeSyncModule.swift `emitSyncStatus`
   * @parity /modules/vescape-core/src/index.ts `SyncStatusSnapshot`
   */
  private fun emitSyncStatus(snapshot: SyncStatusSnapshot) {
    emitIfObserved("onSyncStatusChange", snapshot.toMap())
  }
}
