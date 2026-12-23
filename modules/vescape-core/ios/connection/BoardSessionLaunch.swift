import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionLaunch.kt
enum BoardSessionLaunch {
  private static let lock = NSLock()
  private static var debugRecordingEnabled = false

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionLaunch.kt `requestedDebugRecordingEnabled`
  static var requestedDebugRecordingEnabled: Bool {
    get { lock.withLock { debugRecordingEnabled } }
    set { lock.withLock { debugRecordingEnabled = newValue } }
  }

  static func connectConfig(
    boardId: String, appData: AppDataRepository = .shared
  ) -> Result<BoardConnectConfig, BoardConnectError> {
    BoardConnectConfig.resolve(
      boardId: boardId,
      appData: appData,
      recordingEnabled: requestedDebugRecordingEnabled
    ).map(Result.success) ?? .failure(.noLink(boardId: boardId))
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardSessionLaunch.kt `connectSavedBoardLink`
  static func connectSavedBoardLink(
    boardId: String?,
    appData: AppDataRepository = .shared,
    coordinator: BoardSessionController = .shared
  ) {
    guard let boardId else { return }
    onMain {
      guard PendingLinkConnect.consume(boardId: boardId) else { return }
      coordinator.connects.start(BoardStartRequest(
        origin: .linkFinished,
        boardId: boardId,
        load: { $0(connectConfig(boardId: boardId, appData: appData)) },
        onError: { _, message in
          SessionEventRouter.shared.dispatch("onError", ["message": message])
        }
      ))
    }
  }
}
