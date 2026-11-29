import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt `VirtualBoardSpec`
internal struct VirtualBoardSpec {
  let url: String
  let token: String
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/virtualboard/VirtualBoardLink.kt
internal protocol VirtualBoardLink: SessionTransport {
  func close()
}

/// @parity /modules/vescape-core/android/src/debug/java/expo/modules/vescapecore/virtualboard/VirtualBoards.kt
internal enum VirtualBoards {
  #if DEBUG
  static let available = true
  #else
  static let available = false
  #endif

  static func create(
    spec: VirtualBoardSpec,
    listener: VescGattListener,
    scheduler: Scheduler,
    onLocation: @escaping (ReplayLocation) -> Void
  ) -> VirtualBoardLink? {
    #if DEBUG
    return RemoteVirtualBoard(spec: spec, listener: listener, scheduler: scheduler, onLocation: onLocation)
    #else
    return nil
    #endif
  }
}
