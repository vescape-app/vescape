import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/breakers/BreakerCoordinator.kt `BreakersSnapshot`
/// @parity /modules/vescape-core/src/index.ts `BreakersSnapshot`
struct BreakersSnapshot: Equatable {
  let breakers: Set<String>
  let remote: Set<String>
  let overrides: [String: Bool]

  func toMap() -> [String: Any] {
    [
      "breakers": breakers.sorted(),
      "remote": remote.sorted(),
      "overrides": overrides,
    ]
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/breakers/BreakerCoordinator.kt `BreakerCoordinator`
final class BreakerCoordinator {
  private static let keysKey = "app.vescape.breakers.keys"

  static let shared: BreakerCoordinator = {
    #if DEBUG
    let allowOverrides = true
    #else
    let allowOverrides = false
    #endif
    let coordinator = BreakerCoordinator(
      installedVersion: AppStatusCoordinator.shared.appVersion,
      stored: UserDefaults.standard.string(forKey: keysKey),
      store: { UserDefaults.standard.set($0, forKey: keysKey) },
      allowOverrides: allowOverrides
    )
    _ = AppStatusCoordinator.shared.addChangeListener { status in
      coordinator.onRemoteBreakers(status?.breakers)
    }
    if let breakers = AppStatusCoordinator.shared.current?.breakers {
      coordinator.onRemoteBreakers(breakers)
    }
    return coordinator
  }()

  private let lock = NSLock()
  private let storeLock = NSLock()
  private let installedVersion: String
  private var remoteKeys: Set<String>
  private var overrideMap: [String: Bool] = [:]
  private var listeners: [UUID: (BreakersSnapshot) -> Void] = [:]
  private let store: (String) -> Void
  private let allowOverrides: Bool

  init(
    installedVersion: String,
    stored: String?,
    store: @escaping (String) -> Void,
    allowOverrides: Bool
  ) {
    self.installedVersion = installedVersion
    self.remoteKeys = Self.parseStoredKeys(stored, installedVersion: installedVersion)
    self.store = store
    self.allowOverrides = allowOverrides
  }

  var current: BreakersSnapshot {
    lock.withLock { buildSnapshotLocked() }
  }

  func isEnabled(_ key: String) -> Bool {
    lock.withLock { overrideMap[key] ?? remoteKeys.contains(key) }
  }

  func addChangeListener(_ listener: @escaping (BreakersSnapshot) -> Void) -> () -> Void {
    let token = UUID()
    lock.withLock { listeners[token] = listener }
    return { [weak self] in
      guard let self else { return }
      self.lock.withLock { self.listeners[token] = nil }
    }
  }

  func onRemoteBreakers(_ keys: Set<String>?) {
    guard let keys else { return }
    let normalized = Set(keys.filter { !$0.isEmpty })
    let result: (String, BreakersSnapshot, [(BreakersSnapshot) -> Void])? = lock.withLock {
      guard normalized != remoteKeys else { return nil }
      remoteKeys = normalized
      return (
        Self.encodeStoredKeys(installedVersion: installedVersion, keys: normalized),
        buildSnapshotLocked(),
        Array(listeners.values)
      )
    }
    guard let (encoded, next, targets) = result else { return }
    storeLock.withLock { store(encoded) }
    targets.forEach { $0(next) }
  }

  func setOverride(_ key: String, enabled: Bool?) {
    guard allowOverrides else { return }
    let trimmed = key.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return }
    let result: (BreakersSnapshot, [(BreakersSnapshot) -> Void])? = lock.withLock {
      let previous = overrideMap[trimmed]
      guard previous != enabled else { return nil }
      if let enabled {
        overrideMap[trimmed] = enabled
      } else {
        overrideMap.removeValue(forKey: trimmed)
      }
      return (buildSnapshotLocked(), Array(listeners.values))
    }
    guard let (next, targets) = result else { return }
    targets.forEach { $0(next) }
  }

  private func buildSnapshotLocked() -> BreakersSnapshot {
    var effective = remoteKeys
    for (key, value) in overrideMap {
      if value { effective.insert(key) } else { effective.remove(key) }
    }
    return BreakersSnapshot(
      breakers: effective,
      remote: remoteKeys,
      overrides: overrideMap
    )
  }

  static func parseStoredKeys(_ raw: String?, installedVersion: String) -> Set<String> {
    guard let raw, !raw.isEmpty, !installedVersion.isEmpty,
          // intentional-suppression: corrupted local cache starts empty until next refresh
          let root = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
          root["version"] as? String == installedVersion,
          let array = root["keys"] as? [Any]
    else { return [] }
    var keys = Set<String>()
    for item in array {
      guard let value = item as? String else { continue }
      let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty { keys.insert(trimmed) }
    }
    return keys
  }

  static func encodeStoredKeys(installedVersion: String, keys: Set<String>) -> String {
    let payload: [String: Any] = ["version": installedVersion, "keys": keys.sorted()]
    // intentional-suppression: version string and string array always encode to UTF-8 JSON
    guard let data = try? JSONSerialization.data(withJSONObject: payload),
          let text = String(data: data, encoding: .utf8)
    else { return "{}" }
    return text
  }
}
