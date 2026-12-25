import Foundation
import GRDB

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncActionLog.kt `TelemetryRangeScope`
enum TelemetryRangeScope: Equatable {
  case board(String)
  case unowned
  case all

  init(boardId: String?, allBoards: Bool) {
    if allBoards { self = .all } else if let boardId { self = .board(boardId) } else { self = .unowned }
  }

  var wire: String {
    switch self {
    case .board: return "board"
    case .unowned: return "unowned"
    case .all: return "all"
    }
  }

  var boardId: String? {
    if case .board(let id) = self { return id }
    return nil
  }

  var bucketBoardId: String? {
    switch self {
    case .board(let id): return id
    case .unowned: return UNKNOWN_TELEMETRY_BOARD_ID
    case .all: return nil
    }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncActionLog.kt `SyncAction`
enum SyncAction: Equatable {
  case appSetting(key: String)
  case board(id: String)
  case boardSetting(boardId: String, key: String)
  case boardWarning(boardId: String, kind: String)
  case alert(boardId: String, id: String)
  case tuneProfile(id: String)
  case place(id: String)
  case favorite(id: String)
  case accessory(accessoryId: String)
  case accessoryGroundClearance(accessoryId: String, capabilityId: String)
  case telemetryRange(scope: TelemetryRangeScope, startMs: Int64, endMs: Int64)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/SyncActionLog.kt `SyncActionLog`
/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `recordSyncAction`
enum SyncActionLog {
  static let maxWireMs: Int64 = 9_007_199_254_740_991
  static let localOnlyAppSettingPrefixes = ["maintenanceJob.", "wear", "externalBatteryDevice.", "externalIngest."]
  static let localOnlyAppSettings: Set<String> = [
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
    SyncSchema.lastSyncedAtKey,
    "syncOff",
    "syncPlacesEnabled",
    "syncRidesBannerDismissed",
    "syncRidesEnabled",
    "syncWifiOnly",
    "telemetryPollRateHz",
  ]

  static func isLocalOnlyAppSetting(_ key: String) -> Bool {
    localOnlyAppSettingPrefixes.contains(where: key.hasPrefix) || localOnlyAppSettings.contains(key)
  }

  static func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

  static func record(_ db: Database, _ action: SyncAction, deletedAt: Int64 = nowMs()) throws {
    let target: String
    var boardId: String?
    var entityId: String?
    var scope: String?
    var startMs: Int64?
    var endMs: Int64?
    switch action {
    case .appSetting(let key):
      if isLocalOnlyAppSetting(key) { return }
      (target, entityId) = ("appSetting", key)
    case .board(let id): (target, boardId) = ("board", id)
    case .boardSetting(let board, let key): (target, boardId, entityId) = ("boardSetting", board, key)
    case .boardWarning(let board, let kind): (target, boardId, entityId) = ("boardWarning", board, kind)
    case .alert(let board, let id): (target, boardId, entityId) = ("alert", board, id)
    case .tuneProfile(let id): (target, entityId) = ("tuneProfile", id)
    case .place(let id): (target, entityId) = ("place", id)
    case .favorite(let id): (target, entityId) = ("favorite", id)
    case .accessory(let id): (target, entityId) = ("accessory", id)
    case .accessoryGroundClearance(let accessoryId, let capabilityId):
      (target, boardId, entityId) = ("accessoryGroundClearance", accessoryId, capabilityId)
    case .telemetryRange(let rangeScope, let start, let end):
      let clampedStart = max(start, 0)
      let clampedEnd = min(end, deletedAt, maxWireMs)
      if clampedStart > clampedEnd { return }
      (target, boardId, scope, startMs, endMs) = ("telemetryRange", rangeScope.boardId, rangeScope.wire, clampedStart, clampedEnd)
    }
    try db.execute(
      sql: "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      arguments: [target, boardId, entityId, scope, startMs, endMs, deletedAt]
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/database/VescapeDao.kt `recordTelemetryRangeDeletes`
  static func recordTelemetryRangeDeletes(
    _ db: Database, scope: TelemetryRangeScope, ranges: [TelemetryTimeRange], nowMs: Int64 = nowMs()
  ) throws {
    for range in ranges {
      let touched = try Int64.fetchOne(
        db,
        sql: """
          SELECT MAX(updated_at) FROM telemetry_minute_buckets
          WHERE last_sample_at_ms >= ? AND first_sample_at_ms <= ? AND (? IS NULL OR board_id = ?)
          """,
        arguments: [range.startMs, range.endMs, scope.bucketBoardId, scope.bucketBoardId]
      ) ?? nowMs
      try record(db, .telemetryRange(scope: scope, startMs: range.startMs, endMs: range.endMs), deletedAt: max(nowMs, touched))
    }
  }
}
