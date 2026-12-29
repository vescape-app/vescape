import Foundation
import Network

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncCoordinator.kt `SyncStatusSnapshot`
/// @parity /modules/vescape-core/src/index.ts `SyncStatusSnapshot`
struct SyncStatusSnapshot: Equatable, Sendable {
  let activity: SyncActivity
  let pauseReason: SyncPauseReason?
  let pendingRows: Int
  let pendingBytes: Int64
  let uploadedRows: Int
  let totalRows: Int
  let downloadedRows: Int
  let lastSyncedAtMs: Int64?
  let wifiOnly: Bool
  let syncEnabled: Bool
  let ridesSyncEnabled: Bool
  let placesSyncEnabled: Bool
  let syncing: Bool

  func toMap() -> [String: Any?] {
    [
      "activity": activity.rawValue,
      "pauseReason": pauseReason?.rawValue,
      "pendingRows": pendingRows,
      "pendingBytes": pendingBytes,
      "uploadedRows": uploadedRows,
      "totalRows": totalRows,
      "downloadedRows": downloadedRows,
      "lastSyncedAtMs": lastSyncedAtMs,
      "wifiOnly": wifiOnly,
      "syncEnabled": syncEnabled,
      "ridesSyncEnabled": ridesSyncEnabled,
      "placesSyncEnabled": placesSyncEnabled,
      "syncing": syncing,
    ]
  }
}

private actor SyncPassLock {
  private var locked = false
  private var waiters: [CheckedContinuation<Void, Never>] = []

  func withLock<T>(_ operation: () async throws -> T) async rethrows -> T {
    if locked {
      await withCheckedContinuation { continuation in
        waiters.append(continuation)
      }
    } else {
      locked = true
    }
    defer {
      if waiters.isEmpty {
        locked = false
      } else {
        waiters.removeFirst().resume()
      }
    }
    return try await operation()
  }
}

final class SyncNetworkState: @unchecked Sendable {
  private let lock = NSLock()
  private var monitor: NWPathMonitor?
  private var online = false
  private var onWifi = false

  func start(onChange: @escaping () -> Void) {
    lock.lock()
    if monitor != nil { lock.unlock(); return }
    let next = NWPathMonitor()
    monitor = next
    lock.unlock()

    next.pathUpdateHandler = { [weak self] path in
      guard let self else { return }
      let nextOnline = path.status == .satisfied
      let nextWifi = nextOnline && path.usesInterfaceType(.wifi)
      self.lock.lock()
      let changed = self.online != nextOnline || self.onWifi != nextWifi
      self.online = nextOnline
      self.onWifi = nextWifi
      self.lock.unlock()
      if changed { onChange() }
    }
    next.start(queue: DispatchQueue(label: "app.vescape.sync-network"))
  }

  func stop() {
    lock.lock()
    let current = monitor
    monitor = nil
    lock.unlock()
    current?.pathUpdateHandler = nil
    current?.cancel()
  }

  func current() -> (online: Bool, onWifi: Bool) {
    lock.lock()
    defer { lock.unlock() }
    return (online, onWifi)
  }
}

private struct ForwardingSyncTransport: SyncTransport {
  let provider: @Sendable () -> SyncTransport?

  func send(_ body: String, replicaId: String?) async -> SyncResponse {
    guard let transport = provider() else { return .transient("released") }
    return await transport.send(body, replicaId: replicaId)
  }

  func pull(tier: SyncTier, afterSeq: Int64, limit: Int, replicaId: String?) async -> SyncResponse {
    guard let transport = provider() else { return .transient("released") }
    return await transport.pull(tier: tier, afterSeq: afterSeq, limit: limit, replicaId: replicaId)
  }

