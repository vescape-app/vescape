import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/runtime/SessionEventRouter.kt `FrontendVisibility`
final class FrontendVisibility: @unchecked Sendable {
  static let shared = FrontendVisibility()

  private let lock = NSLock()
  private var active = true
  private var nextId: UInt64 = 0
  private var foregroundListeners: [UInt64: () -> Void] = [:]

  var isActive: Bool {
    lock.withLock { active }
  }

  func setActive(_ active: Bool) {
    let listeners: [() -> Void] = lock.withLock {
      self.active = active
      return active ? Array(foregroundListeners.values) : []
    }
    for listener in listeners {
      listener()
    }
  }

  func addForegroundListener(_ listener: @escaping () -> Void) -> () -> Void {
    let id: UInt64 = lock.withLock {
      nextId &+= 1
      let assigned = nextId
      foregroundListeners[assigned] = listener
      return assigned
    }
    return { [weak self] in
      self?.lock.withLock {
        _ = self?.foregroundListeners.removeValue(forKey: id)
      }
    }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/runtime/SessionEventRouter.kt `SessionEventRouter`
final class SessionEventRouter: @unchecked Sendable {
  static let shared = SessionEventRouter()

  private struct Entry {
    let id: ObjectIdentifier
    let events: Set<String>
    let handler: (String, [String: Any?]) -> Void
  }

  private let lock = NSLock()
  private var stacks: [String: [Entry]] = [:]
  private var routes: [String: (String, [String: Any?]) -> Void] = [:]

  func register(
    key: String,
    owner: AnyObject,
    events: Set<String>,
    handler: @escaping (String, [String: Any?]) -> Void
  ) {
    lock.withLock {
      let id = ObjectIdentifier(owner)
      var stack = stacks[key] ?? []
      stack.removeAll { $0.id == id }
      stack.append(Entry(id: id, events: events, handler: handler))
      stacks[key] = stack
      rebuildRoutesLocked()
    }
  }

  func unregister(key: String, owner: AnyObject) {
    lock.withLock {
      let id = ObjectIdentifier(owner)
      guard var stack = stacks[key] else { return }
      stack.removeAll { $0.id == id }
      if stack.isEmpty {
        stacks.removeValue(forKey: key)
      } else {
        stacks[key] = stack
      }
      rebuildRoutesLocked()
    }
  }

  func dispatch(_ name: String, _ body: [String: Any?]) {
    let handler = lock.withLock { routes[name] }
    handler?(name, body)
  }

  private func rebuildRoutesLocked() {
    var next: [String: (String, [String: Any?]) -> Void] = [:]
    for stack in stacks.values {
      guard let active = stack.last else { continue }
      for event in active.events {
        next[event] = active.handler
      }
    }
    routes = next
  }
}
