import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultOccurrenceTracker.kt
/// @platform-diff Swift catches and forwards store write errors through `onWriteError`, while
/// Kotlin lets them propagate to the host coroutine launcher.
public final class VescFaultOccurrenceTracker {
  public static let observationWriteIntervalMs: Int64 = 1_000

  private let store: VescFaultStoring
  private let now: () -> Int64
  private let newId: () -> String
  private let onReadError: ((String, Error) -> Void)?
  private let onWriteError: ((String, Error) -> Void)?
  private let lock = NSLock()
  private var active: [String: VescFaultOccurrence] = [:]
  private var hydrated = Set<String>()

  public var onChange: ((String, [VescFaultOccurrence]) -> Void)?

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultOccurrenceTracker.kt `onOccurrenceOpened`
  public var onOccurrenceOpened: ((VescFaultOccurrence) -> Void)?

  public var collectionEnabled = true

  public init(
    store: VescFaultStoring,
    now: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
    newId: @escaping () -> String = { UUID().uuidString },
    onReadError: ((String, Error) -> Void)? = nil,
    onWriteError: ((String, Error) -> Void)? = nil
  ) {
    self.store = store
    self.now = now
    self.newId = newId
    self.onReadError = onReadError
    self.onWriteError = onWriteError
  }

  public func onActiveFault(boardId: String, code: Int) {
    guard collectionEnabled else { return }
    guard hydrate(boardId) else { return }
    let timestamp = now()
    lock.lock()
    let current = active[boardId]
    lock.unlock()

    if let current, current.code == code {
      guard timestamp - current.lastObservedAtMs >= Self.observationWriteIntervalMs else { return }
      var updated = current
      updated.lastObservedAtMs = timestamp
      do { guard try store.upsert(updated) else { return } }
      catch { onWriteError?("vesc_fault_observation", error); return }
      cache(updated)
      return
    }

    if var current {
      current.clearedAtMs = timestamp
      current.lastObservedAtMs = timestamp
      do { guard try store.upsert(current) else { return } }
      catch { onWriteError?("vesc_fault_close_for_code_change", error); return }
    }

    let opened = VescFaultOccurrence(
      id: newId(),
      boardId: boardId,
      code: code,
      occurredAtMs: timestamp,
      lastObservedAtMs: timestamp,
      clearedAtMs: nil,
      dismissed: false
    )
    do { guard try store.upsert(opened) else { return } }
    catch { onWriteError?("vesc_fault_open", error); return }
    cache(opened)
    onOccurrenceOpened?(opened)
    do { try emit(boardId) }
    catch { onReadError?("vesc_fault_reload_after_open", error) }
  }

  public func onFaultCleared(boardId: String) {
    guard collectionEnabled else { return }
    guard hydrate(boardId) else { return }
    lock.lock()
    let existing = active[boardId]
    lock.unlock()
    guard var current = existing else { return }
    let timestamp = now()
    current.clearedAtMs = timestamp
    current.lastObservedAtMs = max(current.lastObservedAtMs, timestamp)
    do { guard try store.upsert(current) else { return } }
    catch { onWriteError?("vesc_fault_clear", error); return }
    lock.lock()
    active.removeValue(forKey: boardId)
    lock.unlock()
    do { try emit(boardId) }
    catch { onReadError?("vesc_fault_reload_after_clear", error) }
  }

  public func setDismissed(id: String, dismissed: Bool) throws {
    guard try store.setDismissed(id, dismissed) else { return }
    lock.lock()
    for (boardId, occurrence) in active where occurrence.id == id {
      active[boardId]?.dismissed = dismissed
    }
    lock.unlock()
    do {
      guard let boardId = try store.getAll().first(where: { $0.id == id })?.boardId else { return }
      try emit(boardId)
    } catch {
      onReadError?("vesc_fault_reload_after_dismiss", error)
    }
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultOccurrenceTracker.kt `refresh`
  public func refresh(boardId: String) {
    lock.lock()
    active.removeValue(forKey: boardId)
    hydrated.remove(boardId)
    lock.unlock()
    do { try emit(boardId) }
    catch { onReadError?("vesc_fault_reload_after_refresh", error) }
  }

  private func cache(_ occurrence: VescFaultOccurrence) {
    lock.lock()
    defer { lock.unlock() }
    if hydrated.contains(occurrence.boardId) { active[occurrence.boardId] = occurrence }
  }

  public func allFaults() throws -> [VescFaultOccurrence] { try store.getAll() }

  public func emitSnapshot() {
    let faults: [VescFaultOccurrence]
    do { faults = try store.getAll() }
    catch { onReadError?("vesc_fault_snapshot", error); return }
    for (boardId, faults) in Dictionary(grouping: faults, by: { $0.boardId }) {
      onChange?(boardId, faults)
    }
  }

  private func hydrate(_ boardId: String) -> Bool {
    lock.lock()
    let alreadyHydrated = hydrated.contains(boardId)
    lock.unlock()
    guard !alreadyHydrated else { return true }

    let open: VescFaultOccurrence?
    do {
      open = try store.openLive(boardId)
    } catch {
      onReadError?("vesc_fault_open_read", error)
      return false
    }

    lock.lock()
    hydrated.insert(boardId)
    if let open, active[boardId] == nil { active[boardId] = open }
    lock.unlock()
    return true
  }

  private func emit(_ boardId: String) throws {
    onChange?(boardId, try store.getForBoard(boardId))
  }
}
