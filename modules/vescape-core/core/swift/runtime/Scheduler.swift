import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/Scheduler.kt `Cancellable`
public protocol Cancellable {
  func cancel()
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/Scheduler.kt `Scheduler`
public protocol Scheduler: AnyObject {
  @discardableResult
  func post(_ block: @escaping () -> Void) -> Cancellable

  @discardableResult
  func postDelayed(_ delayMs: Int64, _ block: @escaping () -> Void) -> Cancellable
}

private final class DispatchCancellation: Cancellable {
  private let workItem: DispatchWorkItem

  init(_ workItem: DispatchWorkItem) {
    self.workItem = workItem
  }

  func cancel() {
    workItem.cancel()
  }
}

public final class DispatchQueueScheduler: Scheduler {
  private let queue: DispatchQueue

  public init(queue: DispatchQueue) {
    self.queue = queue
  }

  public func post(_ block: @escaping () -> Void) -> Cancellable {
    let work = DispatchWorkItem(block: block)
    queue.async(execute: work)
    return DispatchCancellation(work)
  }

  public func postDelayed(_ delayMs: Int64, _ block: @escaping () -> Void) -> Cancellable {
    let work = DispatchWorkItem(block: block)
    queue.asyncAfter(deadline: .now() + Double(delayMs) / 1000.0, execute: work)
    return DispatchCancellation(work)
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/runtime/HandlerScheduler.kt `HandlerScheduler`
public final class MainQueueScheduler: Scheduler {
  public init() {}

  private let scheduler = DispatchQueueScheduler(queue: .main)

  public func post(_ block: @escaping () -> Void) -> Cancellable {
    scheduler.post(block)
  }

  public func postDelayed(_ delayMs: Int64, _ block: @escaping () -> Void) -> Cancellable {
    scheduler.postDelayed(delayMs, block)
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/TestScheduler.kt `TestScheduler`
public final class TestScheduler: Scheduler {
  public init() {}

  private final class Task: Cancellable {
    let dueAt: Int64
    let sequence: Int64
    let block: () -> Void
    private(set) var isCancelled = false

    init(dueAt: Int64, sequence: Int64, block: @escaping () -> Void) {
      self.dueAt = dueAt
      self.sequence = sequence
      self.block = block
    }

    func cancel() {
      isCancelled = true
    }
  }

  private var tasks: [Task] = []
  private var sequence: Int64 = 0

  public private(set) var currentTimeMs: Int64 = 0
  public var pendingCount: Int { tasks.count { !$0.isCancelled } }

  public func post(_ block: @escaping () -> Void) -> Cancellable {
    postDelayed(0, block)
  }

  public func postDelayed(_ delayMs: Int64, _ block: @escaping () -> Void) -> Cancellable {
    let task = Task(dueAt: currentTimeMs + delayMs, sequence: sequence, block: block)
    sequence += 1
    tasks.append(task)
    return task
  }

  public func advance(_ ms: Int64) {
    run(until: currentTimeMs + ms)
  }

  public func runPending() {
    while let next = nextTask() {
      run(until: next.dueAt)
    }
  }

  private func run(until target: Int64) {
    while let next = nextTask(dueBy: target) {
      tasks.removeAll { $0 === next }
      currentTimeMs = next.dueAt
      next.block()
    }
    currentTimeMs = target
  }

  private func nextTask(dueBy target: Int64? = nil) -> Task? {
    tasks.removeAll { $0.isCancelled }
    return tasks
      .filter { target == nil || $0.dueAt <= target! }
      .min {
        if $0.dueAt == $1.dueAt { return $0.sequence < $1.sequence }
        return $0.dueAt < $1.dueAt
      }
  }
}

extension Scheduler {
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/runtime/SessionGuardedScheduler.kt `postDelayedForSession`
  @discardableResult
  public func postDelayedForSession(
    _ session: BoardSession,
    delayMs: Int64,
    isCurrent: @escaping (BoardSession) -> Bool,
    _ block: @escaping (BoardSession) -> Void
  ) -> Cancellable {
    postDelayed(delayMs) { [weak session] in
      guard let session, session.isActive, isCurrent(session) else { return }
      block(session)
    }
  }
}
