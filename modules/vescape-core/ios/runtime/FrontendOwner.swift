import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/runtime/FrontendOwner.kt
final class FrontendOwner: @unchecked Sendable {
  static let shared = FrontendOwner()

  private let lock = NSLock()
  private var frontends: [(id: ObjectIdentifier, attach: () -> Void)] = []

  func attach(_ frontend: AnyObject, _ attach: @escaping () -> Void) {
    lock.withLock {
      let id = ObjectIdentifier(frontend)
      frontends.removeAll { $0.id == id }
      frontends.append((id, attach))
      attach()
    }
  }

  func release(_ frontend: AnyObject, detach: () -> Void) {
    lock.withLock {
      let id = ObjectIdentifier(frontend)
      let wasCurrent = frontends.last?.id == id
      frontends.removeAll { $0.id == id }
      guard wasCurrent else { return }
      detach()
      frontends.last?.attach()
    }
  }
}
