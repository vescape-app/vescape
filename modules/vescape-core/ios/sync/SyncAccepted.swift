import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncAccepted.kt `SyncAccepted`
enum SyncAccepted {
  static func parse(_ body: String) -> [SyncTable: Int]? {
    guard let data = body.data(using: .utf8),
          // intentional-suppression: invalid JSON body maps to nil so engine treats it as protocol mismatch
          let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let accepted = root["accepted"] as? [String: Any]
    else { return nil }

    var result: [SyncTable: Int] = [:]
    for (key, raw) in accepted {
      guard let table = SyncTable.byWire[key] else { return nil }
      guard let number = raw as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
      let doubleValue = number.doubleValue
      guard doubleValue.isFinite, doubleValue.truncatingRemainder(dividingBy: 1.0) == 0.0 else { return nil }
      let count = number.intValue
      guard count >= 0, Double(count) == doubleValue else { return nil }
      result[table] = count
    }
    return result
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
