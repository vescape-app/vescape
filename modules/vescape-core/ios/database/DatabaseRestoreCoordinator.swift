import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/DatabaseRestoreCoordinator.kt
enum DatabaseRestoreCoordinator {
  static func restore(uri: String, coordinator: BoardSessionController = .shared) async throws {
    onMainSync {
      coordinator.stopScan()
      coordinator.connects.stop(byRider: false)
      coordinator.stopLocationUpdates()
    }
    do {
      try await Task.detached(priority: .userInitiated) {
        try DatabaseBackupManager.restoreBackup(uriString: uri)
      }.value
      await resetPostRestoreState(coordinator)
      onMain {
        coordinator.pushWatchLastBattery()
        coordinator.pushStandaloneColdState()
      }
    } catch {
      await resetPostRestoreState(coordinator)
      throw error
    }
  }

  private static func resetPostRestoreState(_ coordinator: BoardSessionController) async {
    MaintenanceRunner.shared.onDatabaseReplaced()
    await SyncCoordinator.shared.onDatabaseReplaced()
    ExternalBatterySessionController.shared.load()
    onMain {
      coordinator.connects.linkedBoardsChanged()
      coordinator.connects.launch()
    }
  }
}
