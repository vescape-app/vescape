package expo.modules.vescapecore.sync

import android.content.Context
import expo.modules.vescapecore.externalbattery.EXTERNAL_BATTERY_KEY_PREFIX
import expo.modules.vescapecore.externalbattery.ExternalBatterySessionManager
import expo.modules.vescapecore.navigation.NavigationController
import expo.modules.vescapecore.service.CoreForegroundService
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.AppDataScope
import expo.modules.vescapecore.telemetry.MaintenanceRunner

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullFanOut.swift
 */
internal object SyncPullFanOut {
  private const val REROUTE_DISTANCE_KEY = "navigationRerouteDistanceMeters"

  private val BOARD_DATA_TABLES = setOf(SyncTable.BOARDS, SyncTable.BOARD_SETTINGS, SyncTable.ALERTS)

  private val HISTORY_TABLES = setOf(
    SyncTable.TELEMETRY_CHUNKS,
    SyncTable.RIDE_TRACK_POINTS,
    SyncTable.TELEMETRY_MINUTE_BUCKETS,
    SyncTable.TELEMETRY_MARKERS,
    SyncTable.FAVORITES,
  )

  fun scopes(tables: Set<SyncTable>): Set<AppDataScope> = tables.mapNotNullTo(LinkedHashSet(), ::scope)

  fun historyChanged(tables: Set<SyncTable>): Boolean = tables.any { it in HISTORY_TABLES }

  private fun scope(table: SyncTable): AppDataScope? = when (table) {
    SyncTable.APP_SETTINGS -> AppDataScope.SETTINGS
    SyncTable.BOARDS, SyncTable.BOARD_SETTINGS -> AppDataScope.BOARDS
    SyncTable.ALERTS -> AppDataScope.ALERTS
    SyncTable.TUNE_PROFILES -> AppDataScope.TUNE_PROFILES
    SyncTable.PRIVACY_ZONES -> AppDataScope.PRIVACY_ZONES
    SyncTable.ACCESSORIES,
    SyncTable.ACCESSORY_BRAKE_LIGHT,
    SyncTable.ACCESSORY_CAPABILITY_SETTINGS,
    SyncTable.ACCESSORY_GROUND_CLEARANCE -> AppDataScope.ACCESSORIES
    SyncTable.BOARD_WARNINGS -> AppDataScope.BOARD_WARNINGS
    SyncTable.VESC_FAULT_OCCURRENCES,
    SyncTable.VESC_FAULT_CAPTURES,
    SyncTable.VESC_FAULT_CAPTURE_SAMPLES -> AppDataScope.VESC_FAULTS
    SyncTable.BOARD_CONFIG_SCHEMAS, SyncTable.BOARD_CONFIG_REVISIONS -> AppDataScope.BOARD_CONFIG_REVISIONS
    SyncTable.FAVORITES,
    SyncTable.TELEMETRY_CHUNKS,
    SyncTable.RIDE_TRACK_POINTS,
    SyncTable.TELEMETRY_MINUTE_BUCKETS,
    SyncTable.TELEMETRY_MARKERS,
    SyncTable.DIAGNOSTIC_EVENTS,
    SyncTable.DELETE_ACTIONS -> null
  }

  suspend fun apply(context: Context, result: SyncPullResult) {
    val appContext = context.applicationContext
    val tables = result.mutatedTables
    if (SyncTable.APP_SETTINGS in tables) {
      CoreForegroundService.reloadTelemetrySettings(appContext)
      CoreForegroundService.reloadAlertRules(appContext)
      if (REROUTE_DISTANCE_KEY in result.mutatedSettingKeys) {
        NavigationController.get(appContext).reloadRerouteDistance()
      }
      if (result.mutatedSettingKeys.any { it.startsWith(EXTERNAL_BATTERY_KEY_PREFIX) }) {
        ExternalBatterySessionManager.load(appContext)
      }
      result.mutatedSettingKeys.forEach { MaintenanceRunner.onSettingChanged(it) }
    }
    if (tables.any { it in BOARD_DATA_TABLES }) {
      CoreForegroundService.reloadAlertRules(appContext)
      CoreForegroundService.reloadBoardData()
    }
    if (SyncTable.PRIVACY_ZONES in tables) {
      CoreForegroundService.reloadPrivacyZonesIntoRecorder(appContext)
    }
    if (SyncTable.TELEMETRY_CHUNKS in tables) {
      MaintenanceRunner.invalidateRideSummaries(appContext)
    }
    if (historyChanged(tables)) {
      MaintenanceRunner.notifyHistoryChanged()
    }
    scopes(tables).forEach { AppDataRepository.notifyDataChanged(it, triggerSync = false) }
  }
}
