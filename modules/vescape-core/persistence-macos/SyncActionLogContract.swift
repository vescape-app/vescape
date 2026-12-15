import Foundation
import GRDB

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/database/SyncActionLogHostTest.kt
func runSyncActionLogContract() throws {
  let fixture = try JSONSerialization.jsonObject(
    with: Data(contentsOf: root.appendingPathComponent("shared/sync-action-log-contract.json"))
  ) as! [String: Any]
  try require(fixture["scenario"] as? String == "sync-action-log", "Sync Action Log scenario")
  func range(_ key: String) -> TelemetryTimeRange {
    let value = fixture[key] as! [String: Any]
    return TelemetryTimeRange(startMs: (value["fromMs"] as! NSNumber).int64Value, endMs: (value["toMs"] as! NSNumber).int64Value)
  }
  let queue = try DatabaseQueue()
  try VescapeDatabase.migrator.migrate(queue)
  try queue.write { db in
    for statement in fixture["seed"] as! [String] { try db.execute(sql: statement) }
  }
  let startedAt = SyncActionLog.nowMs()

  let settings = BoardSettingsPersistence(writer: queue)
  try settings.deleteSetting("units")
  try settings.deleteSetting("maintenanceJob.cleanup")
  try settings.deleteSetting("missing")
  try BoardConfigStore(dbWriter: queue).clearIgnoredFields(boardId: "board-a")
  try BoardWarningStore(dbWriter: queue).delete("board-a", "fault")
  try AlertRulePersistence(writer: queue).delete(boardId: "board-a", id: "rule-1")
  try TuneProfileStore(dbWriter: queue).deleteProfile(profileId: "tune-2")
  try PrivacyZonePersistence(writer: queue).delete(id: "zone-1")
  let favorites = FavoriteStore(dbWriter: queue)
  try favorites.delete("fav-1")
  try favorites.delete("fav-1")
  let accessories = AccessoryStore(dbWriter: queue)
  try accessories.forget("acc-1")
  try queue.write { try $0.execute(sql: fixture["rollbackTrigger"] as! String) }
  do {
    try accessories.forget("acc-2")
    throw Failure(description: "accessory delete failure reported success")
  } catch is DatabaseError {}
  try settings.tombstoneBoard(id: "board-b", deletedAt: 5)

  let maintenance = TelemetryMaintenancePersistence(writer: queue)
  let boardId = (fixture["boardRange"] as! [String: Any])["boardId"] as! String
  _ = try maintenance.deleteRanges([range("boardRange")], boardId: boardId, allBoards: false)
  _ = try maintenance.deleteRanges([range("unownedRange")], boardId: nil, allBoards: false)
  let clearAtMs = (fixture["clearAtMs"] as! NSNumber).int64Value
  try maintenance.clear(protectedRanges: [range("favoriteRange")], nowMs: clearAtMs)

  let expected = fixture["expected"] as! [[String: Any]]
  let actions = try queue.read { try Row.fetchAll($0, sql: "SELECT * FROM sync_actions ORDER BY id") }
  try require(actions.count == expected.count, "Sync Action count \(actions.count)")
  let finishedAt = SyncActionLog.nowMs()
  for (index, (action, want)) in zip(actions, expected).enumerated() {
    func text(_ key: String) -> String? { want[key] as? String }
    func number(_ key: String) -> Int64? { (want[key] as? NSNumber)?.int64Value }
    try require(action["target"] as String == want["target"] as! String, "\(index) target")
    try require(action["board_id"] as String? == text("boardId"), "\(index) board")
    try require(action["entity_id"] as String? == text("entityId"), "\(index) entity")
    try require(action["scope"] as String? == text("scope"), "\(index) scope")
    try require(action["start_ms"] as Int64? == number("startMs"), "\(index) start")
    try require(action["end_ms"] as Int64? == number("endMs"), "\(index) end")
    let deletedAt: Int64 = action["deleted_at"]
    if let want = number("deletedAt") {
      try require(deletedAt == want, "\(index) deletedAt")
    } else {
      try require((startedAt...finishedAt).contains(deletedAt), "\(index) deletedAt is the delete time")
    }
  }
}