  func deleteCopy(_ scope: SyncDeleteScope) async -> SyncResponse {
    guard let transport = provider() else { return .transient("released") }
    return await transport.deleteCopy(scope)
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncCoordinator.kt `SyncHttpTransport`
private struct SyncHttpTransport: SyncTransport {
  let accountDeleting: @Sendable () -> Bool

  func send(_ body: String, replicaId: String?) async -> SyncResponse {
    await exchange(.post, path: SyncCoordinator.syncPath, query: [:], body: body, replicaId: replicaId)
  }

  func pull(tier: SyncTier, afterSeq: Int64, limit: Int, replicaId: String?) async -> SyncResponse {
    await exchange(
      .get,
      path: SyncCoordinator.syncPullPath,
      query: ["tier": tier.wire, "afterSeq": String(afterSeq), "limit": String(limit)],
      body: nil,
      replicaId: replicaId
    )
  }

  func deleteCopy(_ scope: SyncDeleteScope) async -> SyncResponse {
    await exchange(.delete, path: SyncCoordinator.syncPath, query: ["scope": scope.rawValue], body: nil, replicaId: nil)
  }

  private func exchange(
    _ method: HttpMethod,
    path: String,
    query: [String: String],
    body: String?,
    replicaId: String?
  ) async -> SyncResponse {
    let api = VescapeApi.forOrigin(AppStatusCoordinator.serverBaseUrl, timeout: 60)
    let headers = replicaId.map { [SyncCoordinator.syncReplicaHeader: $0] } ?? [:]
    guard let response = await api.exchange(method, path: path, body: body, query: query, headers: headers) else {
      return .transient("network")
    }
    return SyncPolicy.classifyHttp(
      status: response.status,
      body: response.body,
      headers: response.headers,
      accountDeleting: accountDeleting()
    )
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncCoordinator.kt `SyncDeleteException`
struct SyncDeleteError: LocalizedError {
  let reason: String
  var errorDescription: String? { "The server copy was not deleted: \(reason)" }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncCoordinator.kt `SyncDrainOutcome`
enum SyncDrainOutcome: String {
  case completed
  case offline
  case serverUnreachable
  case paused
  case failed
  case interrupted
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncCoordinator.kt `SyncDrainReport`
struct SyncDrainReport: Equatable {
  let outcome: SyncDrainOutcome
  let totals: SyncTransferTotals
  let durationMs: Int64

  var properties: [String: Any?] {
    [
      "operation": "sync",
      "phase": outcome.rawValue,
      "uploaded_rows": totals.uploadedRows,
      "downloaded_rows": totals.downloadedRows,
      "requests": totals.requests,
      "failed_requests": totals.failedRequests,
      "duration_ms": durationMs,
    ]
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncCoordinator.kt `SyncCoordinator`
final class SyncCoordinator: @unchecked Sendable {
  static let syncPath = "/api/sync"
  static let syncPullPath = "/api/sync/pull"
  static let syncReplicaHeader = "Vescape-Sync-Replica"
  private static let maxDrainSteps = 50
  private static let pullOrder: [SyncTier] = [.core, .places, .rides]

  static let shared: SyncCoordinator = makeShared()

  private let store: SyncStore
  private let transportProvider: @Sendable () -> SyncTransport
  private let environmentProvider: () async -> SyncEnvironment
  private let clock: () -> Int64
  private let storageFailed: () -> Bool
  private let recordFailure: (SyncPauseReason, String) -> Void
  private let networkState: SyncNetworkState?
  private let onPulled: (SyncPullResult) async -> Void
  private let onDrainEnded: () -> Void
  private let recordDrain: (SyncDrainReport) -> Void

  private let passLock = SyncPassLock()
  private let stateLock = NSLock()

  private var generationCounter: Int64 = 0
  private var accountDeleting = false
  private var deletingServerCopy = false
  private var ridingSamplesActive = false
  private var loopTask: Task<Void, Never>?
  private var kickContinuation: CheckedContinuation<Void, Never>?
  private var pendingKick = false
  private var pullRequestSeq: Int64 = 0
  private var completedPullSeq: Int64 = 0
  private var nextPullAtMs: Int64 = 0
  private var drainStartedAtMs: Int64?
  private var drainFailureRecorded = false
  private let followUps = SyncFollowUpBudget()
  private var lastSyncedAtMs: Int64?
  private var lastSyncedLoaded = false
  private var mirroredPause: SyncPauseReason?
  private var mirroredRetryAtMs: Int64 = 0
  private var mirroredServerUnreachable = false
  private var activeSyncing = false
  private var sessionUploadedRows = 0
  private var sessionTotalRows = 0
  private var sessionDownloadedRows = 0
  private var latestPending = SyncTierPending.empty
  private var cachedEnv = SyncEnvironment(
    ridingSamples: false,
    online: false,
    wifiOnly: false,
    onWifi: false,
    credentialReady: false,
    onlineBlocked: false
  )
  private var latestSnapshot = SyncStatusSnapshot(
    activity: .signedOut,
    pauseReason: nil,
    pendingRows: 0,
    pendingBytes: 0,
    uploadedRows: 0,
    totalRows: 0,
    downloadedRows: 0,
    lastSyncedAtMs: nil,
    wifiOnly: false,
    syncEnabled: true,
    ridesSyncEnabled: false,
    placesSyncEnabled: false,
    syncing: false
  )
  private var listeners: [UUID: (SyncStatusSnapshot) -> Void] = [:]
  private var recordedFailures: Set<String> = []
  private var engine: SyncEngine!

  private final class SourceAdapter: SyncSource {
    unowned let owner: SyncCoordinator
    init(_ owner: SyncCoordinator) { self.owner = owner }

    func generation() -> Int64 { owner.currentGeneration() }
    func pendingCount(tiers: Set<SyncTier>) async throws -> Int { try owner.store.pendingCount(tiers) }
    func pending(rowCap: Int, tiers: Set<SyncTier>) async throws -> SyncPendingSnapshot {
      try owner.store.readPending(rowCap: rowCap, tiers: tiers)
    }
    func commit(fenceTicket: Int64, tiers: Set<SyncTier>, push: SyncPushCommit) async throws -> Bool {
      try owner.store.commitPush(fenceTicket: fenceTicket, tiers: tiers, push: push)
    }
    func markChunkBaseUnsupported(fenceTicket: Int64) async throws -> Bool {
      try owner.store.markChunkBaseUnsupported(fenceTicket: fenceTicket)
    }
    func fenceTicket() -> Int64 { owner.store.fenceTicket() }
    func binding() async throws -> SyncBinding? { try owner.store.readBinding() }
    func pullCursor(tier: SyncTier) async throws -> Int64 { try owner.store.readPullCursor(tier) }
    func applyPull(_ page: SyncPullPage, fenceTicket: Int64, binding: SyncBinding) async throws -> SyncPullResult {
      try owner.store.applyPull(page, fenceTicket: fenceTicket, binding: binding, nowMs: owner.clock())
    }
    func recordPermanentFailure(reason: SyncPauseReason, detail: String) async {
      owner.recordUniqueFailure(reason: reason, detail: detail)
    }
  }

  init(
    store: SyncStore,
    transportProvider: @escaping @Sendable () -> SyncTransport,
    environmentProvider: @escaping () async -> SyncEnvironment,
    clock: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
    storageFailed: @escaping () -> Bool = { RecordingStorageFailure.value() != nil },
    recordFailure: @escaping (SyncPauseReason, String) -> Void = { _, _ in },
    networkState: SyncNetworkState? = nil,
    onPulled: @escaping (SyncPullResult) async -> Void = { _ in },
    onDrainEnded: @escaping () -> Void = {},
    recordDrain: @escaping (SyncDrainReport) -> Void = { _ in }
  ) {
    self.store = store
    self.transportProvider = transportProvider
    self.environmentProvider = environmentProvider
    self.clock = clock
    self.storageFailed = storageFailed
    self.recordFailure = recordFailure
    self.networkState = networkState
    self.onPulled = onPulled
    self.onDrainEnded = onDrainEnded
    self.recordDrain = recordDrain
    self.engine = SyncEngine(
      source: SourceAdapter(self),
      transport: ForwardingSyncTransport { [weak self] in self?.transportProvider() },
      environment: { [weak self] in
        guard let self else {
          return SyncEnvironment(
            ridingSamples: false,
            online: false,
            wifiOnly: false,
            onWifi: false,
            credentialReady: false,
            onlineBlocked: false
          )
        }
        return self.currentEnv()
      },
      clock: clock
    )
  }

  func statusSnapshot() -> SyncStatusSnapshot {
    stateLock.lock()
    defer { stateLock.unlock() }
    return latestSnapshot
  }

  func addListener(_ listener: @escaping (SyncStatusSnapshot) -> Void) -> () -> Void {
    let id = UUID()
    stateLock.lock()
    listeners[id] = listener
    let current = latestSnapshot
    stateLock.unlock()
    listener(current)
    return { [weak self] in
      guard let self else { return }
      self.stateLock.lock()
      self.listeners.removeValue(forKey: id)
      self.stateLock.unlock()
    }
  }

  func start() {
    stateLock.lock()
    if loopTask != nil { stateLock.unlock(); return }
    networkState?.start { [weak self] in self?.requestPull() }
    loopTask = Task.detached(priority: .utility) { [weak self] in
      await self?.runLoop()
    }
    stateLock.unlock()
    requestPull()
  }

  func stop() {
    stateLock.lock()
    let task = loopTask
    loopTask = nil
    let waiter = kickContinuation
    kickContinuation = nil
    pendingKick = false
    stateLock.unlock()
    task?.cancel()
    waiter?.resume()
    networkState?.stop()
    endSyncing()
  }

  func kick() {
    stateLock.lock()
    if let waiter = kickContinuation {
      kickContinuation = nil
      pendingKick = false
      stateLock.unlock()
      waiter.resume()
    } else {
      pendingKick = true
      stateLock.unlock()
    }
  }

  func requestPull() {
    incrementPullRequest()
    kick()
  }

  func notifyDataChanged() {
    kick()
  }

  func isRidingSamples() -> Bool {
    stateLock.lock()
    defer { stateLock.unlock() }
    return ridingSamplesActive
  }

  func setRidingSamples(_ active: Bool) {
    stateLock.lock()
    let changed = ridingSamplesActive != active
    ridingSamplesActive = active
    stateLock.unlock()
    if changed && !active {
      requestPull()
    } else if changed {
      kick()
    }
  }

  func triggerManualSync() async {
    await passLock.withLock {
      engine.clearBackoff()
      if engine.currentPause() != .authentication {
        engine.resume()
      }
      followUps.reset()
      syncMirroredEngineState()
    }
    requestPull()
  }

  @discardableResult
  func setWifiOnly(_ enabled: Bool) async throws -> SyncStatusSnapshot {
    try store.writeSyncWifiOnly(enabled, nowMs: clock())
    if !enabled { await requestRidesPull() }
    let snapshot = await refreshStatus()
    kick()
    return snapshot
  }

  @discardableResult
  func setSyncEnabled(_ enabled: Bool) async throws -> SyncStatusSnapshot {
    try store.writeSyncEnabled(enabled, nowMs: clock())
    if enabled { incrementPullRequest() }
    let snapshot = await refreshStatus()
    kick()
    return snapshot
  }

  @discardableResult
  func setRidesSyncEnabled(_ enabled: Bool) async throws -> SyncStatusSnapshot {
    try store.writeSyncRidesEnabled(enabled, nowMs: clock())
    if enabled { await requestRidesPull() }
    let snapshot = await refreshStatus()
    kick()
    return snapshot
  }

  @discardableResult
  func setPlacesSyncEnabled(_ enabled: Bool) async throws -> SyncStatusSnapshot {
    try store.writeSyncPlacesEnabled(enabled, nowMs: clock())
    if enabled { incrementPullRequest() }
    let snapshot = await refreshStatus()
    kick()
    return snapshot
  }

  func deleteServerCopy(_ scope: SyncDeleteScope) async throws -> SyncStatusSnapshot {
    setDeletingServerCopy(true)
    _ = await refreshStatus()
    let result: Result<SyncResponse, Error>
    do {
      result = .success(try await passLock.withLock { try await deleteUnderLock(scope) })
    } catch {
      result = .failure(error)
    }
    setDeletingServerCopy(false)
    let snapshot = await refreshStatus()
    kick()
    let response = try result.get()
    guard case .accepted = response else { throw SyncDeleteError(reason: String(describing: response)) }
    return snapshot
  }

  private func deleteUnderLock(_ scope: SyncDeleteScope) async throws -> SyncResponse {
    let env = await resolveEnvironment()
    if !env.credentialReady || isAccountDeleting() { throw SyncDeleteError(reason: "signed out") }
    if !env.online || env.onlineBlocked { throw SyncDeleteError(reason: "offline") }
    try store.prepareServerCopyDelete(scope, nowMs: clock())
    incrementGeneration()
    endSession(forgetLastSynced: scope == .all)
    _ = await refreshStatus()
    return await transportProvider().deleteCopy(scope)
  }

  private func endSession(forgetLastSynced: Bool) {
    stateLock.lock()
    if forgetLastSynced { lastSyncedAtMs = nil }
    sessionUploadedRows = 0
    sessionTotalRows = 0
    sessionDownloadedRows = 0
    activeSyncing = false
    stateLock.unlock()
  }

  private func setDeletingServerCopy(_ value: Bool) {
    stateLock.lock()
    deletingServerCopy = value
    stateLock.unlock()
  }

  @discardableResult
  func drainOnce() async -> SyncPass {
    await drainStep(continuing: false)
  }

  private func requestRidesPull() async {
    if SyncPolicy.pullTiers(await resolveEnvironment()).contains(.rides) { incrementPullRequest() }
  }

  private struct BurstOutcome {
    let wakeAtMs: Int64
    let continuing: Bool
    let interrupted: Bool
    let pulled: Bool
    init(wakeAtMs: Int64, continuing: Bool = false, interrupted: Bool = false, pulled: Bool = false) {
      self.wakeAtMs = wakeAtMs
      self.continuing = continuing
      self.interrupted = interrupted
      self.pulled = pulled
    }
  }

  func drainBurst() async -> Int64 {
    beginDrain()
    let outcome = await drainPushThenPull()
    if !outcome.continuing {
      stateLock.lock()
      sessionDownloadedRows = 0
      stateLock.unlock()
      endSyncing()
      await finishDrain(outcome.interrupted || Task.isCancelled ? .interrupted : drainOutcome())
    }
    return outcome.wakeAtMs
  }

  private func beginDrain() {
    stateLock.lock()
    if drainStartedAtMs == nil { drainStartedAtMs = clock() }
    stateLock.unlock()
  }

  private func drainOutcome() -> SyncDrainOutcome {
    stateLock.lock()
    defer { stateLock.unlock() }
    if !cachedEnv.credentialReady || !cachedEnv.syncEnabled { return .interrupted }
    if mirroredPause != nil { return .paused }
    if mirroredServerUnreachable { return .serverUnreachable }
    if mirroredRetryAtMs > clock() { return .failed }
    if !cachedEnv.online || cachedEnv.onlineBlocked { return .offline }
    return .completed
  }

  private func takeDrainStart() -> Int64? {
    stateLock.lock()
    defer {
      drainStartedAtMs = nil
      stateLock.unlock()
    }
    return drainStartedAtMs
  }

  private func finishDrain(_ outcome: SyncDrainOutcome) async {
    onDrainEnded()
    guard let startedAtMs = takeDrainStart() else { return }
    let totals = await passLock.withLock { engine.takeTotals() }
    if shouldRecordDrain(outcome, totals: totals) {
      recordDrain(SyncDrainReport(outcome: outcome, totals: totals, durationMs: clock() - startedAtMs))
    }
  }

  private func shouldRecordDrain(_ outcome: SyncDrainOutcome, totals: SyncTransferTotals) -> Bool {
    stateLock.lock()
    defer { stateLock.unlock() }
    switch outcome {
    case .serverUnreachable, .failed:
      defer { drainFailureRecorded = true }
      return totals.movedData || !drainFailureRecorded
    case .completed:
      defer { drainFailureRecorded = false }
      return drainFailureRecorded || (totals.movedData && !cachedEnv.ridingSamples)
    case .offline, .paused, .interrupted:
      return totals.movedData
    }
  }

  private func drainPushThenPull() async -> BurstOutcome {
    var outcome = await pushThenPull()
    while outcome.pulled && !Task.isCancelled && !pushDrained() && followUps.take(nowMs: clock()) {
      outcome = await pushThenPull()
      let settled = !outcome.pulled && !outcome.continuing && !outcome.interrupted && !pullBehind()
      if settled && drainOutcome() == .completed { await passLock.withLock { stampSynced(clock()) } }
    }
    return outcome
  }

  private func pushThenPull() async -> BurstOutcome {
    var steps = 0
    while steps < Self.maxDrainSteps && !Task.isCancelled {
      steps += 1
      let pullFollows = pullDue()
      switch await drainStep(continuing: true, pullFollows: pullFollows) {
      case .sent(_, let morePending, let conflicted):
        if conflicted && !pullBehind() && followUps.take(nowMs: clock()) { incrementPullRequest() }
        if !morePending { return await afterPush(clock() + idleWakeIntervalMs(), pullFollows: pullFollows || pullBehind()) }
      case .retry, .pulled:
        continue
      case .waiting(let atMs):
        return pushDrained() ? await afterPush(atMs, pullFollows: pullFollows) : BurstOutcome(wakeAtMs: atMs)
      case .idle:
        return await afterPush(idleWakeAtMs(), pullFollows: pullFollows)
      case .paused:
        return BurstOutcome(wakeAtMs: Int64.max)
      }
    }
    return BurstOutcome(wakeAtMs: clock(), continuing: !Task.isCancelled)
  }

  private func pullDue() -> Bool { pullBehind() || clock() >= scheduledPullAtMs() }

  private func pullBehind() -> Bool {
    stateLock.lock()
    defer { stateLock.unlock() }
    return pullRequestSeq > completedPullSeq
  }

  private func pushDrained() -> Bool {
    stateLock.lock()
    let pending = latestPending
    let env = cachedEnv
    stateLock.unlock()
    return pending.summary(SyncPolicy.uploadTiers(env)).pendingRows <= 0
  }

  private func idleWakeAtMs() -> Int64 {
    if (currentEnv().ridingSamples || isRidingSamples()) && !storageFailed() && !isAccountDeleting() {
      return clock() + SyncPolicy.rideIntervalMs
    }
    return Int64.max
  }

  private func afterPush(_ pushWakeAtMs: Int64, pullFollows: Bool) async -> BurstOutcome {
    let pullOutcome: BurstOutcome
    if storageFailed() || isAccountDeleting() || !currentEnv().credentialReady {
      pullOutcome = BurstOutcome(wakeAtMs: Int64.max)
    } else if pullFollows {
      pullOutcome = await drainPull()
    } else {
      pullOutcome = BurstOutcome(wakeAtMs: scheduledPullAtMs())
    }
    return BurstOutcome(
      wakeAtMs: min(pushWakeAtMs, pullOutcome.wakeAtMs),
      continuing: pullOutcome.continuing,
      interrupted: pullOutcome.interrupted,
      pulled: pullOutcome.pulled
    )
  }

  private func drainPull() async -> BurstOutcome {
    let generation = currentGeneration()
    let targetSeq = currentPullRequestSeq()
    let bound: Bool
    do {
      bound = try store.readBinding() != nil
    } catch {
      return BurstOutcome(wakeAtMs: clock() + SyncPolicy.backoffStartMs, interrupted: true)
    }
    if !bound {
      completePull(generation: generation, targetSeq: targetSeq)
      return BurstOutcome(wakeAtMs: scheduleNextPull())
    }
    var pages = 0
    for tier in Self.pullOrder {
      tierLoop: while true {
        pages += 1
        if Task.isCancelled { return BurstOutcome(wakeAtMs: clock(), continuing: false) }
        if pages > Self.maxDrainSteps { return BurstOutcome(wakeAtMs: clock(), continuing: true) }
        switch await pullStep(tier) {
        case nil:
          break tierLoop
        case .pulled(let result, let hasMore):
          if !result.mutatedTables.isEmpty { await onPulled(result) }
          if !hasMore { break tierLoop }
        case .waiting(let atMs):
          return BurstOutcome(wakeAtMs: atMs)
        case .paused:
          return BurstOutcome(wakeAtMs: Int64.max)
        default:
          return BurstOutcome(wakeAtMs: scheduleNextPull(), interrupted: true)
        }
      }
    }
    return BurstOutcome(wakeAtMs: await finishPull(generation: generation, targetSeq: targetSeq), pulled: true)
  }

  private func pullStep(_ tier: SyncTier) async -> SyncPass? {
    await passLock.withLock {
      if storageFailed() || isAccountDeleting() { return .waiting(atMs: Int64.max) }
      let env = await resolveEnvironment()
      if !SyncPolicy.pullTiers(env).contains(tier) { return nil }
      let decision = SyncPolicy.decidePull(
        SyncState(
          nowMs: clock(),
          pendingRows: 0,
          ridingSamples: env.ridingSamples,
          online: env.online,
          credentialReady: env.credentialReady,
          onlineBlocked: env.onlineBlocked,
          syncEnabled: env.syncEnabled,
          pause: engine.currentPause(),
          retryAtMs: engine.currentRetryAtMs()
        )
      )
      stateLock.lock()
      let pending = latestPending
      stateLock.unlock()
      switch decision {
      case .paused(let reason):
        _ = publish(pending: pending, env: env, syncing: false)
        return .paused(reason)
      case .wait(let atMs):
        _ = publish(pending: pending, env: env, syncing: false)
        return .waiting(atMs: atMs)
      case .sendNow:
        break
      }
      _ = publish(pending: pending, env: env, syncing: true)
      let pass = await engine.pull(tier: tier)
      syncMirroredEngineState()
      var pulled = false
      if case .pulled(let result, _) = pass {
        pulled = true
        stateLock.lock()
        sessionDownloadedRows += result.appliedRows
        stateLock.unlock()
      }
      _ = publish(pending: pending, env: env, syncing: pulled)
      return pass
    }
  }

  private func finishPull(generation: Int64, targetSeq: Int64) async -> Int64 {
    await passLock.withLock {
      let nowMs = clock()
      let nextAtMs = scheduleNextPull()
      if currentGeneration() != generation { return nextAtMs }
      completePull(generation: generation, targetSeq: targetSeq)
      stampSynced(nowMs)
      return nextAtMs
    }
  }

  private func stampSynced(_ nowMs: Int64) {
    let env = currentEnv()
    stateLock.lock()
    let fallback = latestPending
    stateLock.unlock()
    let pending = readPendingSafe(fallback: fallback)
    if pending.riderSummary(SyncPolicy.countedTiers(env)).pendingRows <= 0 && !SyncPolicy.ridesPullDeferredForWifi(env) {
      do {
        try store.writeLastSyncedAtMs(nowMs)
        stateLock.lock()
        lastSyncedAtMs = nowMs
        stateLock.unlock()
        // intentional-suppression: an unwritable last-synced stamp keeps the previous value; the next round retries
      } catch {}
    }
    _ = publish(pending: pending, env: env, syncing: nil)
  }

  private func incrementPullRequest() {
    stateLock.lock()
    pullRequestSeq += 1
    stateLock.unlock()
  }

  private func currentPullRequestSeq() -> Int64 {
    stateLock.lock()
    defer { stateLock.unlock() }
    return pullRequestSeq
  }

  private func completePull(generation: Int64, targetSeq: Int64) {
    stateLock.lock()
    if generationCounter == generation { completedPullSeq = max(completedPullSeq, targetSeq) }
    stateLock.unlock()
  }

  private func scheduledPullAtMs() -> Int64 {
    stateLock.lock()
    defer { stateLock.unlock() }
    return nextPullAtMs
  }

  private func scheduleNextPull() -> Int64 {
    let atMs = clock() + SyncPolicy.idleIntervalMs
    stateLock.lock()
    nextPullAtMs = atMs
    stateLock.unlock()
    return atMs
  }

  private func drainStep(continuing: Bool, pullFollows: Bool = false) async -> SyncPass {
    await passLock.withLock {
      if storageFailed() || isAccountDeleting() || Task.isCancelled {
        endSyncing()
        return .idle
      }
      var env = await resolveEnvironment()
      if Task.isCancelled {
        endSyncing()
        return .idle
      }
      if !env.credentialReady {
        _ = publish(pending: readPendingSafe(), env: env, syncing: false)
        return .paused(.authentication)
      }
      do {
        if try ensureAccountBound(env) {
          env = await resolveEnvironment()
        }
      } catch {
        _ = publish(pending: readPendingSafe(), env: env, syncing: false)
        return .waiting(atMs: clock() + SyncPolicy.backoffStartMs)
      }
      let beforePending = readPendingSafe()
      let uploadTiers = SyncPolicy.uploadTiers(env)
      let beforeRows = beforePending.summary(uploadTiers).pendingRows
      let preDecision = SyncPolicy.decide(
        SyncState(
          nowMs: clock(),
          pendingRows: beforeRows,
          ridingSamples: env.ridingSamples,
          online: env.online,
          credentialReady: env.credentialReady,
          onlineBlocked: env.onlineBlocked,
          syncEnabled: env.syncEnabled,
          pause: engine.currentPause(),
          retryAtMs: engine.currentRetryAtMs()
        )
      )
      switch preDecision {
      case .paused(let reason):
        _ = publish(pending: beforePending, env: env, syncing: false)
        return .paused(reason)
      case .wait(let atMs):
        if beforeRows <= 0 {
          stateLock.lock()
          sessionUploadedRows = 0
          sessionTotalRows = 0
          stateLock.unlock()
        }
        _ = publish(pending: beforePending, env: env, syncing: continuing && pullFollows ? nil : false)
        return .waiting(atMs: atMs)
      case .sendNow:
        break
      }

      stateLock.lock()
      if beforeRows > 0 && sessionTotalRows == 0 {
        sessionTotalRows = beforeRows
        sessionUploadedRows = 0
      }
      stateLock.unlock()
      _ = publish(pending: beforePending, env: env, syncing: true)

      let pass = await engine.runOnce()

      let afterPending = readPendingSafe(fallback: beforePending)
      let afterRows = afterPending.summary(uploadTiers).pendingRows
      stateLock.lock()
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      mirroredServerUnreachable = engine.isServerUnreachable()
      switch pass {
      case .sent(let rowCount, let morePending, _):
        sessionUploadedRows += rowCount
        if !morePending {
          sessionUploadedRows = 0
          sessionTotalRows = 0
        } else {
          sessionTotalRows = max(sessionTotalRows, sessionUploadedRows + afterRows)
        }
      case .idle:
        sessionUploadedRows = 0
        sessionTotalRows = 0
      default:
        if sessionTotalRows > 0 {
          sessionTotalRows = max(sessionTotalRows, sessionUploadedRows + afterRows)
        }
      }
      stateLock.unlock()

      let holdsSyncing: Bool
      switch pass {
      case .sent(_, let morePending, _): holdsSyncing = morePending || pullFollows
      case .retry: holdsSyncing = true
      case .idle: holdsSyncing = pullFollows
      default: holdsSyncing = false
      }
      _ = publish(pending: afterPending, env: env, syncing: continuing && holdsSyncing)
      return pass
    }
  }

  func onCredentialProvisioned(accountId: String, serverBaseUrl: String) async throws {
    setAccountDeleting(false)
    try await passLock.withLock {
      let result = try store.bindAccount(accountId: accountId, serverBaseUrl: serverBaseUrl, nowMs: clock())
      if result.resetOccurred {
        incrementGeneration()
        resetAccountState()
      }
      engine.resume()
      syncMirroredEngineState()
    }
    incrementPullRequest()
    _ = await refreshStatus()
    start()
    kick()
  }

  func onCredentialCleared() async {
    incrementGeneration()
    stop()
    await passLock.withLock {
      engine.resume()
      stateLock.lock()
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      mirroredServerUnreachable = engine.isServerUnreachable()
      activeSyncing = false
      sessionUploadedRows = 0
      sessionTotalRows = 0
      sessionDownloadedRows = 0
      stateLock.unlock()
    }
    _ = await refreshStatus()
  }

  func clearCredentialAsync() {
    incrementGeneration()
    stop()
    Task { [weak self] in
      await self?.onCredentialCleared()
    }
  }

  func teardownForAccountDeletion() async throws {
    setAccountDeleting(true)
    incrementGeneration()
    stop()
    try await passLock.withLock {
      try store.clearBindingAndCursors()
      resetAccountState()
      engine.resume()
      stateLock.lock()
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      mirroredServerUnreachable = engine.isServerUnreachable()
      activeSyncing = false
      stateLock.unlock()
    }
    _ = await refreshStatus()
  }

  func onDatabaseReplaced() async {
    incrementGeneration()
    await passLock.withLock {
      resetAccountState()
      engine.resume()
      stateLock.lock()
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      mirroredServerUnreachable = engine.isServerUnreachable()
      activeSyncing = false
      stateLock.unlock()
      let env = await resolveEnvironment()
      // intentional-suppression: binding will be retried on the next drain pass if DB is not ready yet
      try? ensureAccountBound(env)
    }
    _ = await refreshStatus()
    requestPull()
  }

  @discardableResult
  func refreshStatus() async -> SyncStatusSnapshot {
    if storageFailed() { return statusSnapshot() }
    let env = await resolveEnvironment()
    return publish(pending: readPendingSafe(), env: env, syncing: nil)
  }

  private func resolveEnvironment() async -> SyncEnvironment {
    let rawEnv = await environmentProvider()
    let env = SyncEnvironment(
      ridingSamples: rawEnv.ridingSamples || isRidingSamples(),
      online: rawEnv.online,
      wifiOnly: rawEnv.wifiOnly,
      onWifi: rawEnv.onWifi,
      credentialReady: rawEnv.credentialReady,
      onlineBlocked: rawEnv.onlineBlocked,
      syncEnabled: rawEnv.syncEnabled,
      ridesSyncEnabled: rawEnv.ridesSyncEnabled,
      placesSyncEnabled: rawEnv.placesSyncEnabled,
      accountId: rawEnv.accountId,
      serverBaseUrl: rawEnv.serverBaseUrl
    )
    setEnv(env)
    loadLastSyncedAt()
    return env
  }

  private func loadLastSyncedAt() {
    stateLock.lock()
    let loaded = lastSyncedLoaded
    stateLock.unlock()
    if loaded { return }
    let stored: Int64?
    do {
      stored = try store.readLastSyncedAtMs()
    } catch {
      // intentional-suppression: unreadable last-synced stamp stays unknown and is retried on the next status read
      return
    }
    stateLock.lock()
    if !lastSyncedLoaded {
      lastSyncedAtMs = stored
      lastSyncedLoaded = true
    }
    stateLock.unlock()
  }

  private func resetAccountState() {
    stateLock.lock()
    recordedFailures.removeAll()
    drainFailureRecorded = false
    followUps.reset()
    lastSyncedAtMs = nil
    lastSyncedLoaded = true
    sessionUploadedRows = 0
    sessionTotalRows = 0
    sessionDownloadedRows = 0
    completedPullSeq = 0
    pullRequestSeq = 1
    nextPullAtMs = 0
    stateLock.unlock()
  }

  private func readPendingSafe(fallback: SyncTierPending = .empty) -> SyncTierPending {
    // intentional-suppression: unreadable summary falls back to prior/empty counts while DB recovers
    (try? store.pendingByTier()) ?? fallback
  }

  @discardableResult
  private func ensureAccountBound(_ env: SyncEnvironment) throws -> Bool {
    guard env.credentialReady, let accountId = env.accountId, let serverBaseUrl = env.serverBaseUrl else { return false }
    let normalizedOrigin = serverBaseUrl.hasSuffix("/") ? String(serverBaseUrl.dropLast()) : serverBaseUrl
    let existing = try store.readBinding()
    if let existing, existing.accountId == accountId && existing.serverBaseUrl == normalizedOrigin { return false }
    let result = try store.bindAccount(accountId: accountId, serverBaseUrl: normalizedOrigin, nowMs: clock())
    if result.resetOccurred {
      incrementGeneration()
      resetAccountState()
    }
    return result.resetOccurred
  }

  private func syncMirroredEngineState() {
    stateLock.lock()
    mirroredPause = engine.currentPause()
    mirroredRetryAtMs = engine.currentRetryAtMs()
    mirroredServerUnreachable = engine.isServerUnreachable()
    stateLock.unlock()
  }

  private func incrementGeneration() {
    stateLock.lock()
    generationCounter += 1
    stateLock.unlock()
  }

  private func idleWakeIntervalMs() -> Int64 {
    (currentEnv().ridingSamples || isRidingSamples()) ? SyncPolicy.rideIntervalMs : SyncPolicy.idleIntervalMs
  }

  private func runLoop() async {
    while !Task.isCancelled {
      let nextWakeAtMs = await drainBurst()
      if Task.isCancelled { break }
      await awaitNextWake(wakeAtMs: nextWakeAtMs)
    }
    endSyncing()
    await finishDrain(.interrupted)
  }

  private func endSyncing() {
    stateLock.lock()
    guard activeSyncing else {
      stateLock.unlock()
      return
    }
    let pending = latestPending
    let env = cachedEnv
    stateLock.unlock()
    _ = publish(pending: pending, env: env, syncing: false)
  }

  private func awaitNextWake(wakeAtMs: Int64) async {
    if wakeAtMs == Int64.max {
      await waitForKick()
      return
    }
    let waitMs = max(wakeAtMs - clock(), 100)
    let timer = Task { [weak self] in
      do {
        try await Task.sleep(nanoseconds: UInt64(waitMs) * 1_000_000)
      } catch {
        return
      }
      guard !Task.isCancelled else { return }
      self?.kick()
    }
    await waitForKick()
    timer.cancel()
  }

  private func waitForKick() async {
    await withCheckedContinuation { continuation in
      stateLock.lock()
      if pendingKick || Task.isCancelled {
        pendingKick = false
        stateLock.unlock()
        continuation.resume()
      } else {
        kickContinuation = continuation
        stateLock.unlock()
      }
    }
  }

  private func currentGeneration() -> Int64 {
    stateLock.lock()
    defer { stateLock.unlock() }
    return generationCounter
  }

  private func isAccountDeleting() -> Bool {
    stateLock.lock()
    defer { stateLock.unlock() }
    return accountDeleting
  }

  private func setAccountDeleting(_ value: Bool) {
    stateLock.lock()
    accountDeleting = value
    stateLock.unlock()
  }

  private func currentEnv() -> SyncEnvironment {
    stateLock.lock()
    defer { stateLock.unlock() }
    return cachedEnv
  }

  private func setEnv(_ env: SyncEnvironment) {
    stateLock.lock()
    cachedEnv = env
    stateLock.unlock()
  }

  private func recordUniqueFailure(reason: SyncPauseReason, detail: String) {
    let key = "\(reason.rawValue):\(detail)"
    stateLock.lock()
    let inserted = recordedFailures.insert(key).inserted
    stateLock.unlock()
    if inserted {
      recordFailure(reason, detail)
    }
  }

  private func publish(
    pending: SyncTierPending,
    env: SyncEnvironment,
    syncing: Bool?
  ) -> SyncStatusSnapshot {
    let counted = pending.riderSummary(SyncPolicy.countedTiers(env))
    let uploadable = pending.riderSummary(SyncPolicy.uploadTiers(env))
    stateLock.lock()
    if let syncing { activeSyncing = syncing }
    latestPending = pending
    let pause = mirroredPause
    let retryAtMs = mirroredRetryAtMs
    let state = SyncState(
      nowMs: clock(),
      pendingRows: uploadable.pendingRows,
      ridingSamples: env.ridingSamples,
      online: env.online,
      credentialReady: env.credentialReady,
      onlineBlocked: env.onlineBlocked,
      syncEnabled: env.syncEnabled,
      pause: pause,
      retryAtMs: retryAtMs,
      wifiDeferredRows: counted.pendingRows - uploadable.pendingRows,
      syncing: activeSyncing,
      pullBehind: pullRequestSeq > completedPullSeq,
      ridesPullDeferredForWifi: SyncPolicy.ridesPullDeferredForWifi(env),
      serverUnreachable: mirroredServerUnreachable,
      deletingServerCopy: deletingServerCopy
    )
    let activity = SyncPolicy.describe(state)
    let snapshot = SyncStatusSnapshot(
      activity: activity,
      pauseReason: activity == .paused ? pause : nil,
      pendingRows: counted.pendingRows,
      pendingBytes: counted.pendingBytes,
      uploadedRows: sessionUploadedRows,
      totalRows: sessionTotalRows,
      downloadedRows: sessionDownloadedRows,
      lastSyncedAtMs: lastSyncedAtMs,
      wifiOnly: env.wifiOnly,
      syncEnabled: env.syncEnabled,
      ridesSyncEnabled: env.ridesSyncEnabled,
      placesSyncEnabled: env.placesSyncEnabled,
      syncing: activeSyncing
    )
    latestSnapshot = snapshot
    let currentListeners = Array(listeners.values)
    stateLock.unlock()
    for listener in currentListeners {
      listener(snapshot)
    }
    return snapshot
  }

  private final class WeakBox: @unchecked Sendable {
    weak var value: SyncCoordinator?
  }

  private static func makeShared() -> SyncCoordinator {
    let store = SyncStore()
    let net = SyncNetworkState()
    let box = WeakBox()
    let coordinator = SyncCoordinator(
      store: store,
      transportProvider: {
        SyncHttpTransport { box.value?.isAccountDeleting() ?? false }
      },
      environmentProvider: {
        let serverBaseUrl = AppStatusCoordinator.serverBaseUrl
        // intentional-suppression: unreadable keychain credential maps to signed-out sync environment
        let credential = try? DeviceCredentialStore.shared.read()
        let normalizedServer = serverBaseUrl.hasSuffix("/") ? String(serverBaseUrl.dropLast()) : serverBaseUrl
        let credentialReady: Bool
        if let credential {
          let normalizedCred = credential.serverUrl.hasSuffix("/")
            ? String(credential.serverUrl.dropLast())
            : credential.serverUrl
          credentialReady = normalizedCred == normalizedServer
        } else {
          credentialReady = false
        }
        let (online, onWifi) = net.current()
        // intentional-suppression: unreadable wifi-only preference defaults to false until DB is ready
        let wifiOnly = (try? store.readSyncWifiOnly()) ?? false
        // intentional-suppression: unreadable rides-sync preference defaults to off until DB is ready
        let ridesSyncEnabled = (try? store.readSyncRidesEnabled()) ?? false
        // intentional-suppression: unreadable places-sync preference defaults to off until DB is ready
        let placesSyncEnabled = (try? store.readSyncPlacesEnabled()) ?? false
        // intentional-suppression: unreadable sync preference keeps sync on until DB is ready
        let syncEnabled = (try? store.readSyncEnabled()) ?? true
        let blocked = await MainActor.run { AppStatusCoordinator.shared.onlineBlocked }
        return SyncEnvironment(
          ridingSamples: box.value?.isRidingSamples() ?? false,
          online: online,
          wifiOnly: wifiOnly,
          onWifi: onWifi,
          credentialReady: credentialReady,
          onlineBlocked: blocked,
          syncEnabled: syncEnabled,
          ridesSyncEnabled: ridesSyncEnabled,
          placesSyncEnabled: placesSyncEnabled,
          accountId: credentialReady ? credential?.accountId : nil,
          serverBaseUrl: credentialReady ? normalizedServer : nil
        )
      },
      recordFailure: { reason, detail in
        TelemetryRepository.shared.recordDiagnosticEvent(
          eventName: "sync_upload_paused",
          properties: [
            "operation": "sync",
            "phase": reason.rawValue,
            "message": "Sync upload paused",
            "sync_failure": reason.rawValue,
            "sync_detail": detail,
            "app_version": AppStatusCoordinator.installedMarketingVersion(),
          ]
        )
      },
      networkState: net,
      onPulled: { result in await SyncPullFanOut.apply(result) },
      onDrainEnded: { MaintenanceRunner.shared.onSyncDrained() },
      recordDrain: { report in
        TelemetryRepository.shared.recordDiagnosticEvent(eventName: "sync_finished", properties: report.properties)
      }
    )
    box.value = coordinator
    return coordinator
  }
}
