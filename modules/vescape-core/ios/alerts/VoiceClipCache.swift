import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoiceClipCache.kt `CRITICAL_VOICE_KEYS`
internal let criticalVoiceKeys: Set<String> = ["speed", "dutyCycle"]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoiceClipCache.kt `CRITICAL_NUMBER_MIN`
internal let criticalNumberMin = 0

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoiceClipCache.kt `CRITICAL_NUMBER_MAX`
internal let criticalNumberMax = 100

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoiceClipCache.kt `LAZY_VOICE_STALE_CUTOFF_MS`
internal let lazyVoiceStaleCutoffMs: Int64 = 1_500

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoiceClipCache.kt `VOICE_DECODE_FAILURE_BACKOFF_MS`
internal let voiceDecodeFailureBackoffMs: Int64 = 5_000

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoiceClipCache.kt `LAZY_VOICE_CACHE_BUDGET_BYTES`
/// @platform-diff iOS stores Float32 PCM at 48 kHz (~4x larger than Android Int16 at 22.05 kHz).
internal let lazyVoiceCacheBudgetBytes = 32 * 1024 * 1024

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoiceClipCache.kt `isCriticalVoiceKey`
internal func isCriticalVoiceKey(_ key: String?) -> Bool {
  guard let key else { return false }
  return criticalVoiceKeys.contains(key)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoiceClipCache.kt `VoiceClipCache`
internal final class VoiceClipCache<T> {
  enum Lookup {
    case hit(T)
    case negativeCached
    case miss
  }

  private struct Entry {
    let value: T
    let bytes: Int
  }

  private let lazyBudgetBytes: Int
  private let failureBackoffMs: Int64
  private let nowMs: () -> Int64
  private let lock = NSLock()
  private var pinned: [String: Entry] = [:]
  private var lazy: [String: Entry] = [:]
  private var lazyOrder: [String] = []
  private var failedUntilMs: [String: Int64] = [:]
  private var warmingPacks: Set<String> = []
  private var warmedPacks: Set<String> = []
  private var lazyBytesTotal = 0

  init(
    lazyBudgetBytes: Int = lazyVoiceCacheBudgetBytes,
    failureBackoffMs: Int64 = voiceDecodeFailureBackoffMs,
    nowMs: @escaping () -> Int64 = { Int64(DispatchTime.now().uptimeNanoseconds / 1_000_000) }
  ) {
    self.lazyBudgetBytes = lazyBudgetBytes
    self.failureBackoffMs = failureBackoffMs
    self.nowMs = nowMs
  }

  var pinnedCount: Int {
    lock.lock()
    defer { lock.unlock() }
    return pinned.count
  }

  var lazyCount: Int {
    lock.lock()
    defer { lock.unlock() }
    return lazy.count
  }

  var lazyBytes: Int {
    lock.lock()
    defer { lock.unlock() }
    return lazyBytesTotal
  }

  func get(_ key: String, critical: Bool) -> Lookup {
    lock.lock()
    defer { lock.unlock() }
    if let entry = pinned[key] { return .hit(entry.value) }
    if let entry = lazy[key] {
      if critical {
        lazy.removeValue(forKey: key)
        lazyOrder.removeAll { $0 == key }
        lazyBytesTotal -= entry.bytes
        pinned[key] = entry
      } else {
        lazyOrder.removeAll { $0 == key }
        lazyOrder.append(key)
      }
      return .hit(entry.value)
    }
    if critical { return .miss }
    if let untilMs = failedUntilMs[key] {
      if nowMs() < untilMs { return .negativeCached }
      failedUntilMs.removeValue(forKey: key)
    }
    return .miss
  }

  func put(_ key: String, value: T, bytes: Int, critical: Bool) {
    lock.lock()
    defer { lock.unlock() }
    let safeBytes = max(0, bytes)
    failedUntilMs.removeValue(forKey: key)
    if critical {
      if let old = lazy.removeValue(forKey: key) {
        lazyOrder.removeAll { $0 == key }
        lazyBytesTotal -= old.bytes
      }
      pinned[key] = Entry(value: value, bytes: safeBytes)
      return
    }
    if pinned[key] != nil { return }
    if let old = lazy.removeValue(forKey: key) {
      lazyOrder.removeAll { $0 == key }
      lazyBytesTotal -= old.bytes
    }
    if safeBytes > lazyBudgetBytes { return }
    lazy[key] = Entry(value: value, bytes: safeBytes)
    lazyOrder.append(key)
    lazyBytesTotal += safeBytes
    evictToBudgetLocked()
  }

  func recordFailure(_ key: String) {
    lock.lock()
    defer { lock.unlock() }
    failedUntilMs[key] = nowMs() + failureBackoffMs
  }

  func tryBeginPrewarm(_ packId: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if warmedPacks.contains(packId) || warmingPacks.contains(packId) { return false }
    warmingPacks.insert(packId)
    let keepPrefix = "\(packId)/"
    pinned = pinned.filter { $0.key.hasPrefix(keepPrefix) }
    warmedPacks = warmedPacks.filter { $0 == packId }
    return true
  }

  func finishPrewarm(_ packId: String, allDecoded: Bool) {
    lock.lock()
    defer { lock.unlock() }
    warmingPacks.remove(packId)
    if allDecoded { warmedPacks.insert(packId) }
  }

  func isPackWarm(_ packId: String) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return warmedPacks.contains(packId)
  }

  func clear() {
    lock.lock()
    defer { lock.unlock() }
    pinned.removeAll()
    lazy.removeAll()
    lazyOrder.removeAll()
    failedUntilMs.removeAll()
    warmingPacks.removeAll()
    warmedPacks.removeAll()
    lazyBytesTotal = 0
  }

  private func evictToBudgetLocked() {
    while lazyBytesTotal > lazyBudgetBytes, !lazyOrder.isEmpty {
      let oldestKey = lazyOrder.removeFirst()
      if let removed = lazy.removeValue(forKey: oldestKey) {
        lazyBytesTotal -= removed.bytes
      }
    }
  }
}
