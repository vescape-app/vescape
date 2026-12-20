import ExpoModulesCore
import Foundation
import UIKit

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt
public class VescapeSyncModule: VescapeModuleBase, AnyModule {
  private var syncStatusUnsubscribe: (() -> Void)?
  private var foregroundUnsubscribe: (() -> Void)?

  public override func onStartObserving(event: String) {
    if event == "onSyncStatusChange" {
      emitSyncStatus(SyncCoordinator.shared.statusSnapshot())
      Task { _ = await SyncCoordinator.shared.refreshStatus() }
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VescapeSync")

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeSyncEvents`
    Events("onSyncStatusChange")

    OnCreate {
      self.syncStatusUnsubscribe?()
      self.syncStatusUnsubscribe = SyncCoordinator.shared.addListener { [weak self] snapshot in
        self?.emitSyncStatus(snapshot)
      }
      self.foregroundUnsubscribe?()
      self.foregroundUnsubscribe = FrontendVisibility.shared.addForegroundListener { [weak self] in
        self?.emitSyncStatus(SyncCoordinator.shared.statusSnapshot())
      }
    }

    OnDestroy {
      self.syncStatusUnsubscribe?()
      self.syncStatusUnsubscribe = nil
      self.foregroundUnsubscribe?()
      self.foregroundUnsubscribe = nil
      self.clearObservedEvents()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `provisionDeviceCredential`
    AsyncFunction("provisionDeviceCredential") {
      (serverUrl: String, deviceToken: String, accountId: String) async throws -> [String: Any?] in
      try await NativeAuthCoordinator.shared.provision(
        serverUrl: serverUrl,
        token: deviceToken,
        accountId: accountId
      )
    }

    Function("getDeviceCredentialState") { () throws -> [String: Any?] in
      try NativeAuthCoordinator.shared.stateMap()
    }

    AsyncFunction("revokeDeviceCredential") { () async throws in
      try await NativeAuthCoordinator.shared.revoke()
    }

    Function("clearDeviceCredential") {
      try NativeAuthCoordinator.shared.clear()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `teardownSyncForAccountDeletion`
    // @parity /modules/vescape-core/src/index.ts `teardownSyncForAccountDeletion`
    AsyncFunction("teardownSyncForAccountDeletion") { () async throws in
      try await SyncCoordinator.shared.teardownForAccountDeletion()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `getSyncStatus`
    // @parity /modules/vescape-core/src/index.ts `getSyncStatus`
    AsyncFunction("getSyncStatus") { () async -> [String: Any?] in
      await SyncCoordinator.shared.refreshStatus().toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `triggerSync`
    // @parity /modules/vescape-core/src/index.ts `triggerSync`
    AsyncFunction("triggerSync") { () async in
      await SyncCoordinator.shared.triggerManualSync()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `setSyncWifiOnly`
    // @parity /modules/vescape-core/src/index.ts `setSyncWifiOnly`
    AsyncFunction("setSyncWifiOnly") { (enabled: Bool) async throws -> [String: Any?] in
      try await SyncCoordinator.shared.setWifiOnly(enabled).toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `setSyncEnabled`
    // @parity /modules/vescape-core/src/index.ts `setSyncEnabled`
    AsyncFunction("setSyncEnabled") { (enabled: Bool) async throws -> [String: Any?] in
      try await SyncCoordinator.shared.setSyncEnabled(enabled).toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `setSyncRidesEnabled`
    // @parity /modules/vescape-core/src/index.ts `setSyncRidesEnabled`
    AsyncFunction("setSyncRidesEnabled") { (enabled: Bool) async throws -> [String: Any?] in
      try await SyncCoordinator.shared.setRidesSyncEnabled(enabled).toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `setSyncPlacesEnabled`
    // @parity /modules/vescape-core/src/index.ts `setSyncPlacesEnabled`
    AsyncFunction("setSyncPlacesEnabled") { (enabled: Bool) async throws -> [String: Any?] in
      try await SyncCoordinator.shared.setPlacesSyncEnabled(enabled).toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `deleteSyncServerCopy`
    // @parity /modules/vescape-core/src/index.ts `deleteSyncServerCopy`
    AsyncFunction("deleteSyncServerCopy") { (scope: String) async throws -> [String: Any?] in
      guard let deleteScope = SyncDeleteScope(rawValue: scope) else {
        throw SyncDeleteError(reason: "unknown scope \(scope)")
      }
      return try await SyncCoordinator.shared.deleteServerCopy(deleteScope).toMap()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `requestAppleAuthorizationCode`
    // @parity /modules/vescape-core/src/index.ts `requestAppleAuthorizationCode`
    AsyncFunction("requestAppleAuthorizationCode") { () async throws -> String? in
      try await AppleAuthReauthenticator.shared.requestAuthorizationCode()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `openAppUpdate`
    // @platform-diff iOS uses the stable iOS download route.
    // @parity /modules/vescape-core/src/index.ts `openAppUpdate`
    Function("openAppUpdate") {
      guard let url = URL(string: AppStatusCoordinator.iosDownloadUrl) else { return }
      DispatchQueue.main.async {
        UIApplication.shared.open(url)
      }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSyncModule.kt `emitSyncStatus`
  /// @parity /modules/vescape-core/src/index.ts `SyncStatusSnapshot`
  private func emitSyncStatus(_ snapshot: SyncStatusSnapshot) {
    emitIfObserved("onSyncStatusChange", snapshot.toMap())
  }
}
