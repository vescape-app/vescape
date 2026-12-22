import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionLaunch.kt
enum BoardSessionLaunch {
  private static let lock = NSLock()
  private static var debugRecordingEnabled = false

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionLaunch.kt `requestedDebugRecordingEnabled`
  static var requestedDebugRecordingEnabled: Bool {
    get { lock.withLock { debugRecordingEnabled } }
    set { lock.withLock { debugRecordingEnabled = newValue } }
  }

  static func connectConfig(boardId: String, appData: AppDataRepository = .shared) -> BoardConnectConfig? {
    BoardConnectConfig.resolve(
      boardId: boardId,
      appData: appData,
      recordingEnabled: requestedDebugRecordingEnabled
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionLaunch.kt `connectSavedBoardLink`
  static func connectSavedBoardLink(
    boardId: String?,
    appData: AppDataRepository = .shared,
    coordinator: BoardSessionController = .shared
  ) {
    guard Thread.isMainThread else {
      DispatchQueue.main.async {
        connectSavedBoardLink(boardId: boardId, appData: appData, coordinator: coordinator)
      }
      return
    }
    guard let boardId, PendingLinkConnect.consume(boardId: boardId), !BoardProbeAutoStartGate.active else { return }
    ManualBoardStop.clearAutoStartSuppression()
    guard let config = connectConfig(boardId: boardId, appData: appData) else { return }
    onMain {
      coordinator.connect(
        config: config,
        onSuccess: {},
        onError: { _, message in
          SessionEventRouter.shared.dispatch("onError", ["message": message])
        }
      )
    }
  }
}
