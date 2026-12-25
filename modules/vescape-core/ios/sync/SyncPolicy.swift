import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncPauseReason`
/// @parity /modules/vescape-core/src/index.ts `SyncPauseReason`
/// @parity /src/modules/profile/lib/syncStatusSamples.ts `SyncPauseReason`
enum SyncPauseReason: String, Equatable, Sendable {
  case authentication
  case `protocol`
  case rowTooLarge
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncActivity`
/// @parity /modules/vescape-core/src/index.ts `SyncActivity`
/// @parity /src/modules/profile/lib/syncStatusSamples.ts `SyncActivity`
enum SyncActivity: String, Equatable, Sendable {
  case signedOut
  case deleting
  case off
  case upToDate
  case pending
  case syncing
  case waitingForWifi
  case offline
  case serverUnreachable
  case paused
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncDecision`
enum SyncDecision: Equatable {
  case sendNow
  case wait(atMs: Int64)
  case paused(SyncPauseReason)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncResponse`
enum SyncResponse: Equatable {
  case accepted(String)
  case unauthorized(finalAfterDeletion: Bool = false)
  case invalid(status: Int, error: String)
  case tooLarge
  case rateLimited(retryAfterMs: Int64)
  case transient(String)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncState`
struct SyncState: Equatable {
  let nowMs: Int64
  let pendingRows: Int
  let ridingSamples: Bool
  let online: Bool
  let credentialReady: Bool
  let onlineBlocked: Bool
  let syncEnabled: Bool
  let pause: SyncPauseReason?
  let retryAtMs: Int64
  let wifiDeferredRows: Int
  let syncing: Bool
  let pullBehind: Bool
  let ridesPullDeferredForWifi: Bool
  let serverUnreachable: Bool
  let deletingServerCopy: Bool

  init(
    nowMs: Int64,
    pendingRows: Int,
    ridingSamples: Bool,
    online: Bool,
    credentialReady: Bool,
    onlineBlocked: Bool,
    syncEnabled: Bool = true,
    pause: SyncPauseReason?,
    retryAtMs: Int64,
    wifiDeferredRows: Int = 0,
    syncing: Bool = false,
    pullBehind: Bool = false,
    ridesPullDeferredForWifi: Bool = false,
    serverUnreachable: Bool = false,
    deletingServerCopy: Bool = false
  ) {
    self.nowMs = nowMs
    self.pendingRows = pendingRows
    self.ridingSamples = ridingSamples
    self.online = online
    self.credentialReady = credentialReady
    self.onlineBlocked = onlineBlocked
    self.syncEnabled = syncEnabled
    self.pause = pause
    self.retryAtMs = retryAtMs
    self.wifiDeferredRows = wifiDeferredRows
    self.syncing = syncing
    self.pullBehind = pullBehind
    self.ridesPullDeferredForWifi = ridesPullDeferredForWifi
    self.serverUnreachable = serverUnreachable
    self.deletingServerCopy = deletingServerCopy
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncPolicy`
enum SyncPolicy {
  static let rideIntervalMs: Int64 = 30_000
  static let idleIntervalMs: Int64 = 5 * 60_000
  static let backoffStartMs: Int64 = 30_000
  static let backoffMaxMs: Int64 = 15 * 60_000
  static let maxRetryAfterMs: Int64 = 24 * 60 * 60 * 1_000

  static func decide(_ state: SyncState) -> SyncDecision {
    let transfer = decidePull(state)
    if case .paused = transfer { return transfer }
    if state.pendingRows <= 0 { return .wait(atMs: state.nowMs + interval(state)) }
    return transfer
  }

  static func decidePull(_ state: SyncState) -> SyncDecision {
    if let pause = state.pause { return .paused(pause) }
    if !state.credentialReady { return .paused(.authentication) }
    if !state.syncEnabled { return .wait(atMs: state.nowMs + interval(state)) }
    if !state.online || state.onlineBlocked { return .wait(atMs: state.nowMs + interval(state)) }
    if state.retryAtMs > state.nowMs { return .wait(atMs: state.retryAtMs) }
    return .sendNow
  }

  private static func interval(_ state: SyncState) -> Int64 {
    state.ridingSamples ? rideIntervalMs : idleIntervalMs
  }

