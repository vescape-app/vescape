package expo.modules.vescapecore.database

import expo.modules.vescapecore.telemetry.UNKNOWN_TELEMETRY_BOARD_ID

/**
 * @parity /modules/vescape-core/ios/database/SyncActionLog.swift `TelemetryRangeScope`
 */
sealed class TelemetryRangeScope(val wire: String) {
  data class Board(val boardId: String) : TelemetryRangeScope("board")
  data object Unowned : TelemetryRangeScope("unowned")
  data object All : TelemetryRangeScope("all")

  internal val bucketBoardId: String?
    get() = when (this) {
      is Board -> boardId
      Unowned -> UNKNOWN_TELEMETRY_BOARD_ID
      All -> null
    }

  companion object {
    fun of(boardId: String?, allBoards: Boolean): TelemetryRangeScope = when {
      allBoards -> All
      boardId == null -> Unowned
      else -> Board(boardId)
    }
  }
}

/**
 * @parity /modules/vescape-core/ios/database/SyncActionLog.swift `SyncAction`
 */
sealed class SyncAction {
  data class AppSetting(val key: String) : SyncAction()
  data class Board(val id: String) : SyncAction()
  data class BoardSetting(val boardId: String, val key: String) : SyncAction()
  data class BoardWarning(val boardId: String, val kind: String) : SyncAction()
  data class Alert(val boardId: String, val id: String) : SyncAction()
  data class TuneProfile(val id: String) : SyncAction()
  data class Place(val id: String) : SyncAction()
  data class Favorite(val id: String) : SyncAction()
  data class Accessory(val accessoryId: String) : SyncAction()
  data class AccessoryGroundClearance(val accessoryId: String, val capabilityId: String) : SyncAction()
  data class TelemetryRange(val scope: TelemetryRangeScope, val startMs: Long, val endMs: Long) : SyncAction()
}

/**
 * @parity /modules/vescape-core/ios/database/SyncActionLog.swift `SyncActionLog`
 */
internal object SyncActionLog {
  const val MAX_WIRE_MS = 9_007_199_254_740_991L
  val LOCAL_ONLY_APP_SETTING_PREFIXES = listOf("maintenanceJob.", "wear", "externalBatteryDevice.", "externalIngest.")
  val LOCAL_ONLY_APP_SETTINGS = setOf(
    "audioSource",
    "autoCloseDelayMinutes",
    "autoCloseEnabled",
    "autoConnect",
    "companionPresenceCooldownMinutes",
    "companionPresenceEnabled",
    "directionPointLatitude",
    "directionPointLongitude",
    "lastGpsLatitude",
    "lastGpsLocation",
    "lastGpsLongitude",
    "legalPolicy",
    "navigationPath",
    "selectedBoardId",
    SyncSchema.LAST_SYNCED_AT_KEY,
    "syncOff",
    "syncPlacesEnabled",
    "syncRidesBannerDismissed",
    "syncRidesEnabled",
    "syncWifiOnly",
    "telemetryPollRateHz",
  )

  fun isLocalOnlyAppSetting(key: String): Boolean =
    LOCAL_ONLY_APP_SETTING_PREFIXES.any(key::startsWith) || key in LOCAL_ONLY_APP_SETTINGS

  fun entity(action: SyncAction, deletedAt: Long): SyncActionEntity? = when (action) {
    is SyncAction.AppSetting ->
      if (isLocalOnlyAppSetting(action.key)) null else row("appSetting", null, action.key, deletedAt)
    is SyncAction.Board -> row("board", action.id, null, deletedAt)
    is SyncAction.BoardSetting -> row("boardSetting", action.boardId, action.key, deletedAt)
    is SyncAction.BoardWarning -> row("boardWarning", action.boardId, action.kind, deletedAt)
    is SyncAction.Alert -> row("alert", action.boardId, action.id, deletedAt)
    is SyncAction.TuneProfile -> row("tuneProfile", null, action.id, deletedAt)
    is SyncAction.Place -> row("place", null, action.id, deletedAt)
    is SyncAction.Favorite -> row("favorite", null, action.id, deletedAt)
    is SyncAction.Accessory -> row("accessory", null, action.accessoryId, deletedAt)
    is SyncAction.AccessoryGroundClearance -> row("accessoryGroundClearance", action.accessoryId, action.capabilityId, deletedAt)
    is SyncAction.TelemetryRange -> {
      val startMs = action.startMs.coerceAtLeast(0)
      val endMs = minOf(action.endMs, deletedAt, MAX_WIRE_MS)
      if (startMs > endMs) null
      else SyncActionEntity(
        target = "telemetryRange",
        boardId = (action.scope as? TelemetryRangeScope.Board)?.boardId,
        entityId = null,
        scope = action.scope.wire,
        startMs = startMs,
        endMs = endMs,
        deletedAt = deletedAt,
      )
    }
  }

  private fun row(target: String, boardId: String?, entityId: String?, deletedAt: Long) =
    SyncActionEntity(target = target, boardId = boardId, entityId = entityId, scope = null, startMs = null, endMs = null, deletedAt = deletedAt)
}
