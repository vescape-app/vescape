import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncEnvironment`
struct SyncEnvironment: Equatable, Sendable {
  let ridingSamples: Bool
  let online: Bool
  let wifiOnly: Bool
  let onWifi: Bool
  let credentialReady: Bool
  let onlineBlocked: Bool
  let syncEnabled: Bool
  let ridesSyncEnabled: Bool
  let placesSyncEnabled: Bool
  let accountId: String?
  let serverBaseUrl: String?

  init(
    ridingSamples: Bool,
    online: Bool,
    wifiOnly: Bool,
    onWifi: Bool,
    credentialReady: Bool,
    onlineBlocked: Bool,
    syncEnabled: Bool = true,
    ridesSyncEnabled: Bool = false,
    placesSyncEnabled: Bool = false,
    accountId: String? = nil,
    serverBaseUrl: String? = nil
  ) {
    self.ridingSamples = ridingSamples
    self.online = online
    self.wifiOnly = wifiOnly
    self.onWifi = onWifi
    self.credentialReady = credentialReady
    self.onlineBlocked = onlineBlocked
    self.syncEnabled = syncEnabled
    self.ridesSyncEnabled = ridesSyncEnabled
    self.placesSyncEnabled = placesSyncEnabled
    self.accountId = accountId
    self.serverBaseUrl = serverBaseUrl
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncPendingSnapshot`
struct SyncPendingSnapshot {
  let fenceTicket: Int64
  let tiers: Set<SyncTier>
  let tables: [SyncPendingTable]
  let skippedAdvances: [SyncTable: Int64]

