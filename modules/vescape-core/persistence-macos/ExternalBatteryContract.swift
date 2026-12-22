import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/ExternalBatteryStoreHostTest.kt
func runExternalBatteryContract() throws {
  let fixture = try JSONSerialization.jsonObject(
    with: Data(contentsOf: root.appendingPathComponent("shared/external-battery-persistence-contract.json"))
  ) as! [String: Any]
  try require(fixture["scenario"] as? String == "external-battery-storage", "External battery scenario")
  func battery(_ value: [String: Any]) -> ExternalBattery {
    ExternalBattery(
      id: value["id"] as! String, name: value["name"] as! String, typeId: value["type"] as! String,
      boardId: value["boardId"] as? String, deviceId: value["deviceId"] as? String)
  }

  let queue = try DatabaseQueue()
  try VescapeDatabase.migrator.migrate(queue)
  let store = ExternalBatteryStore(writer: queue)
  let settings = BoardSettingsPersistence(writer: queue)
  let batteries = (fixture["batteries"] as! [[String: Any]]).map(battery)
  for battery in batteries.reversed() {
    if let deviceId = battery.deviceId {
      try store.linkDevice(batteryId: battery.id, deviceId: deviceId, updatedAtMs: 1)
    }
    try store.save(battery, updatedAtMs: 1)
  }
  for (key, valueJson) in fixture["malformed"] as! [String: String] {
    try settings.saveSetting(.init(key: key, valueJson: valueJson, updatedAt: 1))
  }
  try require(try store.batteries() == batteries, "External batteries reload in name order")
  try require(
    SyncActionLog.isLocalOnlyAppSetting(externalBatteryDeviceKeyPrefix + "battery-2"),
    "External battery device link stays on the phone")
  try require(
    !SyncActionLog.isLocalOnlyAppSetting(externalBatteryKeyPrefix + "battery-2"),
    "External battery entry syncs")

  let edited = battery(fixture["edited"] as! [String: Any])
  func stored() throws -> ExternalBattery? { try store.batteries().first { $0.id == edited.id } }
  try store.save(edited, updatedAtMs: 2)
  try require(try stored() == edited, "External battery edit")
  let relinkedDeviceId = fixture["relinkedDeviceId"] as! String
  try store.linkDevice(batteryId: edited.id, deviceId: relinkedDeviceId, updatedAtMs: 3)
  try require(try stored()?.deviceId == relinkedDeviceId, "External battery relink")
  try require(
    try settings.setting(externalBatteryKeyPrefix + edited.id)?.updatedAt == 2,
    "Relinking leaves the synced entry alone")

  let deletedId = fixture["deletedId"] as! String
  try store.delete(deletedId)
  try require(try store.batteries() == batteries.filter { $0.id != deletedId }, "External battery delete")
  try require(
    try settings.setting(externalBatteryDeviceKeyPrefix + deletedId) == nil, "External battery link deleted")
  let deletes = try queue.read { try String.fetchAll($0, sql: "SELECT entity_id FROM sync_actions ORDER BY id") }
  try require(deletes == fixture["syncedDeletes"] as! [String], "Only the synced entry records a delete")
}
