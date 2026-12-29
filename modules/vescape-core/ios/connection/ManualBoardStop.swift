import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/ManualDisconnectAutoStartGate.kt
enum ManualBoardStop {
  private static let suppressedBoardKey = "vesc_manual_disconnect_auto_start_board_id"

  static func suppressAutoStart(boardId: String, defaults: UserDefaults = .standard) {
    guard !boardId.isEmpty else { return }
    defaults.set(boardId, forKey: suppressedBoardKey)
  }

  static func isAutoStartSuppressed(boardId: String, defaults: UserDefaults = .standard) -> Bool {
    defaults.string(forKey: suppressedBoardKey) == boardId
  }

  static func clearAutoStartSuppression(defaults: UserDefaults = .standard) {
    defaults.removeObject(forKey: suppressedBoardKey)
  }
}