  static func describe(_ state: SyncState) -> SyncActivity {
    if !state.credentialReady { return .signedOut }
    if state.deletingServerCopy { return .deleting }
    if !state.syncEnabled { return .off }
    if state.pause != nil { return .paused }
    if state.syncing { return .syncing }
    if state.pendingRows <= 0 && state.wifiDeferredRows <= 0 && !state.pullBehind && !state.ridesPullDeferredForWifi {
      return .upToDate
    }
    if !state.online || state.onlineBlocked { return .offline }
    if state.pendingRows <= 0 && !state.pullBehind { return .waitingForWifi }
    if state.serverUnreachable { return .serverUnreachable }
    return state.pullBehind ? .syncing : .pending
  }

  static func uploadTiers(_ env: SyncEnvironment) -> Set<SyncTier> {
    var tiers: Set<SyncTier> = [.core]
    if env.placesSyncEnabled { tiers.insert(.places) }
    if ridesAllowed(env) { tiers.insert(.rides) }
    return tiers
  }

  static func pullTiers(_ env: SyncEnvironment) -> [SyncTier] {
    var tiers: [SyncTier] = [.core]
    if env.placesSyncEnabled { tiers.append(.places) }
    if ridesAllowed(env) && !env.ridingSamples { tiers.append(.rides) }
    return tiers
  }

  static func ridesPullDeferredForWifi(_ env: SyncEnvironment) -> Bool {
    env.ridesSyncEnabled && env.wifiOnly && !env.onWifi
  }

  private static func ridesAllowed(_ env: SyncEnvironment) -> Bool {
    env.ridesSyncEnabled && (!env.wifiOnly || env.onWifi)
  }

  static func countedTiers(_ env: SyncEnvironment) -> Set<SyncTier> {
    var tiers: Set<SyncTier> = [.core]
    if env.placesSyncEnabled { tiers.insert(.places) }
    if env.ridesSyncEnabled { tiers.insert(.rides) }
    return tiers
  }

  static func nextBackoffMs(_ currentMs: Int64) -> Int64 {
    currentMs <= 0 ? backoffStartMs : min(currentMs * 2, backoffMaxMs)
  }

  static func classifyHttp(
    status: Int,
    body: String,
    headers: [String: String] = [:],
    accountDeleting: Bool = false
  ) -> SyncResponse {
    if status == 200 { return .accepted(body) }
    if status == 401 { return .unauthorized(finalAfterDeletion: accountDeleting) }
    if status == 403 && accountDeleting { return .unauthorized(finalAfterDeletion: true) }
    if status == 413 { return .tooLarge }
    if status == 429 { return .rateLimited(retryAfterMs: retryAfterMs(headers)) }
    if status == 409 || status >= 500 { return .transient("http \(status)") }
    if status >= 400 { return .invalid(status: status, error: errorSlug(body)) }
    return .invalid(status: status, error: "unexpected-success")
  }

  static func retryAfterMs(_ headers: [String: String]) -> Int64 {
    let raw = headers["retry-after"]
      ?? headers.first { $0.key.lowercased() == "retry-after" }?.value
    guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines),
          let seconds = Int64(trimmed)
    else { return backoffStartMs }
    let clampedSeconds = min(max(seconds, 0), maxRetryAfterMs / 1_000)
    return max(clampedSeconds * 1_000, backoffStartMs)
  }

  private static func errorSlug(_ body: String) -> String {
    guard let data = body.data(using: .utf8),
          // intentional-suppression: unreadable error body falls back to invalid-request slug
          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let error = json["error"] as? String,
          !error.isEmpty
    else { return "invalid-request" }
    return error
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncFollowUpBudget`
final class SyncFollowUpBudget: @unchecked Sendable {
  static let maxPerWindow = 10

  private let lock = NSLock()
  private var windowStartMs: Int64 = 0
  private var taken = 0

  func take(nowMs: Int64) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    if nowMs < windowStartMs || nowMs - windowStartMs >= SyncPolicy.idleIntervalMs {
      windowStartMs = nowMs
      taken = 0
    }
    if taken >= Self.maxPerWindow { return false }
    taken += 1
    return true
  }

  func reset() {
    lock.lock()
    taken = 0
    lock.unlock()
  }
}
