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
  let lastUploadAtMs: Int64?
  let wifiOnly: Bool
  let choicePrompted: Bool
  let syncing: Bool

  func toMap() -> [String: Any?] {
    [
      "activity": activity.rawValue,
      "pauseReason": pauseReason?.rawValue,
      "pendingRows": pendingRows,
      "pendingBytes": pendingBytes,
      "uploadedRows": uploadedRows,
      "totalRows": totalRows,
      "lastUploadAtMs": lastUploadAtMs,
      "wifiOnly": wifiOnly,
      "choicePrompted": choicePrompted,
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

private struct ClosureSyncTransport: SyncTransport {
  let handler: @Sendable (String) async -> SyncResponse
  func send(_ body: String) async -> SyncResponse { await handler(body) }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncCoordinator.kt `SyncCoordinator`
final class SyncCoordinator: @unchecked Sendable {
  static let syncPath = "/api/sync"
  private static let maxDrainSteps = 50

  static let shared: SyncCoordinator = makeShared()

  private let store: SyncStore
  private let transportProvider: @Sendable () -> SyncTransport
  private let environmentProvider: () async -> SyncEnvironment
  private let clock: () -> Int64
  private let storageFailed: () -> Bool
  private let recordFailure: (SyncPauseReason, String) -> Void
  private let networkState: SyncNetworkState?

  private let passLock = SyncPassLock()
  private let stateLock = NSLock()

  private var generationCounter: Int64 = 0
  private var accountDeleting = false
  private var ridingSamplesActive = false
  private var loopTask: Task<Void, Never>?
  private var kickContinuation: CheckedContinuation<Void, Never>?
  private var pendingKick = false
  private var lastUploadAtMs: Int64?
  private var mirroredPause: SyncPauseReason?
  private var mirroredRetryAtMs: Int64 = 0
  private var activeSyncing = false
  private var sessionUploadedRows = 0
  private var sessionTotalRows = 0
  private var cachedEnv = SyncEnvironment(
    ridingSamples: false,
    online: false,
    wifiOnly: false,
    onWifi: false,
    credentialReady: false,
    onlineBlocked: false,
    choicePrompted: false
  )
  private var latestSnapshot = SyncStatusSnapshot(
    activity: .signedOut,
    pauseReason: nil,
    pendingRows: 0,
    pendingBytes: 0,
    uploadedRows: 0,
    totalRows: 0,
    lastUploadAtMs: nil,
    wifiOnly: false,
    choicePrompted: false,
    syncing: false
  )
  private var listeners: [UUID: (SyncStatusSnapshot) -> Void] = [:]
  private var recordedFailures: Set<String> = []
  private var engine: SyncEngine!

  private final class SourceAdapter: SyncSource {
    unowned let owner: SyncCoordinator
    init(_ owner: SyncCoordinator) { self.owner = owner }

    func generation() -> Int64 { owner.currentGeneration() }
    func pendingCount() async throws -> Int { try owner.store.pendingCount() }
    func pending(rowCap: Int) async throws -> SyncPendingSnapshot { try owner.store.readPending(rowCap: rowCap) }
    func commit(fenceTicket: Int64, advances: [SyncTable: Int64]) async throws -> Bool {
      try owner.store.commitAdvances(fenceTicket: fenceTicket, advances: advances)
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
    networkState: SyncNetworkState? = nil
  ) {
    self.store = store
    self.transportProvider = transportProvider
    self.environmentProvider = environmentProvider
    self.clock = clock
    self.storageFailed = storageFailed
    self.recordFailure = recordFailure
    self.networkState = networkState
    self.engine = SyncEngine(
      source: SourceAdapter(self),
      transport: ClosureSyncTransport { [weak self] body in
        guard let self else { return .transient("released") }
        return await self.transportProvider().send(body)
      },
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
    networkState?.start { [weak self] in self?.kick() }
    loopTask = Task.detached(priority: .utility) { [weak self] in
      await self?.runLoop()
    }
    stateLock.unlock()
    kick()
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
    if changed {
      kick()
    }
  }

  func triggerManualSync() async {
    await passLock.withLock {
      engine.clearBackoff()
      if engine.currentPause() != .authentication {
        engine.resume()
      }
      syncMirroredEngineState()
    }
    kick()
  }

  @discardableResult
  func setWifiOnly(_ enabled: Bool) async throws -> SyncStatusSnapshot {
    try store.writeSyncWifiOnly(enabled, nowMs: clock())
    let snapshot = await refreshStatus()
    kick()
    return snapshot
  }

  @discardableResult
  func markChoicePrompted() async throws -> SyncStatusSnapshot {
    try store.writeSyncChoicePrompted(true, nowMs: clock())
    let snapshot = await refreshStatus()
    kick()
    return snapshot
  }

  @discardableResult
  func drainOnce() async -> SyncPass {
    await passLock.withLock {
      if storageFailed() || isAccountDeleting() || Task.isCancelled { return .idle }
      // intentional-suppression: unreadable choice-prompted preference defaults to false until DB is ready
      let choicePrompted = (try? store.readSyncChoicePrompted()) ?? false
      let rawEnv = await environmentProvider()
      if Task.isCancelled { return .idle }
      let env = SyncEnvironment(
        ridingSamples: rawEnv.ridingSamples || isRidingSamples(),
        online: rawEnv.online,
        wifiOnly: rawEnv.wifiOnly,
        onWifi: rawEnv.onWifi,
        credentialReady: rawEnv.credentialReady,
        onlineBlocked: rawEnv.onlineBlocked,
        choicePrompted: choicePrompted,
        accountId: rawEnv.accountId,
        serverBaseUrl: rawEnv.serverBaseUrl
      )
      setEnv(env)
      if !env.credentialReady {
        // intentional-suppression: status summary fallback preserves empty counts while signed out
        let beforeSummary = (try? store.pendingSummary()) ?? SyncPendingSummary(pendingRows: 0, pendingBytes: 0)
        _ = publish(summary: beforeSummary, env: env, choicePrompted: choicePrompted, syncing: false)
        return .paused(.authentication)
      }
      do {
        try ensureAccountBound(env)
      } catch {
        // intentional-suppression: status summary fallback preserves empty counts on binding DB error
        let beforeSummary = (try? store.pendingSummary()) ?? SyncPendingSummary(pendingRows: 0, pendingBytes: 0)
        _ = publish(summary: beforeSummary, env: env, choicePrompted: choicePrompted, syncing: false)
        return .waiting(atMs: clock() + SyncPolicy.backoffStartMs)
      }
      // intentional-suppression: status summary fallback lets engine.runOnce() handle any real DB error
      let beforeSummary = (try? store.pendingSummary()) ?? SyncPendingSummary(pendingRows: 0, pendingBytes: 0)
      let preDecision = SyncPolicy.decide(
        SyncState(
          nowMs: clock(),
          pendingRows: beforeSummary.pendingRows,
          ridingSamples: env.ridingSamples,
          online: env.online,
          wifiOnly: env.wifiOnly,
          onWifi: env.onWifi,
          credentialReady: env.credentialReady,
          onlineBlocked: env.onlineBlocked,
          pause: engine.currentPause(),
          retryAtMs: engine.currentRetryAtMs(),
          choicePrompted: choicePrompted
        )
      )
      switch preDecision {
      case .paused(let reason):
        _ = publish(summary: beforeSummary, env: env, choicePrompted: choicePrompted, syncing: false)
        return .paused(reason)
      case .wait(let atMs):
        if beforeSummary.pendingRows <= 0 {
          stateLock.lock()
          sessionUploadedRows = 0
          sessionTotalRows = 0
          stateLock.unlock()
        }
        _ = publish(summary: beforeSummary, env: env, choicePrompted: choicePrompted, syncing: false)
        return .waiting(atMs: atMs)
      case .sendNow:
        break
      }

      stateLock.lock()
      if beforeSummary.pendingRows > 0 && sessionTotalRows == 0 {
        sessionTotalRows = beforeSummary.pendingRows
        sessionUploadedRows = 0
      }
      activeSyncing = true
      stateLock.unlock()
      _ = publish(summary: beforeSummary, env: env, choicePrompted: choicePrompted, syncing: true)

      let pass = await engine.runOnce()

      // intentional-suppression: post-pass status summary fallback preserves prior counts if read fails
      let afterSummary = (try? store.pendingSummary()) ?? beforeSummary
      stateLock.lock()
      activeSyncing = false
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      switch pass {
      case .sent(let rowCount, let morePending):
        lastUploadAtMs = clock()
        sessionUploadedRows += rowCount
        if !morePending {
          sessionUploadedRows = 0
          sessionTotalRows = 0
        } else {
          sessionTotalRows = max(sessionTotalRows, sessionUploadedRows + afterSummary.pendingRows)
        }
      case .idle:
        sessionUploadedRows = 0
        sessionTotalRows = 0
      default:
        if sessionTotalRows > 0 {
          sessionTotalRows = max(sessionTotalRows, sessionUploadedRows + afterSummary.pendingRows)
        }
      }
      stateLock.unlock()

      _ = publish(summary: afterSummary, env: env, choicePrompted: choicePrompted, syncing: false)
      return pass
    }
  }

  func onCredentialProvisioned(accountId: String, serverBaseUrl: String) async throws {
    setAccountDeleting(false)
    try await passLock.withLock {
      let result = try store.bindAccount(accountId: accountId, serverBaseUrl: serverBaseUrl, nowMs: clock())
      if result.resetOccurred {
        stateLock.lock()
        generationCounter += 1
        recordedFailures.removeAll()
        lastUploadAtMs = nil
        sessionUploadedRows = 0
        sessionTotalRows = 0
        stateLock.unlock()
      }
      engine.resume()
      syncMirroredEngineState()
    }
    _ = await refreshStatus()
    start()
  }

  func onCredentialCleared() async {
    incrementGeneration()
    stop()
    await passLock.withLock {
      engine.resume()
      stateLock.lock()
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      sessionUploadedRows = 0
      sessionTotalRows = 0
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
      engine.resume()
      stateLock.lock()
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      recordedFailures.removeAll()
      lastUploadAtMs = nil
      sessionUploadedRows = 0
      sessionTotalRows = 0
      stateLock.unlock()
    }
    _ = await refreshStatus()
  }

  func onDatabaseReplaced() async {
    incrementGeneration()
    await passLock.withLock {
      engine.resume()
      stateLock.lock()
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      recordedFailures.removeAll()
      lastUploadAtMs = nil
      sessionUploadedRows = 0
      sessionTotalRows = 0
      stateLock.unlock()
      // intentional-suppression: unreadable choice-prompted preference defaults to false until DB is ready
      let choicePrompted = (try? store.readSyncChoicePrompted()) ?? false
      let rawEnv = await environmentProvider()
      let env = SyncEnvironment(
        ridingSamples: rawEnv.ridingSamples || isRidingSamples(),
        online: rawEnv.online,
        wifiOnly: rawEnv.wifiOnly,
        onWifi: rawEnv.onWifi,
        credentialReady: rawEnv.credentialReady,
        onlineBlocked: rawEnv.onlineBlocked,
        choicePrompted: choicePrompted,
        accountId: rawEnv.accountId,
        serverBaseUrl: rawEnv.serverBaseUrl
      )
      setEnv(env)
      // intentional-suppression: binding will be retried on the next drain pass if DB is not ready yet
      try? ensureAccountBound(env)
    }
    _ = await refreshStatus()
    kick()
  }

  @discardableResult
  func refreshStatus() async -> SyncStatusSnapshot {
    if storageFailed() { return statusSnapshot() }
    // intentional-suppression: unreadable choice-prompted preference defaults to false until DB is ready
    let choicePrompted = (try? store.readSyncChoicePrompted()) ?? false
    let rawEnv = await environmentProvider()
    let env = SyncEnvironment(
      ridingSamples: rawEnv.ridingSamples || isRidingSamples(),
      online: rawEnv.online,
      wifiOnly: rawEnv.wifiOnly,
      onWifi: rawEnv.onWifi,
      credentialReady: rawEnv.credentialReady,
      onlineBlocked: rawEnv.onlineBlocked,
      choicePrompted: choicePrompted,
      accountId: rawEnv.accountId,
      serverBaseUrl: rawEnv.serverBaseUrl
    )
    setEnv(env)
    // intentional-suppression: status refresh fallback returns empty summary while DB is unavailable
    let summary = (try? store.pendingSummary()) ?? SyncPendingSummary(pendingRows: 0, pendingBytes: 0)
    stateLock.lock()
    let syncing = activeSyncing
    stateLock.unlock()
    return publish(summary: summary, env: env, choicePrompted: choicePrompted, syncing: syncing)
  }

  private func ensureAccountBound(_ env: SyncEnvironment) throws {
    guard env.credentialReady, let accountId = env.accountId, let serverBaseUrl = env.serverBaseUrl else { return }
    let normalizedOrigin = serverBaseUrl.hasSuffix("/") ? String(serverBaseUrl.dropLast()) : serverBaseUrl
    let existing = try store.readBinding()
    if let existing, existing.accountId == accountId && existing.serverBaseUrl == normalizedOrigin { return }
    let result = try store.bindAccount(accountId: accountId, serverBaseUrl: normalizedOrigin, nowMs: clock())
    if result.resetOccurred {
      stateLock.lock()
      generationCounter += 1
      recordedFailures.removeAll()
      lastUploadAtMs = nil
      sessionUploadedRows = 0
      sessionTotalRows = 0
      stateLock.unlock()
    }
  }

  private func syncMirroredEngineState() {
    stateLock.lock()
    mirroredPause = engine.currentPause()
    mirroredRetryAtMs = engine.currentRetryAtMs()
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
      var nextWakeAtMs = clock() + idleWakeIntervalMs()
      var continueImmediately = false
      var steps = 0
      while steps < Self.maxDrainSteps && !Task.isCancelled {
        steps += 1
        let pass = await drainOnce()
        switch pass {
        case .sent(_, let morePending):
          if !morePending {
            nextWakeAtMs = clock() + idleWakeIntervalMs()
            continueImmediately = false
            steps = Self.maxDrainSteps
          } else {
            continueImmediately = true
          }
        case .retry:
          continueImmediately = true
          continue
        case .waiting(let atMs):
          nextWakeAtMs = atMs
          continueImmediately = false
          steps = Self.maxDrainSteps
        case .idle:
          if (currentEnv().ridingSamples || isRidingSamples()) && !storageFailed() && !isAccountDeleting() {
            nextWakeAtMs = clock() + SyncPolicy.rideIntervalMs
          } else {
            nextWakeAtMs = Int64.max
          }
          continueImmediately = false
          steps = Self.maxDrainSteps
        case .paused:
          nextWakeAtMs = Int64.max
          continueImmediately = false
          steps = Self.maxDrainSteps
        }
      }
      if continueImmediately {
        nextWakeAtMs = clock()
      }
      if Task.isCancelled { break }
      await awaitNextWake(wakeAtMs: nextWakeAtMs)
    }
  }

  private func awaitNextWake(wakeAtMs: Int64) async {
    if wakeAtMs == Int64.max {
      await waitForKick()
      return
    }
    let waitMs = max(wakeAtMs - clock(), 100)
    let timer = Task { [weak self] in
      // intentional-suppression: timer cancellation is expected when an explicit kick wakes the loop
      try? await Task.sleep(nanoseconds: UInt64(waitMs) * 1_000_000)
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
    summary: SyncPendingSummary,
    env: SyncEnvironment,
    choicePrompted: Bool,
    syncing: Bool
  ) -> SyncStatusSnapshot {
    stateLock.lock()
    let pause = mirroredPause
    let retryAtMs = mirroredRetryAtMs
    let state = SyncState(
      nowMs: clock(),
      pendingRows: summary.pendingRows,
      ridingSamples: env.ridingSamples,
      online: env.online,
      wifiOnly: env.wifiOnly,
      onWifi: env.onWifi,
      credentialReady: env.credentialReady,
      onlineBlocked: env.onlineBlocked,
      pause: pause,
      retryAtMs: retryAtMs,
      syncing: syncing,
      choicePrompted: choicePrompted
    )
    let activity = SyncPolicy.describe(state)
    let snapshot = SyncStatusSnapshot(
      activity: activity,
      pauseReason: activity == .paused ? pause : nil,
      pendingRows: summary.pendingRows,
      pendingBytes: summary.pendingBytes,
      uploadedRows: sessionUploadedRows,
      totalRows: sessionTotalRows,
      lastUploadAtMs: lastUploadAtMs,
      wifiOnly: env.wifiOnly,
      choicePrompted: choicePrompted,
      syncing: syncing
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
        ClosureSyncTransport { body in
          let api = VescapeApi.forOrigin(AppStatusCoordinator.serverBaseUrl)
          guard let response = await api.exchange(.post, path: SyncCoordinator.syncPath, body: body) else {
            return .transient("network")
          }
          let deleting = box.value?.isAccountDeleting() ?? false
          return SyncPolicy.classifyHttp(
            status: response.status,
            body: response.body,
            headers: response.headers,
            accountDeleting: deleting
          )
        }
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
        // intentional-suppression: unreadable choice-prompted preference defaults to false until DB is ready
        let choicePrompted = (try? store.readSyncChoicePrompted()) ?? false
        let blocked = await MainActor.run { AppStatusCoordinator.shared.onlineBlocked }
        return SyncEnvironment(
          ridingSamples: box.value?.isRidingSamples() ?? false,
          online: online,
          wifiOnly: wifiOnly,
          onWifi: onWifi,
          credentialReady: credentialReady,
          onlineBlocked: blocked,
          choicePrompted: choicePrompted,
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
      networkState: net
    )
    box.value = coordinator
    return coordinator
  }
}
