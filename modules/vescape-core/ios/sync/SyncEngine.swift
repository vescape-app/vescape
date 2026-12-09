import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncEnvironment`
struct SyncEnvironment: Equatable, Sendable {
  let ridingSamples: Bool
  let online: Bool
  let wifiOnly: Bool
  let onWifi: Bool
  let credentialReady: Bool
  let onlineBlocked: Bool
  let choicePrompted: Bool
  let accountId: String?
  let serverBaseUrl: String?

  init(
    ridingSamples: Bool,
    online: Bool,
    wifiOnly: Bool,
    onWifi: Bool,
    credentialReady: Bool,
    onlineBlocked: Bool,
    choicePrompted: Bool = true,
    accountId: String? = nil,
    serverBaseUrl: String? = nil
  ) {
    self.ridingSamples = ridingSamples
    self.online = online
    self.wifiOnly = wifiOnly
    self.onWifi = onWifi
    self.credentialReady = credentialReady
    self.onlineBlocked = onlineBlocked
    self.choicePrompted = choicePrompted
    self.accountId = accountId
    self.serverBaseUrl = serverBaseUrl
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncPendingSnapshot`
struct SyncPendingSnapshot {
  let fenceTicket: Int64
  let tables: [SyncPendingTable]
  let skippedAdvances: [SyncTable: Int64]

  init(
    fenceTicket: Int64,
    tables: [SyncPendingTable],
    skippedAdvances: [SyncTable: Int64] = [:]
  ) {
    self.fenceTicket = fenceTicket
    self.tables = tables
    self.skippedAdvances = skippedAdvances
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncSource`
protocol SyncSource: AnyObject {
  func generation() -> Int64
  func pendingCount() async throws -> Int
  func pending(rowCap: Int) async throws -> SyncPendingSnapshot
  func commit(fenceTicket: Int64, advances: [SyncTable: Int64]) async throws -> Bool
  func recordPermanentFailure(reason: SyncPauseReason, detail: String) async
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncTransport`
protocol SyncTransport: Sendable {
  func send(_ body: String) async -> SyncResponse
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncPass`
enum SyncPass: Equatable {
  case idle
  case retry
  case sent(rowCount: Int, morePending: Bool)
  case waiting(atMs: Int64)
  case paused(SyncPauseReason)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncEngine.kt `SyncEngine`
final class SyncEngine {
  private static let minByteTarget = 16 * 1024

  private let source: SyncSource
  private let transport: SyncTransport
  private let environment: () -> SyncEnvironment
  private let clock: () -> Int64

  private var pause: SyncPauseReason?
  private var retryAtMs: Int64 = 0
  private var backoffMs: Int64 = 0
  private var byteTarget: Int = MAX_SYNC_BATCH_BYTES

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

  func currentPause() -> SyncPauseReason? { pause }

  func currentRetryAtMs() -> Int64 { retryAtMs }

  func resume() {
    pause = nil
    retryAtMs = 0
    backoffMs = 0
    byteTarget = MAX_SYNC_BATCH_BYTES
  }

  func clearBackoff() {
    retryAtMs = 0
    backoffMs = 0
  }

  func runOnce() async -> SyncPass {
    let env = environment()
    let pendingRows: Int
    do {
      pendingRows = try await source.pendingCount()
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
        wifiOnly: env.wifiOnly,
        onWifi: env.onWifi,
        credentialReady: env.credentialReady,
        onlineBlocked: env.onlineBlocked,
        pause: pause,
        retryAtMs: retryAtMs,
        choicePrompted: env.choicePrompted
      )
    )
    switch decision {
    case .paused(let reason): return .paused(reason)
    case .wait(let atMs): return .waiting(atMs: atMs)
    case .sendNow: return await send()
    }
  }

  private func send() async -> SyncPass {
    let generation = source.generation()
    let snapshot: SyncPendingSnapshot
    do {
      snapshot = try await source.pending(rowCap: MAX_SYNC_BATCH_ROWS)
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
          _ = try await source.commit(fenceTicket: snapshot.fenceTicket, advances: snapshot.skippedAdvances)
        } catch {
          backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
          return backOff(backoffMs)
        }
      }
      return .idle
    case .rowTooLarge(let table, let cursor, _):
      return await pauseWith(.rowTooLarge, detail: "\(table.wire)@\(cursor)")
    case .ready(let body, let counts, let advances, let rowCount, _):
      return await deliver(
        body: body,
        counts: counts,
        advances: advances,
        skippedAdvances: snapshot.skippedAdvances,
        rowCount: rowCount,
        generation: generation,
        fenceTicket: snapshot.fenceTicket
      )
    }
  }

  private func deliver(
    body: String,
    counts: [SyncTable: Int],
    advances: [SyncTable: Int64],
    skippedAdvances: [SyncTable: Int64],
    rowCount: Int,
    generation: Int64,
    fenceTicket: Int64
  ) async -> SyncPass {
    let response = await transport.send(body)
    if source.generation() != generation { return .idle }

    switch response {
    case .accepted(let responseBody):
      return await accept(
        counts: counts,
        advances: advances,
        skippedAdvances: skippedAdvances,
        rowCount: rowCount,
        body: responseBody,
        fenceTicket: fenceTicket
      )
    case .unauthorized(let finalAfterDeletion):
      pause = .authentication
      if !finalAfterDeletion {
        await source.recordPermanentFailure(reason: .authentication, detail: "401")
      }
      return .paused(.authentication)
    case .invalid(let status, let error):
      return await pauseWith(.protocol, detail: "\(status):\(error)")
    case .tooLarge:
      return await shrink(counts: counts, advances: advances, rowCount: rowCount)
    case .rateLimited(let retryAfterMs):
      return backOff(max(retryAfterMs, 0))
    case .transient:
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
  }

  private func accept(
    counts: [SyncTable: Int],
    advances: [SyncTable: Int64],
    skippedAdvances: [SyncTable: Int64],
    rowCount: Int,
    body: String,
    fenceTicket: Int64
  ) async -> SyncPass {
    guard let accepted = SyncAccepted.parse(body),
          SyncAccepted.matches(sent: counts, accepted: accepted)
    else {
      return await pauseWith(.protocol, detail: "acceptedMismatch")
    }
    var mergedAdvances = skippedAdvances
    for (table, cursor) in advances {
      mergedAdvances[table] = max(mergedAdvances[table] ?? 0, cursor)
    }
    let committed: Bool
    do {
      committed = try await source.commit(fenceTicket: fenceTicket, advances: mergedAdvances)
    } catch {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    if !committed { return .idle }

    backoffMs = 0
    retryAtMs = 0
    byteTarget = MAX_SYNC_BATCH_BYTES
    // intentional-suppression: post-commit pending count check is advisory and next loop pass recounts
    let remaining = (try? await source.pendingCount()) ?? 0
    return .sent(rowCount: rowCount, morePending: remaining > 0)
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

  private func backOff(_ delayMs: Int64) -> SyncPass {
    retryAtMs = clock() + delayMs
    return .waiting(atMs: retryAtMs)
  }

  private func pauseWith(_ reason: SyncPauseReason, detail: String) async -> SyncPass {
    pause = reason
    await source.recordPermanentFailure(reason: reason, detail: detail)
    return .paused(reason)
  }
}
