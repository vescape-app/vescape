import Foundation
import GRDB
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatteryStore.kt `EXTERNAL_BATTERY_KEY_PREFIX`
let externalBatteryKeyPrefix = "externalBattery."

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatteryStore.kt `EXTERNAL_BATTERY_DEVICE_KEY_PREFIX`
let externalBatteryDeviceKeyPrefix = "externalBatteryDevice."

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/externalbattery/ExternalBatteryStore.kt
struct ExternalBatteryStore {
  private struct Entry: Codable {
    let name: String
    let type: String
    let boardId: String?
  }

  private let settings: BoardSettingsPersistence

  init(writer: any DatabaseWriter) { settings = BoardSettingsPersistence(writer: writer) }

  func batteries() throws -> [ExternalBattery] {
    let values = Dictionary(uniqueKeysWithValues: try settings.settings().map { ($0.key, $0.valueJson) })
    return values.compactMap { key, valueJson -> ExternalBattery? in
      guard key.hasPrefix(externalBatteryKeyPrefix), let entry = Self.decode(Entry.self, valueJson)
      else { return nil }
      let id = String(key.dropFirst(externalBatteryKeyPrefix.count))
      return ExternalBattery(
        id: id, name: entry.name, typeId: entry.type, boardId: entry.boardId,
        deviceId: values[externalBatteryDeviceKeyPrefix + id].flatMap { Self.decode(String.self, $0) })
    }.sorted { ($0.name.lowercased(), $0.id) < ($1.name.lowercased(), $1.id) }
  }

  func save(_ battery: ExternalBattery, updatedAtMs: Int64) throws {
    let entry = Entry(name: battery.name, type: battery.typeId, boardId: battery.boardId)
    try settings.saveSetting(.init(
      key: externalBatteryKeyPrefix + battery.id, valueJson: try Self.encode(entry), updatedAt: updatedAtMs))
  }

  func linkDevice(batteryId: String, deviceId: String, updatedAtMs: Int64) throws {
    try settings.saveSetting(.init(
      key: externalBatteryDeviceKeyPrefix + batteryId, valueJson: try Self.encode(deviceId),
      updatedAt: updatedAtMs))
  }

  func delete(_ batteryId: String) throws {
    try settings.replaceSettings(
      [nil, nil], keys: [externalBatteryKeyPrefix + batteryId, externalBatteryDeviceKeyPrefix + batteryId])
  }

  private static func encode(_ value: some Encodable) throws -> String {
    String(decoding: try JSONEncoder().encode(value), as: UTF8.self)
  }

  private static func decode<Value: Decodable>(_ type: Value.Type, _ json: String) -> Value? {
    // intentional-suppression: a malformed synced entry is left out of the list instead of hiding every battery.
    try? JSONDecoder().decode(type, from: Data(json.utf8))
  }
}
