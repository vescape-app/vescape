import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncAccepted.kt `SyncPushReply`
struct SyncPushReply: Equatable {
  let accepted: [SyncTable: Int]
  let chunkConflicts: Set<SyncChunkKey>
  let chunkBase: Bool
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncAccepted.kt `SyncAccepted`
enum SyncAccepted {
  static func parse(_ body: String) -> SyncPushReply? {
    guard let data = body.data(using: .utf8),
          // intentional-suppression: invalid JSON body maps to nil so engine treats it as protocol mismatch
          let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let accepted = root["accepted"] as? [String: Any]
    else { return nil }

    var result: [SyncTable: Int] = [:]
    for (key, raw) in accepted {
      guard let table = SyncTable.byWire[key] else { continue }
      guard let number = raw as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
      let doubleValue = number.doubleValue
      guard doubleValue.isFinite, doubleValue.truncatingRemainder(dividingBy: 1.0) == 0.0 else { return nil }
      let count = number.intValue
      guard count >= 0, Double(count) == doubleValue else { return nil }
      result[table] = count
    }
    guard let conflicts = chunkConflicts(root) else { return nil }
    return SyncPushReply(accepted: result, chunkConflicts: conflicts, chunkBase: isTrue(root["chunkBase"]))
  }

  static func isTrue(_ raw: Any?) -> Bool {
    guard let number = raw as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return false }
    return number.boolValue
  }

  private static func chunkConflicts(_ root: [String: Any]) -> Set<SyncChunkKey>? {
    guard let raw = root["chunkConflicts"] else { return [] }
    guard let byTable = raw as? [String: Any] else { return nil }
    var conflicts: Set<SyncChunkKey> = []
    for table in [SyncTable.telemetryChunks, .rideTrackChunks] {
      guard let rawItems = byTable[table.wire] else { continue }
      guard let items = rawItems as? [Any] else { return nil }
      for rawItem in items {
        guard let item = rawItem as? [String: Any], let boardId = item["boardId"] as? String,
              let minute = item["minuteStartMs"] as? NSNumber, CFGetTypeID(minute) != CFBooleanGetTypeID(),
              minute.doubleValue == Double(minute.int64Value)
        else { return nil }
        conflicts.insert(SyncChunkKey(table: table, boardId: boardId, minuteStartMs: minute.int64Value))
      }
    }
    return conflicts
  }

  static func matches(sent: [SyncTable: Int], accepted: [SyncTable: Int]) -> Bool {
    for (table, expected) in sent {
      if (accepted[table] ?? -1) != expected { return false }
    }
    for (table, actual) in accepted {
      if sent[table] == nil && actual != 0 { return false }
    }
    return true
  }
}
