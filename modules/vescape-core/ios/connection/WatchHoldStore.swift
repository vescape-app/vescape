import Darwin
import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/WatchHoldStore.kt
struct WatchHoldStore {
  private static let key = "vescape.watch.holds"

  private let defaults: UserDefaults
  private let bootId: String?

  init(defaults: UserDefaults = .standard, bootId: String? = Self.currentBootId()) {
    self.defaults = defaults
    self.bootId = bootId
  }

  func write(_ holds: [WatchHold]) {
    guard !holds.isEmpty else { return defaults.removeObject(forKey: Self.key) }
    guard let bootId else { return }
    do {
      let entries = try holds.map { hold -> [String: Any] in
        [
          "source": hold.sourceId,
          "receivedAtMs": hold.receivedAtMs,
          "status": try StandaloneMessageCodec.encodeWatchSessionStatus(hold.status),
        ]
      }
      defaults.set(["boot": bootId, "holds": entries] as [String: Any], forKey: Self.key)
    } catch {
      NSLog("[VescConnect] Watch hold was not stored: %@", error.localizedDescription)
    }
  }

  func read() -> [WatchHold] {
    guard let stored = defaults.dictionary(forKey: Self.key), let bootId, stored["boot"] as? String == bootId,
          let entries = stored["holds"] as? [[String: Any]]
    else { return [] }
    do {
      return try entries.compactMap { entry in
        guard let sourceId = entry["source"] as? String, let receivedAtMs = entry["receivedAtMs"] as? Int64,
              let status = entry["status"] as? Data
        else { return nil }
        return WatchHold(
          sourceId: sourceId,
          status: try StandaloneMessageCodec.decodeWatchSessionStatus(status),
          receivedAtMs: receivedAtMs
        )
      }
    } catch {
      NSLog("[VescConnect] Stored watch hold is unreadable: %@", error.localizedDescription)
      return []
    }
  }

  private static func currentBootId() -> String? {
    var size = 0
    guard sysctlbyname("kern.bootsessionuuid", nil, &size, nil, 0) == 0, size > 1 else { return nil }
    var value = [CChar](repeating: 0, count: size)
    guard sysctlbyname("kern.bootsessionuuid", &value, &size, nil, 0) == 0 else { return nil }
    return String(cString: value)
  }
}

/// @platform-diff Android reads `SystemClock.elapsedRealtime`; this is its iOS equivalent, it also counts while the phone sleeps.
func elapsedRealtimeMs() -> Int64 { Int64(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW) / 1_000_000) }
