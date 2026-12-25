import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchHolds.kt `WATCH_HOLD_TTL_MS`
public let WATCH_HOLD_TTL_MS: Int64 = 90_000

private let retiredSessionLimit = 16

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchHolds.kt `WatchHold`
public struct WatchHold: Equatable, Sendable {
  public let sourceId: String
  public let status: WatchSessionStatus
  public let receivedAtMs: Int64

  public init(sourceId: String, status: WatchSessionStatus, receivedAtMs: Int64) {
    self.sourceId = sourceId
    self.status = status
    self.receivedAtMs = receivedAtMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchHolds.kt `WatchHolds`
@MainActor
public final class WatchHolds {
  private let scheduler: Scheduler
  private let nowMs: () -> Int64
  private let onChanged: (_ boardId: String) -> Void
  private var bySource: [String: WatchHold] = [:]
  private var retired: [String] = []
  private var timer: Cancellable?

  public init(scheduler: Scheduler, nowMs: @escaping () -> Int64, onChanged: @escaping (_ boardId: String) -> Void) {
    self.scheduler = scheduler
    self.nowMs = nowMs
    self.onChanged = onChanged
  }

  public var current: [WatchHold] {
    bySource.values.filter { !isExpired($0) }.sorted { $0.receivedAtMs < $1.receivedAtMs }
  }

  public func holdOf(_ boardId: String) -> WatchHold? { current.last { $0.status.boardId == boardId } }

  @discardableResult
  public func received(_ sourceId: String, _ status: WatchSessionStatus) -> Bool {
    if status.state == .ended {
      retire(sourceId, sessionId: status.sessionId)
      return true
    }
    guard !retired.contains(status.sessionId) else { return false }
    let previous = bySource[sourceId]
    if let previous, previous.status.sessionId == status.sessionId {
      guard status.updatedAtMs > previous.status.updatedAtMs else { return false }
    } else if let previous {
      remember(previous.status.sessionId)
    }
    bySource[sourceId] = WatchHold(sourceId: sourceId, status: status, receivedAtMs: nowMs())
    var boardIds = [status.boardId]
    if let previous, previous.status.boardId != status.boardId { boardIds.insert(previous.status.boardId, at: 0) }
    changed(boardIds)
    return true
  }

  public func replayed(_ sourceId: String, _ status: WatchSessionStatus) -> Bool {
    guard status.state == .ended else {
      return !retired.contains(status.sessionId)
        && !current.contains { $0.sourceId == sourceId && $0.status.sessionId == status.sessionId }
    }
    retire(sourceId, sessionId: status.sessionId)
    return false
  }

  public func restore(_ holds: [WatchHold]) {
    let restored = holds.filter { $0.receivedAtMs <= nowMs() && !isExpired($0) && bySource[$0.sourceId] == nil }
    for hold in restored { bySource[hold.sourceId] = hold }
    changed(unique(restored))
  }

  public func retire(_ sourceId: String, sessionId: String) {
    remember(sessionId)
    guard let held = bySource[sourceId], held.status.sessionId == sessionId else { return }
    bySource[sourceId] = nil
    changed([held.status.boardId])
  }

  public func release(_ boardId: String) -> [WatchHold] {
    let released = current.filter { $0.status.boardId == boardId }
    for hold in released { bySource[hold.sourceId] = nil }
    if !released.isEmpty { changed([boardId]) }
    return released
  }

  public func refresh() {
    let expired = bySource.values.filter(isExpired)
    for hold in expired { bySource[hold.sourceId] = nil }
    changed(unique(expired))
  }

  private func changed(_ boardIds: [String]) {
    timer?.cancel()
    timer = bySource.values.map { $0.receivedAtMs + WATCH_HOLD_TTL_MS }.min().map { expiresAtMs in
      scheduler.postDelayed(max(expiresAtMs - nowMs(), 0)) { [weak self] in self?.refresh() }
    }
    boardIds.forEach(onChanged)
  }

  private func unique(_ holds: [WatchHold]) -> [String] { Set(holds.map(\.status.boardId)).sorted() }

  private func isExpired(_ hold: WatchHold) -> Bool { nowMs() - hold.receivedAtMs >= WATCH_HOLD_TTL_MS }

  private func remember(_ sessionId: String) {
    guard !retired.contains(sessionId) else { return }
    retired.append(sessionId)
    if retired.count > retiredSessionLimit { retired.removeFirst() }
  }
}
