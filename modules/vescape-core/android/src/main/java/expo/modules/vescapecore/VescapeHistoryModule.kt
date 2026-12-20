package expo.modules.vescapecore

import app.vescape.core.warnings.BoardWarningSeverity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.vescapecore.database.DATABASE_NAME
import expo.modules.vescapecore.database.DatabaseBackupManager
import expo.modules.vescapecore.database.DatabaseRestoreCoordinator
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.diagnostics.DiagnosticStats
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import expo.modules.vescapecore.faults.VescFaultCaptureCoordinator
import expo.modules.vescapecore.faults.VescFaultCoordinator
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.runtime.FrontendOwner
import expo.modules.vescapecore.runtime.FrontendVisibility
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.sync.SyncCoordinator
import expo.modules.vescapecore.telemetry.FavoriteMediaCleanupException
import expo.modules.vescapecore.telemetry.MaintenanceRunner
import expo.modules.vescapecore.telemetry.ProfileStatsRepository
import expo.modules.vescapecore.telemetry.RideBatch
import expo.modules.vescapecore.telemetry.RideExport
import expo.modules.vescapecore.telemetry.RideHistoryRepository
import expo.modules.vescapecore.telemetry.TelemetryRepository
import expo.modules.vescapecore.warnings.BoardWarningRegistry
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicBoolean

/**
 * @parity /modules/vescape-core/ios/VescapeHistoryModule.swift
 */
class VescapeHistoryModule : VescapeModuleBase() {
  private val rideExportCancelled = AtomicBoolean(false)
  private var foregroundUnsub: (() -> Unit)? = null

