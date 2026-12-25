import VescapeCore
@testable import VescapeNative

extension BoardSessionController {
  func connect(
    config: BoardConnectConfig,
    onSuccess: @escaping () -> Void = {},
    onError: @escaping (String, String) -> Void = { _, _ in }
  ) {
    connects.start(BoardStartRequest(
      origin: .rider,
      boardId: config.appBoardId,
      load: { $0(.success(config)) },
      onRejected: onError,
      onSuccess: onSuccess,
      onError: onError
    ))
  }
}
