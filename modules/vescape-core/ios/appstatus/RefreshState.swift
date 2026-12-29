import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/RefreshState.kt
final class RefreshState<Value> {
  private let lock = NSLock()
  private var value: Value
  private var refreshing = false
  private var listeners: [UUID: (Value) -> Void] = [:]

  init(_ value: Value) { self.value = value }

  var current: Value { lock.withLock { value } }

  func observe(_ listener: @escaping (Value) -> Void) -> () -> Void {
    let token = UUID()
    lock.withLock { listeners[token] = listener }
    return { [weak self] in
      guard let self else { return }
      self.lock.withLock { self.listeners[token] = nil }
    }
  }

  func begin() -> Bool {
    lock.withLock {
      guard !refreshing else { return false }
      refreshing = true
      return true
    }
  }

  func cancel() {
    lock.withLock { refreshing = false }
  }

  func commit(_ next: Value) -> [(Value) -> Void] {
    lock.withLock {
      value = next
      refreshing = false
      return Array(listeners.values)
    }
  }

  func publish(_ next: Value) {
    commit(next).forEach { $0(next) }
  }
}
