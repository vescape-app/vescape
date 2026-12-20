import ExpoModulesCore
import Foundation
import VescapeCore
import os

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt
public class VescapeHistoryModule: VescapeModuleBase, AnyModule {
  private static let frontendOwner = FrontendOwner()

  private let coordinator = BoardSessionController.shared
  private let rideExportCancelled = OSAllocatedUnfairLock(initialState: false)
  private var foregroundUnsubscribe: (() -> Void)?

  public override func onStartObserving(event: String) {
    switch event {
    case "onMaintenanceState":
      emitIfObserved("onMaintenanceState", MaintenanceRunner.shared.snapshot())
    case "onBoardWarnings":
      BoardWarningRegistry.shared.emitSnapshot()
    case "onVescFaults":
      VescFaultCoordinator.shared.emitSnapshot()
    default:
      break
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VescapeHistory")

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeHistoryEvents`
    Events(
      "onRideExportProgress",
      "onMaintenanceState",
      "onBoardWarnings",
      "onVescFaults"
    )

    OnCreate {
      Self.frontendOwner.attach(self) { [weak self] in self?.attachCallbacks() }
      self.foregroundUnsubscribe?()
      self.foregroundUnsubscribe = FrontendVisibility.shared.addForegroundListener { [weak self] in
        self?.emitIfObserved("onMaintenanceState", MaintenanceRunner.shared.snapshot())
      }
    }

    OnDestroy {
      Self.frontendOwner.release(self) {
        MaintenanceRunner.shared.onChange = nil
        BoardWarningRegistry.shared.onChange = nil
        VescFaultCoordinator.shared.onChange = nil
      }
      self.foregroundUnsubscribe?()
      self.foregroundUnsubscribe = nil
      self.clearObservedEvents()
    }

    AsyncFunction("getTelemetryHistory") { (options: [String: Any]) throws -> [[String: Any?]] in
      try withStorageRead(operation: "history_buckets_read", code: "ERR_HISTORY_READ", message: "Could not load ride history") {
        try TelemetryRepository.shared.getHistory(options)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getRideHistoryPage`
    AsyncFunction("getRideHistoryPage") { (options: [String: Any]) throws -> [String: Any?] in
      try withStorageRead(operation: "history_page_read", code: "ERR_HISTORY_READ", message: "Could not load ride history") {
        try RideHistoryRepository.shared.getPage(options)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `countRideHistory`
    AsyncFunction("countRideHistory") { (options: [String: Any]) throws -> Int in
      try withStorageRead(operation: "history_count_read", code: "ERR_HISTORY_READ", message: "Could not count ride history") {
        try RideHistoryRepository.shared.countRides(options)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getRideSession`
    AsyncFunction("getRideSession") { (id: String) throws -> [String: Any?]? in
      try withStorageRead(operation: "history_session_read", code: "ERR_HISTORY_READ", message: "Could not load ride") {
        try RideHistoryRepository.shared.getSession(id)
      }
    }

    AsyncFunction("getTelemetrySamples") { (options: [String: Any]) throws -> [[String: Any?]] in
      try withStorageRead(operation: "history_samples_read", code: "ERR_HISTORY_READ", message: "Could not load ride history") {
        try TelemetryRepository.shared.getSamples(options)
      }
    }

    AsyncFunction("getHistoryRange") { (options: [String: Any]) throws -> [String: Any?] in
      try withStorageRead(operation: "history_range_read", code: "ERR_HISTORY_READ", message: "Could not load ride history") {
        try TelemetryRepository.shared.getRange(options)
      }
    }

    AsyncFunction("getTelemetrySummary") { () throws -> [String: Any?] in
      try withStorageRead(operation: "history_summary_read", code: "ERR_HISTORY_READ", message: "Could not load ride history") {
        try TelemetryRepository.shared.getSummary()
      }
    }

    AsyncFunction("deleteTelemetryRange") { (options: [String: Any]) throws -> Int in
      try withStorageWrite(operation: "telemetry_range_delete", message: "Could not delete telemetry") {
        let result = try TelemetryRepository.shared.deleteRange(options)
        SyncCoordinator.shared.notifyDataChanged()
        return result
      }
    }

    AsyncFunction("clearTelemetryHistory") { () throws in
      try RecordingStorageFailure.requireAvailable()
      defer {
        MaintenanceRunner.shared.onDatabaseReplaced()
        SyncCoordinator.shared.notifyDataChanged()
      }
      try withStorageWrite(operation: "telemetry_clear", message: "Could not clear telemetry") {
        try TelemetryRepository.shared.clearAll()
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRideGpx`
    // @parity /modules/vescape-core/src/index.ts `exportRideGpx`
    AsyncFunction("exportRideGpx") { (options: [String: Any]) throws -> [String: Any] in
      try RecordingStorageFailure.requireAvailable()
      do { return try TelemetryRepository.shared.exportRideGpx(options) }
      catch { throw codedException("ERR_RIDE_EXPORT", "Could not export ride", cause: error) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRideCsv`
    // @parity /modules/vescape-core/src/index.ts `exportRideCsv`
    AsyncFunction("exportRideCsv") { (options: [String: Any]) throws -> [String: Any] in
      try RecordingStorageFailure.requireAvailable()
      do { return try TelemetryRepository.shared.exportRideCsv(options) }
      catch { throw codedException("ERR_RIDE_EXPORT", "Could not export ride", cause: error) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRideFloaty`
    // @parity /modules/vescape-core/src/index.ts `exportRideFloaty`
    AsyncFunction("exportRideFloaty") { (options: [String: Any]) throws -> [String: Any] in
      try RecordingStorageFailure.requireAvailable()
      do { return try TelemetryRepository.shared.exportRideFloaty(options) }
      catch { throw codedException("ERR_RIDE_EXPORT", "Could not export ride", cause: error) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportRides`
    // @parity /modules/vescape-core/src/index.ts `exportRides`
    AsyncFunction("exportRides") { (options: [String: Any]) throws -> [String: Any]? in
      try RecordingStorageFailure.requireAvailable()
      self.rideExportCancelled.withLock { $0 = false }
      do {
        let rides = try RideHistoryRepository.shared.selectedRides(options["selection"] as? [String: Any] ?? [:])
        return try TelemetryRepository.shared.exportRides(
          rides,
          format: try RideBatch.format(options["format"]),
          isCancelled: { self.rideExportCancelled.withLock { $0 } }
        ) { done, total in
          self.sendEvent("onRideExportProgress", ["done": done, "total": total])
        }
      } catch RideBatch.RideBatchError.cancelled {
        return nil
      } catch {
        throw codedException("ERR_RIDE_EXPORT", "Could not export rides", cause: error)
      }
    }

    Function("cancelRideExport") { self.rideExportCancelled.withLock { $0 = true } }

    AsyncFunction("deleteRides") { (selection: [String: Any]) throws -> Int in
      try withStorageWrite(operation: "ride_delete", code: "ERR_RIDE_DELETE", message: "Could not delete rides") {
        try TelemetryRepository.shared.deleteRides(try RideHistoryRepository.shared.selectedRides(selection))
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `exportLiveTelemetryCsv`
    // @parity /modules/vescape-core/src/index.ts `exportLiveTelemetryCsv`
    AsyncFunction("exportLiveTelemetryCsv") { () throws -> [String: Any] in
      do {
        return try RideExport.liveCsv(
          onMainSync { self.coordinator.recentTelemetry() },
          directory: FileManager.default.temporaryDirectory
        )
      } catch {
        throw codedException("ERR_LIVE_EXPORT", "Could not export live telemetry", cause: error)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getFavorites`
    AsyncFunction("getFavorites") { () throws -> [[String: Any?]] in
      try withStorageRead(operation: "favorites_read", code: "ERR_FAVORITES_READ", message: "Could not load Favorites") {
        try TelemetryRepository.shared.getFavorites()
      }
    }

    AsyncFunction("createFavorite") { (options: [String: Any]) throws -> [String: Any?] in
      let favorite = try withStorageWrite(
        operation: "favorite_create",
        code: "ERR_CREATE_FAVORITE",
        message: "Favorite could not be stored"
      ) {
        try TelemetryRepository.shared.createFavorite(options)
      }
      guard let favorite else {
        throw codedException("ERR_CREATE_FAVORITE", "favorite range is invalid")
      }
      SyncCoordinator.shared.notifyDataChanged()
      return favorite
    }

    AsyncFunction("updateFavorite") { (id: String, options: [String: Any]) throws -> [String: Any?] in
      let favorite = try withStorageWrite(
        operation: "favorite_update",
        code: "ERR_UPDATE_FAVORITE",
        message: "Favorite could not be stored"
      ) {
        try TelemetryRepository.shared.updateFavorite(id, options: options)
      }
      guard let favorite else {
        throw codedException("ERR_UPDATE_FAVORITE", "Favorite does not exist or range is invalid")
      }
      SyncCoordinator.shared.notifyDataChanged()
      return favorite
    }

    AsyncFunction("deleteFavorite") { (id: String) throws -> Bool in
      try RecordingStorageFailure.requireAvailable()
      let deleted: Bool
      do {
        deleted = try TelemetryRepository.shared.deleteFavorite(id)
      } catch let error as FavoriteMediaStoreError where error == .cleanupFailed {
        // @parity /src/modules/history/store/favoriteStore.ts `FAVORITE_MEDIA_CLEANUP_ERROR`
        UnexpectedNativeError.report(operation: "favorite_media_delete", category: "file_delete_failed", error: error)
        throw codedException(
          "ERR_DELETE_FAVORITE_MEDIA_CLEANUP",
          "Favorite deleted but its media could not be removed",
          cause: error
        )
      } catch {
        RecordingStorageFailure.report(operation: "favorite_delete", category: "write_failed", error: error)
        throw codedException("ERR_DELETE_FAVORITE", "Favorite could not be deleted", cause: error)
      }
      guard deleted else {
        throw codedException("ERR_DELETE_FAVORITE", "Favorite does not exist")
      }
      SyncCoordinator.shared.notifyDataChanged()
      return true
    }

    AsyncFunction("getFavoriteMedia") { (favoriteId: String) throws -> [[String: Any?]] in
      try withStorageRead(
        operation: "favorite_media_read",
        code: "ERR_FAVORITE_MEDIA_READ",
        message: "Could not load Favorite Media"
      ) {
        try TelemetryRepository.shared.getFavoriteMedia(favoriteId)
      }
    }

    AsyncFunction("importFavoriteMedia") { (options: [String: Any]) throws -> [String: Any?] in
      try RecordingStorageFailure.requireAvailable()
      do { return try TelemetryRepository.shared.importFavoriteMedia(options) }
      catch {
        RecordingStorageFailure.report(operation: "favorite_media_import", category: "write_failed", error: error)
        throw codedException("ERR_IMPORT_FAVORITE_MEDIA", error.localizedDescription, cause: error)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getProfileStatsSnapshot`
    AsyncFunction("getProfileStatsSnapshot") { (options: [String: Any]) throws -> [String: Any?] in
      try withStorageRead(
        operation: "profile_stats_read",
        code: "ERR_PROFILE_STATS_READ",
        message: "Could not load profile stats"
      ) {
        try ProfileStatsRepository.shared.getProfileStatsSnapshot(options)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getDayStats`
    AsyncFunction("getDayStats") { (options: [String: Any]) throws -> [String: Any?] in
      try withStorageRead(operation: "day_stats_read", code: "ERR_PROFILE_STATS_READ", message: "Could not load day stats") {
        try ProfileStatsRepository.shared.getDayStats(options)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getRecentRideStats`
    AsyncFunction("getRecentRideStats") { (sinceMs: Double) throws -> [String: Any?] in
      try withStorageRead(
        operation: "recent_stats_read",
        code: "ERR_PROFILE_STATS_READ",
        message: "Could not load recent ride stats"
      ) {
        try ProfileStatsRepository.shared.getRecentRideStats(sinceMs: Int64(sinceMs))
      }
    }

    Function("reportUiError") { (message: String, source: String?, stack: String?) in
      DiagnosticReporter.shared.reportUiError(message: message, source: source, stack: stack)
    }

    Function("reportDiagnosticTest") { () -> [String: Any?] in
      DiagnosticReporter.shared.reportDiagnosticTest()
    }

    Function("getDiagnosticStatus") { () -> [String: Any?] in
      DiagnosticReporter.shared.status()
    }

    AsyncFunction("getDiagnosticEvents") { (options: [String: Any]) throws -> [[String: Any?]] in
      try withStorageRead(operation: "diagnostic_events_read", message: "Could not read Diagnostic Events") {
        try TelemetryRepository.shared.getDiagnosticEvents(options)
      }
    }

    AsyncFunction("clearDiagnosticEvents") { () throws in
      try withStorageWrite(operation: "diagnostic_events_clear", message: "Could not clear Diagnostic Events") {
        try TelemetryRepository.shared.clearDiagnosticEvents()
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getDiagnosticStats`
    // @parity /modules/vescape-core/src/index.ts `getDiagnosticStats`
    AsyncFunction("getDiagnosticStats") { () throws -> [String: Any] in
      try withStorageRead(operation: "diagnostic_stats_read", message: "Could not read diagnostic stats") {
        try DiagnosticStats.collect()
      }
    }

    AsyncFunction("getDatabaseSizeBytes") { () throws -> Int in
      try withStorageRead(operation: "database_size_read", message: "Could not read database size") {
        Int(try VescapeDatabase.databaseSizeBytes())
      }
    }

    AsyncFunction("backupDatabase") { () throws -> [String: Any?] in
      try RecordingStorageFailure.requireAvailable()
      do { return try DatabaseBackupManager.createBackup() }
      catch { throw codedException("ERR_BACKUP_DATABASE", error.localizedDescription, cause: error) }
    }

    AsyncFunction("restoreDatabase") { (uri: String) async throws in
      do {
        try await DatabaseRestoreCoordinator.restore(uri: uri, coordinator: self.coordinator)
      } catch {
        throw codedException("ERR_RESTORE_DATABASE", error.localizedDescription, cause: error)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getMaintenanceState`
    // @parity /modules/vescape-core/src/index.ts `getMaintenanceState`
    Function("getMaintenanceState") { () -> [String: Any?] in MaintenanceRunner.shared.snapshot() }

    AsyncFunction("getBoardWarnings") { () throws -> [[String: Any?]] in
      try withStorageRead(operation: "board_warnings_read", message: "Could not read Board Warnings") {
        try BoardWarningRegistry.shared.allWarnings().map { $0.toMap() }
      }
    }

    AsyncFunction("clearBoardWarning") { (boardId: String, kind: String) throws in
      try withStorageWrite(operation: "board_warning_clear", message: "Could not clear Board Warning") {
        try BoardWarningRegistry.shared.clearWarning(boardId: boardId, kind: kind)
      }
    }

    AsyncFunction("clearAllBoardWarnings") { (boardId: String) throws in
      try withStorageWrite(operation: "board_warnings_clear", message: "Could not clear Board Warnings") {
        try BoardWarningRegistry.shared.clearAllWarnings(boardId: boardId)
      }
    }

    AsyncFunction("devInjectBoardWarning") { (boardId: String, kind: String, severity: String, payloadJson: String) throws in
      try RecordingStorageFailure.requireAvailable()
      BoardWarningRegistry.shared.reportFinding(
        boardId: boardId,
        kind: kind,
        severity: try BoardWarningSeverity.fromWire(severity),
        payloadJson: payloadJson
      )
    }

    AsyncFunction("devReportCleanBoardWarning") { (boardId: String, kind: String) throws in
      try RecordingStorageFailure.requireAvailable()
      BoardWarningRegistry.shared.reportCleanEvaluation(boardId: boardId, kind: kind)
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getVescFaults`
    // @parity /modules/vescape-core/src/index.ts `getVescFaults`
    AsyncFunction("getVescFaults") { () throws -> [[String: Any?]] in
      try withStorageRead(operation: "vesc_faults_read", message: "Could not read VESC Faults") {
        try VescFaultCoordinator.shared.allFaults().map { $0.toMap() }
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `setVescFaultDismissed`
    // @parity /modules/vescape-core/src/index.ts `setVescFaultDismissed`
    AsyncFunction("setVescFaultDismissed") { (id: String, dismissed: Bool) throws in
      try withStorageWrite(operation: "vesc_fault_dismiss", message: "Could not update VESC Fault") {
        try VescFaultCoordinator.shared.setDismissed(id: id, dismissed: dismissed)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `getVescFaultCapture`
    // @parity /modules/vescape-core/src/index.ts `getVescFaultCapture`
    AsyncFunction("getVescFaultCapture") { (occurrenceId: String) throws -> [String: Any?]? in
      try withStorageRead(operation: "vesc_fault_capture_read", message: "Could not read VESC Fault Capture") {
        let captures = VescFaultCaptureCoordinator.shared
        guard let capture = try captures.capture(occurrenceId) else { return nil }
        var payload = capture.toMap()
        payload["samples"] = try captures.samples(occurrenceId).map { $0.toMap() }
        return payload
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `readVescFaultLog`
    // @parity /modules/vescape-core/src/index.ts `readVescFaultLog`
    AsyncFunction("readVescFaultLog") { (boardId: String, promise: Promise) in
      MainActor.assumeIsolated {
        self.coordinator.readVescFaultLog(
          boardId: boardId,
          onSuccess: { promise.resolve($0) },
          onError: { promise.reject($0, $1) }
        )
      }
    }.runOnQueue(.main)
  }

  private func attachCallbacks() {
    MaintenanceRunner.shared.onChange = { [weak self] state in
      self?.emitIfObserved("onMaintenanceState", state)
    }
    BoardWarningRegistry.shared.onChange = { [weak self] boardId, warnings in
      self?.sendBoardWarnings(boardId, warnings)
    }
    VescFaultCoordinator.shared.onChange = { [weak self] boardId, faults in
      self?.sendVescFaults(boardId, faults)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `attachCallbacks`
  /// @parity /modules/vescape-core/src/index.ts `BoardWarningsEvent`
  private func sendBoardWarnings(_ boardId: String, _ warnings: [BoardWarning]) {
    emitIfObserved("onBoardWarnings", ["boardId": boardId, "warnings": warnings.map { $0.toMap() }])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeHistoryModule.kt `attachCallbacks`
  /// @parity /modules/vescape-core/src/index.ts `VescFaultsEvent`
  private func sendVescFaults(_ boardId: String, _ faults: [VescFaultOccurrence]) {
    emitIfObserved("onVescFaults", ["boardId": boardId, "faults": faults.map { $0.toMap() }])
  }
}