  init(
    fenceTicket: Int64,
    tiers: Set<SyncTier>,
    tables: [SyncPendingTable],
    skippedAdvances: [SyncTable: Int64] = [:]
  ) {
    self.fenceTicket = fenceTicket
    self.tiers = tiers
    self.tables = tables
    self.skippedAdvances = skippedAdvances
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncPushCommit`
struct SyncPushCommit {
  let advances: [SyncTable: Int64]
  var syncedChunks: [SyncUploadedChunk] = []
  var chunkBase: Bool?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncSource`
protocol SyncSource: AnyObject {
  func generation() -> Int64
  func pendingCount(tiers: Set<SyncTier>) async throws -> Int
  func pending(rowCap: Int, tiers: Set<SyncTier>) async throws -> SyncPendingSnapshot
  func commit(fenceTicket: Int64, tiers: Set<SyncTier>, push: SyncPushCommit) async throws -> Bool
  func markChunkBaseUnsupported(fenceTicket: Int64) async throws -> Bool
  func fenceTicket() -> Int64
  func binding() async throws -> SyncBinding?
  func pullCursor(tier: SyncTier) async throws -> Int64
  func applyPull(_ page: SyncPullPage, fenceTicket: Int64, binding: SyncBinding) async throws -> SyncPullResult
  func recordPermanentFailure(reason: SyncPauseReason, detail: String) async
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncTransport`
protocol SyncTransport: Sendable {
  func send(_ body: String, replicaId: String?) async -> SyncResponse
  func pull(tier: SyncTier, afterSeq: Int64, limit: Int, replicaId: String?) async -> SyncResponse
  func deleteCopy(_ scope: SyncDeleteScope) async -> SyncResponse
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncPass`
enum SyncPass: Equatable {
  case idle
  case retry
  case sent(rowCount: Int, morePending: Bool, conflicted: Bool = false)
  case pulled(SyncPullResult, hasMore: Bool)
  case waiting(atMs: Int64)
  case paused(SyncPauseReason)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncTransferTotals`
struct SyncTransferTotals: Equatable {
  var uploadedRows = 0
  var downloadedRows = 0
  var requests = 0
  var failedRequests = 0

  var movedData: Bool { uploadedRows > 0 || downloadedRows > 0 }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncEngine`
final class SyncEngine {
  private static let minByteTarget = 16 * 1024
  private static let minPullLimit = 25

  private let source: SyncSource
  private let transport: SyncTransport
  private let environment: () -> SyncEnvironment
  private let clock: () -> Int64

  private var pause: SyncPauseReason?
  private var retryAtMs: Int64 = 0
  private var backoffMs: Int64 = 0
  private var serverUnreachable = false
  private var byteTarget: Int = MAX_SYNC_BATCH_BYTES
  private var pullLimit: Int = MAX_SYNC_BATCH_ROWS
  private var totals = SyncTransferTotals()

  init(
    source: SyncSource,
    transport: SyncTransport,
    environment: @escaping () -> SyncEnvironment,
    clock: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
  ) {
    self.source = source
    self.transport = transport
    self.environment = environment
    self.clock = clock
  }

  func takeTotals() -> SyncTransferTotals {
    defer { totals = SyncTransferTotals() }
    return totals
  }

  func currentPause() -> SyncPauseReason? { pause }

  func currentRetryAtMs() -> Int64 { retryAtMs }

  func isServerUnreachable() -> Bool { serverUnreachable }

  func resume() {
    pause = nil
    retryAtMs = 0
    serverUnreachable = false
    backoffMs = 0
    byteTarget = MAX_SYNC_BATCH_BYTES
    pullLimit = MAX_SYNC_BATCH_ROWS
  }

  func clearBackoff() {
    retryAtMs = 0
    serverUnreachable = false
    backoffMs = 0
  }

  func runOnce() async -> SyncPass {
    let env = environment()
    let tiers = SyncPolicy.uploadTiers(env)
    let pendingRows: Int
    do {
      pendingRows = try await source.pendingCount(tiers: tiers)
    } catch {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    let decision = SyncPolicy.decide(
      SyncState(
        nowMs: clock(),
        pendingRows: pendingRows,
        ridingSamples: env.ridingSamples,
        online: env.online,
        credentialReady: env.credentialReady,
        onlineBlocked: env.onlineBlocked,
        syncEnabled: env.syncEnabled,
        pause: pause,
        retryAtMs: retryAtMs
      )
    )
    switch decision {
    case .paused(let reason): return .paused(reason)
    case .wait(let atMs): return .waiting(atMs: atMs)
    case .sendNow: return await send(tiers: tiers)
    }
  }

  func pull(tier: SyncTier) async -> SyncPass {
    let generation = source.generation()
    let binding: SyncBinding
    let afterSeq: Int64
    do {
      guard let bound = try await source.binding() else { return .idle }
      binding = bound
      afterSeq = try await source.pullCursor(tier: tier)
    } catch {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    let fenceTicket = source.fenceTicket()
    totals.requests += 1
    let response = await transport.pull(
      tier: tier,
      afterSeq: afterSeq,
      limit: pullLimit,
      replicaId: binding.replicaId.isEmpty ? nil : binding.replicaId
    )
    if source.generation() != generation { return .idle }
    guard case .accepted(let body) = response else {
      if case .transient = response {
        pullLimit = max(pullLimit / 2, Self.minPullLimit)
      }
      return await fail(response, detailPrefix: "pull:")
    }

    guard let page = SyncPullPage.parse(body) else { return await pauseWith(.protocol, detail: "pull:invalidPage") }
    if page.tier != tier || page.nextSeq < afterSeq || (page.hasMore && page.nextSeq == afterSeq) {
      return await pauseWith(.protocol, detail: "pull:cursorMismatch")
    }
    let result: SyncPullResult
    do {
      result = try await source.applyPull(page, fenceTicket: fenceTicket, binding: binding)
    } catch {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    if !result.applied { return .idle }
    totals.downloadedRows += result.appliedRows
    backoffMs = 0
    retryAtMs = 0
    serverUnreachable = false
    pullLimit = MAX_SYNC_BATCH_ROWS
    return .pulled(result, hasMore: page.hasMore)
  }

  private func send(tiers: Set<SyncTier>) async -> SyncPass {
    let generation = source.generation()
    let replicaId: String?
    let snapshot: SyncPendingSnapshot
    do {
      let bindingReplicaId = try await source.binding()?.replicaId
      replicaId = bindingReplicaId?.isEmpty == false ? bindingReplicaId : nil
      snapshot = try await source.pending(rowCap: MAX_SYNC_BATCH_ROWS, tiers: tiers)
    } catch let error as SyncProtocolException {
      return await pauseWith(.protocol, detail: "\(error.table.wire).\(error.field)")
    } catch {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }

    switch SyncBatchBuilder.build(pending: snapshot.tables, rowCap: MAX_SYNC_BATCH_ROWS, byteCap: byteTarget) {
    case .empty:
      if !snapshot.skippedAdvances.isEmpty {
        do {
          _ = try await source.commit(
            fenceTicket: snapshot.fenceTicket,
            tiers: snapshot.tiers,
            push: SyncPushCommit(advances: snapshot.skippedAdvances)
          )
        } catch {
          backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
          return backOff(backoffMs)
        }
      }
      return .idle
    case .rowTooLarge(let table, let cursor, _):
      return await pauseWith(.rowTooLarge, detail: "\(table.wire)@\(cursor)")
    case .ready(let body, let counts, let advances, let rowCount, _, let chunks):
      return await deliver(
        body: body,
        counts: counts,
        advances: advances,
        rowCount: rowCount,
        chunks: chunks,
        generation: generation,
        snapshot: snapshot,
        replicaId: replicaId
      )
    }
  }

  private func deliver(
    body: String,
    counts: [SyncTable: Int],
    advances: [SyncTable: Int64],
    rowCount: Int,
    chunks: [SyncUploadedChunk],
    generation: Int64,
    snapshot: SyncPendingSnapshot,
    replicaId: String?
  ) async -> SyncPass {
    totals.requests += 1
    let response = await transport.send(body, replicaId: replicaId)
    if source.generation() != generation { return .idle }

    switch response {
    case .accepted(let responseBody):
      return await accept(
        counts: counts,
        advances: advances,
        rowCount: rowCount,
        chunks: chunks,
        body: responseBody,
        snapshot: snapshot
      )
    case .tooLarge:
      return await shrink(counts: counts, advances: advances, rowCount: rowCount)
    case .transient:
      byteTarget = max(byteTarget / 2, Self.minByteTarget)
      return await fail(response, detailPrefix: "")
    case .invalid(400, _) where !chunks.isEmpty:
      return await rejectedWithBase(response, fenceTicket: snapshot.fenceTicket, replicaId: replicaId)
    default:
      return await fail(response, detailPrefix: "")
    }
  }

  private func rejectedWithBase(_ response: SyncResponse, fenceTicket: Int64, replicaId: String?) async -> SyncPass {
    let generation = source.generation()
    do {
      let afterSeq = try await source.pullCursor(tier: .core)
      totals.requests += 1
      let probe = await transport.pull(tier: .core, afterSeq: afterSeq, limit: Self.minPullLimit, replicaId: replicaId)
      if source.generation() != generation { return .idle }
      switch probe {
      case .unauthorized, .rateLimited, .transient:
        return await fail(probe, detailPrefix: "pull:")
      case .invalid, .tooLarge:
        return await fail(response, detailPrefix: "")
      case .accepted(let body):
        guard let page = SyncPullPage.parse(body), !page.chunkBase else { return await fail(response, detailPrefix: "") }
        return try await source.markChunkBaseUnsupported(fenceTicket: fenceTicket) ? .retry : .idle
      }
      // intentional-suppression: DB failure backs off instead of aborting the drain loop
    } catch {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
  }

  private func fail(_ response: SyncResponse, detailPrefix: String) async -> SyncPass {
    switch response {
    case .unauthorized(let finalAfterDeletion):
      pause = .authentication
      if !finalAfterDeletion {
        await source.recordPermanentFailure(reason: .authentication, detail: "\(detailPrefix)401")
      }
      return .paused(.authentication)
    case .invalid(let status, let error):
      return await pauseWith(.protocol, detail: "\(detailPrefix)\(status):\(error)")
    case .rateLimited(let retryAfterMs):
      return backOff(max(retryAfterMs, 0), serverFailed: true)
    case .transient:
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs, serverFailed: true)
    case .tooLarge:
      return await pauseWith(.protocol, detail: "\(detailPrefix)413")
    case .accepted:
      return await pauseWith(.protocol, detail: "\(detailPrefix)unexpectedAccepted")
    }
  }

  private func accept(
    counts: [SyncTable: Int],
    advances: [SyncTable: Int64],
    rowCount: Int,
    chunks: [SyncUploadedChunk],
    body: String,
    snapshot: SyncPendingSnapshot
  ) async -> SyncPass {
    guard let reply = SyncAccepted.parse(body),
          SyncAccepted.matches(sent: counts, accepted: reply.accepted),
          reply.chunkConflicts.isSubset(of: chunks.map(\.key))
    else {
      return await pauseWith(.protocol, detail: "acceptedMismatch")
    }
    var mergedAdvances = snapshot.skippedAdvances
    for (table, cursor) in advances {
      mergedAdvances[table] = max(mergedAdvances[table] ?? 0, cursor)
    }
    let committed: Bool
    do {
      committed = try await source.commit(
        fenceTicket: snapshot.fenceTicket,
        tiers: snapshot.tiers,
        push: SyncPushCommit(
          advances: mergedAdvances,
          syncedChunks: chunks.filter { !reply.chunkConflicts.contains($0.key) },
          chunkBase: reply.chunkBase
        )
      )
    } catch {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    if !committed { return .idle }
    totals.uploadedRows += rowCount - (counts[.diagnosticEvents] ?? 0)

    backoffMs = 0
    retryAtMs = 0
    serverUnreachable = false
    byteTarget = MAX_SYNC_BATCH_BYTES
    // intentional-suppression: post-commit pending count check is advisory and next loop pass recounts
    let remaining = (try? await source.pendingCount(tiers: snapshot.tiers)) ?? 0
    return .sent(rowCount: rowCount, morePending: remaining > 0, conflicted: !reply.chunkConflicts.isEmpty)
  }

  private func shrink(
    counts: [SyncTable: Int],
    advances: [SyncTable: Int64],
    rowCount: Int
  ) async -> SyncPass {
    let table = counts.keys.sorted { $0.rawValue < $1.rawValue }.first ?? .appSettings
    let cursor = advances[table] ?? 0
    let detail = "\(table.wire)@\(cursor)"
    if rowCount <= 1 || byteTarget <= Self.minByteTarget {
      return await pauseWith(.rowTooLarge, detail: detail)
    }
    byteTarget = max(byteTarget / 2, Self.minByteTarget)
    return .retry
  }

  private func backOff(_ delayMs: Int64, serverFailed: Bool = false) -> SyncPass {
    serverUnreachable = serverFailed
    if serverFailed { totals.failedRequests += 1 }
    retryAtMs = clock() + delayMs
    return .waiting(atMs: retryAtMs)
  }

  private func pauseWith(_ reason: SyncPauseReason, detail: String) async -> SyncPass {
    pause = reason
    await source.recordPermanentFailure(reason: reason, detail: detail)
    return .paused(reason)
  }
}