  override fun definition() = ModuleDefinition {
    Name("VescapeHistory")

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeHistoryEvents`
    observeEvents(*HISTORY_EVENTS) { event ->
      when (event) {
        "onMaintenanceState" -> emitIfObserved("onMaintenanceState", MaintenanceRunner.snapshot())
        "onBoardWarnings" -> moduleScope.launch { BoardWarningRegistry.get(appCtx).emitSnapshot() }
        "onVescFaults" -> moduleScope.launch { VescFaultCoordinator.get(appCtx).emitSnapshot() }
      }
    }

    OnCreate {
      frontendOwner.attach(this@VescapeHistoryModule, ::attachCallbacks)
      foregroundUnsub = FrontendVisibility.addForegroundListener {
        emitIfObserved("onMaintenanceState", MaintenanceRunner.snapshot())
      }
    }

    OnDestroy {
      frontendOwner.release(this@VescapeHistoryModule) {
        MaintenanceRunner.onChange = null
        BoardWarningRegistry.get(appCtx).onChange = null
        VescFaultCoordinator.get(appCtx).onChange = null
      }
      foregroundUnsub?.invoke()
      foregroundUnsub = null
      teardownBase()
    }

    AsyncFunction("getTelemetryHistory") Coroutine { options: Map<String, Any?> ->
      withStorageRead("history_buckets_read", "ERR_HISTORY_READ", "Could not load ride history") {
        TelemetryRepository.get(appCtx).getHistory(options)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getRideHistoryPage`
    AsyncFunction("getRideHistoryPage") Coroutine { options: Map<String, Any?> ->
      withStorageRead("history_page_read", "ERR_HISTORY_READ", "Could not load ride history") {
        RideHistoryRepository.get(appCtx).getPage(options)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `countRideHistory`
    AsyncFunction("countRideHistory") Coroutine { options: Map<String, Any?> ->
      withStorageRead("history_count_read", "ERR_HISTORY_READ", "Could not count ride history") {
        RideHistoryRepository.get(appCtx).countRides(options)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getRideSession`
    AsyncFunction("getRideSession") Coroutine { id: String ->
      withStorageRead("history_session_read", "ERR_HISTORY_READ", "Could not load ride") {
        RideHistoryRepository.get(appCtx).getSession(id)
      }
    }

    AsyncFunction("getTelemetrySamples") Coroutine { options: Map<String, Any?> ->
      withStorageRead("history_samples_read", "ERR_HISTORY_READ", "Could not load ride history") {
        TelemetryRepository.get(appCtx).getSamples(options)
      }
    }

    AsyncFunction("getHistoryRange") Coroutine { options: Map<String, Any?> ->
      withStorageRead("history_range_read", "ERR_HISTORY_READ", "Could not load ride history") {
        TelemetryRepository.get(appCtx).getRange(options)
      }
    }

    AsyncFunction("getTelemetrySummary") Coroutine { ->
      withStorageRead("history_summary_read", "ERR_HISTORY_READ", "Could not load ride history") {
        TelemetryRepository.get(appCtx).getSummary()
      }
    }

    AsyncFunction("deleteTelemetryRange") Coroutine { options: Map<String, Any?> ->
      withStorageWrite("telemetry_range_delete", message = "Could not delete telemetry") {
        TelemetryRepository.get(appCtx).deleteRange(options).also {
          SyncCoordinator.get(appCtx).notifyDataChanged()
        }
      }
    }

    AsyncFunction("clearTelemetryHistory") Coroutine { ->
      RecordingStorageFailure.requireAvailable()
      try {
        withStorageWrite("telemetry_clear", message = "Could not clear telemetry") {
          TelemetryRepository.get(appCtx).clearAll()
        }
      } finally {
        MaintenanceRunner.onDatabaseReplaced()
        SyncCoordinator.get(appCtx).notifyDataChanged()
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRideGpx`
    // @parity /modules/vescape-core/src/index.ts `exportRideGpx`
    AsyncFunction("exportRideGpx") Coroutine { options: Map<String, Any?> ->
      RecordingStorageFailure.requireAvailable()
      try {
        TelemetryRepository.get(appCtx).exportRideGpx(options)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        throw CodedException("ERR_RIDE_EXPORT", "Could not export ride", error)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRideCsv`
    // @parity /modules/vescape-core/src/index.ts `exportRideCsv`
    AsyncFunction("exportRideCsv") Coroutine { options: Map<String, Any?> ->
      RecordingStorageFailure.requireAvailable()
      try {
        TelemetryRepository.get(appCtx).exportRideCsv(options)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        throw CodedException("ERR_RIDE_EXPORT", "Could not export ride", error)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRideFloaty`
    // @parity /modules/vescape-core/src/index.ts `exportRideFloaty`
    AsyncFunction("exportRideFloaty") Coroutine { options: Map<String, Any?> ->
      RecordingStorageFailure.requireAvailable()
      try {
        TelemetryRepository.get(appCtx).exportRideFloaty(options)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        throw CodedException("ERR_RIDE_EXPORT", "Could not export ride", error)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportRides`
    // @parity /modules/vescape-core/src/index.ts `exportRides`
    AsyncFunction("exportRides") Coroutine { options: Map<String, Any?> ->
      RecordingStorageFailure.requireAvailable()
      rideExportCancelled.set(false)
      try {
        @Suppress("UNCHECKED_CAST")
        val selection = options["selection"] as? Map<String, Any?> ?: emptyMap()
        val rides = RideHistoryRepository.get(appCtx).selectedRides(selection)
        TelemetryRepository.get(appCtx).exportRides(rides, RideBatch.format(options["format"]), rideExportCancelled::get) { done, total ->
          mainHandler.post { sendEvent("onRideExportProgress", mapOf("done" to done, "total" to total)) }
        }
      } catch (_: RideBatch.Cancelled) {
        null
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        throw CodedException("ERR_RIDE_EXPORT", "Could not export rides", error)
      }
    }

    Function("cancelRideExport") { rideExportCancelled.set(true) }

    AsyncFunction("deleteRides") Coroutine { selection: Map<String, Any?> ->
      withStorageWrite("ride_delete", "ERR_RIDE_DELETE", "Could not delete rides") {
        TelemetryRepository.get(appCtx).deleteRides(RideHistoryRepository.get(appCtx).selectedRides(selection))
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `exportLiveTelemetryCsv`
    // @parity /modules/vescape-core/src/index.ts `exportLiveTelemetryCsv`
    AsyncFunction("exportLiveTelemetryCsv") Coroutine { ->
      try {
        withContext(Dispatchers.IO) {
          RideExport.liveCsv(BoardSessionHost.recentTelemetry(), appCtx.cacheDir)
        }
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        throw CodedException("ERR_LIVE_EXPORT", "Could not export live telemetry", error)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getFavorites`
    AsyncFunction("getFavorites") Coroutine { ->
      withStorageRead("favorites_read", "ERR_FAVORITES_READ", "Could not load Favorites") {
        TelemetryRepository.get(appCtx).getFavorites()
      }
    }

    AsyncFunction("createFavorite") Coroutine { options: Map<String, Any?> ->
      val favorite = withStorageWrite("favorite_create", "ERR_CREATE_FAVORITE", "Favorite could not be stored") {
        TelemetryRepository.get(appCtx).createFavorite(options)
      }
      favorite?.also { SyncCoordinator.get(appCtx).notifyDataChanged() }
        ?: throw CodedException("ERR_CREATE_FAVORITE", "favorite range is invalid", null)
    }

    AsyncFunction("updateFavorite") Coroutine { id: String, options: Map<String, Any?> ->
      val favorite = withStorageWrite("favorite_update", "ERR_UPDATE_FAVORITE", "Favorite could not be stored") {
        TelemetryRepository.get(appCtx).updateFavorite(id, options)
      }
      favorite?.also { SyncCoordinator.get(appCtx).notifyDataChanged() }
        ?: throw CodedException("ERR_UPDATE_FAVORITE", "Favorite does not exist or range is invalid", null)
    }

    AsyncFunction("deleteFavorite") Coroutine { id: String ->
      RecordingStorageFailure.requireAvailable()
      val deleted = try {
        TelemetryRepository.get(appCtx).deleteFavorite(id)
      } catch (error: CancellationException) {
        throw error
      } catch (error: FavoriteMediaCleanupException) {
        // @parity /src/modules/history/store/favoriteStore.ts `FAVORITE_MEDIA_CLEANUP_ERROR`
        UnexpectedNativeError.report("favorite_media_delete", "file_delete_failed", error)
        throw CodedException(
          "ERR_DELETE_FAVORITE_MEDIA_CLEANUP",
          "Favorite deleted but its media could not be removed",
          error,
        )
      } catch (error: Throwable) {
        RecordingStorageFailure.report("favorite_delete", "write_failed", error)
        throw CodedException("ERR_DELETE_FAVORITE", "Favorite could not be deleted", error)
      }
      if (!deleted) throw CodedException("ERR_DELETE_FAVORITE", "Favorite does not exist", null)
      SyncCoordinator.get(appCtx).notifyDataChanged()
      true
    }

    AsyncFunction("getFavoriteMedia") Coroutine { favoriteId: String ->
      withStorageRead("favorite_media_read", "ERR_FAVORITE_MEDIA_READ", "Could not load Favorite Media") {
        TelemetryRepository.get(appCtx).getFavoriteMedia(favoriteId)
      }
    }

    AsyncFunction("importFavoriteMedia") Coroutine { options: Map<String, Any?> ->
      withStorageWrite("favorite_media_import", "ERR_IMPORT_FAVORITE_MEDIA", "Could not save Favorite Media") {
        TelemetryRepository.get(appCtx).importFavoriteMedia(options)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getProfileStatsSnapshot`
    AsyncFunction("getProfileStatsSnapshot") Coroutine { options: Map<String, Any?> ->
      withStorageRead("profile_stats_read", "ERR_PROFILE_STATS_READ", "Could not load profile stats") {
        ProfileStatsRepository.get(appCtx).getProfileStatsSnapshot(options)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getDayStats`
    AsyncFunction("getDayStats") Coroutine { options: Map<String, Any?> ->
      withStorageRead("day_stats_read", "ERR_PROFILE_STATS_READ", "Could not load day stats") {
        ProfileStatsRepository.get(appCtx).getDayStats(options)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getRecentRideStats`
    AsyncFunction("getRecentRideStats") Coroutine { sinceMs: Double ->
      withStorageRead("recent_stats_read", "ERR_PROFILE_STATS_READ", "Could not load recent ride stats") {
        ProfileStatsRepository.get(appCtx).getRecentRideStats(sinceMs.toLong())
      }
    }

    Function("reportUiError") { message: String, source: String?, stack: String? ->
      DiagnosticReporter.get(appCtx).capture(
        "ui_error",
        mapOf("operation" to "ui", "message" to message, "source" to source, "stack" to stack),
      )
    }

    Function("reportDiagnosticTest") {
      val reporter = DiagnosticReporter.get(appCtx)
      reporter.capture(
        "diagnostic_test",
        mapOf("operation" to "dev_diagnostics", "source" to "settings_dev", "message" to "Manual diagnostic test"),
      )
      reporter.status()
    }

    Function("getDiagnosticStatus") { DiagnosticReporter.get(appCtx).status() }

    AsyncFunction("getDiagnosticEvents") Coroutine { options: Map<String, Any?> ->
      withStorageRead("diagnostic_events_read", message = "Could not read Diagnostic Events") {
        TelemetryRepository.get(appCtx).getDiagnosticEvents(options)
      }
    }

    AsyncFunction("clearDiagnosticEvents") Coroutine { ->
      withStorageWrite("diagnostic_events_clear", message = "Could not clear Diagnostic Events") {
        TelemetryRepository.get(appCtx).clearDiagnosticEvents()
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getDiagnosticStats`
    // @parity /modules/vescape-core/src/index.ts `getDiagnosticStats`
    AsyncFunction("getDiagnosticStats") Coroutine { ->
      withStorageRead("diagnostic_stats_read", message = "Could not read diagnostic stats") {
        DiagnosticStats.collect(context)
      }
    }

    AsyncFunction("getDatabaseSizeBytes") Coroutine { ->
      withStorageRead("database_size_read", message = "Could not read database size") {
        VescapeDatabase.databaseSizeBytes(appCtx.getDatabasePath(DATABASE_NAME))
      }
    }

    AsyncFunction("backupDatabase") Coroutine { ->
      RecordingStorageFailure.requireAvailable()
      withContext(Dispatchers.IO) {
        try {
          DatabaseBackupManager.createBackup(appCtx)
        } catch (error: CancellationException) {
          throw error
        } catch (error: Exception) {
          throw CodedException("ERR_BACKUP_DATABASE", error.message, error)
        }
      }
    }

    AsyncFunction("restoreDatabase") Coroutine { uri: String ->
      try {
        DatabaseRestoreCoordinator.restore(appCtx, uri)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        throw CodedException("ERR_RESTORE_DATABASE", error.message, error)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getMaintenanceState`
    // @parity /modules/vescape-core/src/index.ts `getMaintenanceState`
    Function("getMaintenanceState") { MaintenanceRunner.snapshot() }

    AsyncFunction("getBoardWarnings") Coroutine { ->
      withStorageRead("board_warnings_read", message = "Could not read Board Warnings") {
        BoardWarningRegistry.get(appCtx).allWarnings().map { it.toMap() }
      }
    }

    AsyncFunction("clearBoardWarning") Coroutine { boardId: String, kind: String ->
      withStorageWrite("board_warning_clear", message = "Could not clear Board Warning") {
        BoardWarningRegistry.get(appCtx).clearWarning(boardId, kind)
      }
    }

    AsyncFunction("clearAllBoardWarnings") Coroutine { boardId: String ->
      withStorageWrite("board_warnings_clear", message = "Could not clear Board Warnings") {
        BoardWarningRegistry.get(appCtx).clearAllWarnings(boardId)
      }
    }

    AsyncFunction("devInjectBoardWarning") Coroutine {
      boardId: String, kind: String, severity: String, payloadJson: String ->
      RecordingStorageFailure.requireAvailable()
      BoardWarningRegistry.get(appCtx)
        .reportFinding(boardId, kind, BoardWarningSeverity.fromWire(severity), payloadJson)
    }

    AsyncFunction("devReportCleanBoardWarning") Coroutine { boardId: String, kind: String ->
      RecordingStorageFailure.requireAvailable()
      BoardWarningRegistry.get(appCtx).reportCleanEvaluation(boardId, kind)
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getVescFaults`
    // @parity /modules/vescape-core/src/index.ts `getVescFaults`
    AsyncFunction("getVescFaults") Coroutine { ->
      withStorageRead("vesc_faults_read", message = "Could not read VESC Faults") {
        VescFaultCoordinator.get(appCtx).allFaults().map { it.toMap() }
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `setVescFaultDismissed`
    // @parity /modules/vescape-core/src/index.ts `setVescFaultDismissed`
    AsyncFunction("setVescFaultDismissed") Coroutine { id: String, dismissed: Boolean ->
      withStorageWrite("vesc_fault_dismiss", message = "Could not update VESC Fault") {
        VescFaultCoordinator.get(appCtx).setDismissed(id, dismissed)
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `getVescFaultCapture`
    // @parity /modules/vescape-core/src/index.ts `getVescFaultCapture`
    AsyncFunction("getVescFaultCapture") Coroutine { occurrenceId: String ->
      withStorageRead("vesc_fault_capture_read", message = "Could not read VESC Fault Capture") {
        val captures = VescFaultCaptureCoordinator.get(appCtx)
        captures.capture(occurrenceId)?.let { capture ->
          capture.toMap() + mapOf("samples" to captures.samples(occurrenceId).map { it.toMap() })
        }
      }
    }

    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `readVescFaultLog`
    // @parity /modules/vescape-core/src/index.ts `readVescFaultLog`
    AsyncFunction("readVescFaultLog") { boardId: String, promise: Promise ->
      mainHandler.post {
        BoardSessionHost.readVescFaultLog(
          boardId,
          onSuccess = { promise.resolve(it) },
          onError = { code, message -> promise.reject(code, message, null) },
        )
      }
    }
  }

  private fun attachCallbacks() {
    MaintenanceRunner.onChange = { state -> emitIfObserved("onMaintenanceState", state) }
    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `sendBoardWarnings`
    // @parity /modules/vescape-core/src/index.ts `BoardWarningsEvent`
    BoardWarningRegistry.get(appCtx).onChange = { boardId, warnings ->
      emitIfObserved("onBoardWarnings", mapOf("boardId" to boardId, "warnings" to warnings.map { it.toMap() }))
    }
    // @parity /modules/vescape-core/ios/VescapeHistoryModule.swift `sendVescFaults`
    // @parity /modules/vescape-core/src/index.ts `VescFaultsEvent`
    VescFaultCoordinator.get(appCtx).onChange = { boardId, faults ->
      emitIfObserved("onVescFaults", mapOf("boardId" to boardId, "faults" to faults.map { it.toMap() }))
    }
  }

  private companion object {
    val frontendOwner = FrontendOwner()
    val HISTORY_EVENTS = arrayOf(
      "onRideExportProgress",
      "onMaintenanceState",
      "onBoardWarnings",
      "onVescFaults",
    )
  }
}
