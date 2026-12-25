import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardReach.kt `REACH_EXPIRY_MS`
public let REACH_EXPIRY_MS: Int64 = 30_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardReach.kt `SWITCH_CHOICE_MS`
public let SWITCH_CHOICE_MS: Int64 = 1_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardReach.kt `LinkedBoard`
public struct LinkedBoard: Equatable {
  public let boardId: String
  public let bleId: String
  public let announcesOnce: Bool

  public init(boardId: String, bleId: String, announcesOnce: Bool = false) {
    self.boardId = boardId
    self.bleId = bleId
    self.announcesOnce = announcesOnce
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardReach.kt `BoardsInReach`
/// @parity /modules/vescape-core/src/index.ts `BoardsInReach`
public struct BoardsInReach: Equatable {
  public let boardIds: [String]
  public let switchBoardId: String?

  public init(boardIds: [String] = [], switchBoardId: String? = nil) {
    self.boardIds = boardIds
    self.switchBoardId = switchBoardId
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardReach.kt `BoardReach`
@MainActor
public final class BoardReach {
  private struct Sighting {
    let firstSeenAtMs: Int64
    let expires: Bool
    var lastSeenAtMs: Int64
    var rssi: Int

    var expiresAtMs: Int64? { expires ? lastSeenAtMs + REACH_EXPIRY_MS : nil }
  }

  public private(set) var current = BoardsInReach()

  private let scheduler: Scheduler
  private let nowMs: () -> Int64
  private let onChanged: (BoardsInReach) -> Void
  private var boards: [LinkedBoard] = []
  private var selectedBoardId: String?
  private var sightings: [String: Sighting] = [:]
  private var timer: Cancellable?

  public init(
    scheduler: Scheduler, nowMs: @escaping () -> Int64, onChanged: @escaping (BoardsInReach) -> Void
  ) {
    self.scheduler = scheduler
    self.nowMs = nowMs
    self.onChanged = onChanged
  }

  public func setBoards(_ linked: [LinkedBoard], selectedBoardId: String?) {
    boards = linked
    self.selectedBoardId = selectedBoardId
    let keys = Set(linked.map { key($0.bleId) })
    sightings = sightings.filter { keys.contains($0.key) }
    refresh()
  }

  public func seen(_ bleId: String, rssi: Int) {
    let key = key(bleId)
    if sightings[key] != nil {
      sightings[key]?.lastSeenAtMs = nowMs()
      sightings[key]?.rssi = rssi
      return
    }
    guard let board = boards.first(where: { self.key($0.bleId) == key }) else { return }
    let now = nowMs()
    sightings[key] = Sighting(firstSeenAtMs: now, expires: !board.announcesOnce, lastSeenAtMs: now, rssi: rssi)
    refresh()
  }

  public func withdrawn(_ bleId: String) {
    if sightings.removeValue(forKey: key(bleId)) != nil { refresh() }
  }

  public func radioLost() {
    let kept = sightings.filter { !$0.value.expires }
    guard kept.count != sightings.count else { return }
    sightings = kept
    refresh()
  }

  private func refresh() {
    timer?.cancel()
    timer = nil
    let now = nowMs()
    sightings = sightings.filter { ($0.value.expiresAtMs ?? .max) > now }
    let inReach = boards.compactMap { board in sightings[key(board.bleId)].map { (id: board.boardId, sighting: $0) } }
    let others = inReach.contains { $0.id == selectedBoardId } ? [] : inReach
    let choiceAtMs = others.map { $0.sighting.firstSeenAtMs + SWITCH_CHOICE_MS }.min()
    var switchBoardId = current.switchBoardId.flatMap { id in others.first { $0.id == id }?.id }
    if switchBoardId == nil, let choiceAtMs, choiceAtMs <= now {
      switchBoardId = others.max { $0.sighting.rssi < $1.sighting.rssi }?.id
    }
    let nextAtMs = (sightings.values.map(\.expiresAtMs) + [switchBoardId == nil ? choiceAtMs : nil])
      .compactMap { $0 }.min()
    if let nextAtMs {
      timer = scheduler.postDelayed(nextAtMs - now) { [weak self] in self?.refresh() }
    }
    let next = BoardsInReach(boardIds: inReach.map(\.id), switchBoardId: switchBoardId)
    guard next != current else { return }
    current = next
    onChanged(next)
  }

  private func key(_ bleId: String) -> String { bleId.lowercased() }
}
