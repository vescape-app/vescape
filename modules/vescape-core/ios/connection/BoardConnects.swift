import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardConnects.kt `BoardStartRequest`
/// @platform-diff iOS has no foreground service to wait for, so a request is answered once by `onSuccess` or `onError`.
struct BoardStartRequest {
  typealias Loaded = @MainActor (Result<BoardConnectConfig, BoardConnectError>) -> Void

  let origin: BoardConnectOrigin
  let boardId: String?
  let load: @MainActor (_ done: @escaping Loaded) -> Void
  var onSuccess: () -> Void = {}
  var onError: (String, String) -> Void
  var config: BoardConnectConfig?

  init(
    origin: BoardConnectOrigin,
    boardId: String? = nil,
    load: @escaping @MainActor (_ done: @escaping Loaded) -> Void,
    onSuccess: @escaping () -> Void = {},
    onError: ((String, String) -> Void)? = nil
  ) {
    self.origin = origin
    self.boardId = boardId
    self.load = load
    self.onSuccess = onSuccess
    self.onError = onError ?? { code, message in
      NSLog("[VescConnect] %@ connect failed %@: %@", origin.rawValue, code, message)
    }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardConnects.kt
@MainActor
final class BoardConnects {
  private struct Restoration {
    let marker: SessionResumeMarker
    let done: BoardStartRequest.Loaded
    let expiry: Cancellable
    var peripheralIds: [String] = []
  }

  private static let restoreWindowMs: Int64 = 15_000

  private unowned let controller: BoardSessionController
  private let appData: AppDataRepository
  private let scheduler: Scheduler
  private lazy var arbiter = BoardConnectArbiter { [unowned self] in run($0) }
  private var requests: [Int64: BoardStartRequest] = [:]
  private var restoration: Restoration?
  private var boardSetupOpen = false
  private var watchedToken: Int64?
  private let presence: BoardPresenceScanner

  var state: BoardConnectState { arbiter.state }

  var isRestoring: Bool {
    guard case let .resolving(resolving) = state else { return false }
    return resolving.origin == .restore
  }

  init(
    controller: BoardSessionController,
    appData: AppDataRepository,
    scheduler: Scheduler,
    presence: BoardPresenceScanner
  ) {
    self.controller = controller
    self.appData = appData
    self.scheduler = scheduler
    self.presence = presence
    presence.onSeen = { [weak self] _ in self?.watchedBoardNearby() }
  }

  func start(_ request: BoardStartRequest) {
    let token = arbiter.nextToken()
    requests[token] = request
    dispatch(.start(
      token: token, origin: request.origin, boardId: request.boardId, facts: facts(request.origin, request.boardId)
    ))
  }

  func launch() {
    start(BoardStartRequest(origin: .launch, load: { [weak self] done in
      self?.scheduler.post { [weak self] in
        guard let self else { return }
        done(loadSelectedBoard())
      }
    }))
  }

  /// @platform-diff Only iOS restores a session after process death; Android's service keeps the process alive.
  func restore(_ marker: SessionResumeMarker) {
    start(BoardStartRequest(origin: .restore, boardId: marker.appBoardId, load: { [weak self] done in
      guard let self else { return }
      let expiry = scheduler.postDelayed(Self.restoreWindowMs) {
        done(.failure(BoardConnectError(code: "RESTORE_EXPIRED", message: "Board session was not restored in time")))
      }
      restoration = Restoration(marker: marker, done: done, expiry: expiry)
    }))
  }

  func restored(peripheralIds: [String]) {
    guard let marker = restoration?.marker, let done = restoration?.done else { return }
    restoration?.peripheralIds = peripheralIds
    done(resolve(boardId: marker.appBoardId))
  }

  func startLinkSession(
    config: BoardConnectConfig,
    onSuccess: @escaping () -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    let token = arbiter.nextToken()
    var request = BoardStartRequest(
      origin: .linkFinished, boardId: config.appBoardId, load: { _ in }, onSuccess: onSuccess, onError: onError
    )
    request.config = config
    requests[token] = request
    dispatch(.startLinkSession(token: token))
  }

  func stop(byRider: Bool) { dispatch(.stop(byRider: byRider)) }

  func linkingChanged(active: Bool) { dispatch(.linkingChanged(active: active)) }

  func boardSelected(_ boardId: String?) { dispatch(.boardSelected(boardId: boardId)) }

  func boardChanged(_ boardId: String, bleId: String?) {
    if case let .waiting(waiting) = state, waiting.boardId == boardId,
       requests[waiting.token]?.config?.bleId == bleId {
      return
    }
    dispatch(.boardChanged(boardId: boardId))
  }

  func disallow(_ origin: BoardConnectOrigin) { dispatch(.disallowed(origin: origin)) }

  func visibilityChanged() {
    if controller.appVisible { launch() } else { disallow(.launch) }
  }

  func appResumed() {
    presence.authorizationMayHaveChanged()
    if state == .idle { launch() }
  }

  func boardSetupChanged(open: Bool) {
    guard boardSetupOpen != open else { return }
    boardSetupOpen = open
    if open { disallow(.launch) } else { launch() }
  }

  func sessionConnected(token: Int64) { dispatch(.sessionConnected(token: token)) }

  func sessionEnded(token: Int64) { dispatch(.sessionEnded(token: token)) }

  private func dispatch(_ event: BoardConnectEvent) {
    arbiter.dispatch(event)
    syncPresence()
  }

  private func syncPresence() {
    var token: Int64?
    if case let .waiting(waiting) = state { token = waiting.token }
    guard token != watchedToken else { return }
    watchedToken = token
    guard let token, let bleId = requests[token]?.config?.bleId else { return presence.watch([]) }
    presence.watch([bleId])
  }

  private func watchedBoardNearby() {
    if let watchedToken { dispatch(.boardNearby(token: watchedToken)) }
  }

  private func run(_ effect: BoardConnectEffect) {
    switch effect {
    case let .load(token, _):
      requests[token]?.load { [weak self] in self?.loaded(token: token, $0) }
    case let .begin(token, _, _, _), let .beginLinkSession(token):
      begin(token: token)
    case .end, .endLinkSession:
      controller.endSession()
    case let .storeManualDisconnect(boardId):
      ManualBoardStop.suppressAutoStart(boardId: boardId)
    case .clearManualDisconnect:
      ManualBoardStop.clearAutoStartSuppression()
    case let .reject(token, error):
      reject(token: token, error)
    case .tryLaunch:
      launch()
    case .nothingToDo:
      controller.reapOrphanLiveActivities()
    }
  }

  private func loadSelectedBoard() -> Result<BoardConnectConfig, BoardConnectError> {
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "auto_connect_settings_read", error: error)
      return .failure(BoardConnectError(code: "APP_STORAGE_READ_FAILED", message: "Could not read settings"))
    }
    guard let boardId = settings["selectedBoardId"] as? String, !boardId.isEmpty else {
      return .failure(BoardConnectError(code: "NO_BOARD", message: "No Board is selected"))
    }
    return resolve(boardId: boardId)
  }

  private func resolve(boardId: String) -> Result<BoardConnectConfig, BoardConnectError> {
    BoardConnectConfig.resolve(boardId: boardId, appData: appData).map(Result.success)
      ?? .failure(.noLink(boardId: boardId))
  }

  private func loaded(token: Int64, _ result: Result<BoardConnectConfig, BoardConnectError>) {
    guard let origin = requests[token]?.origin else { return }
    switch result {
    case let .success(config):
      requests[token]?.config = config
      dispatch(.loaded(token: token, boardId: config.appBoardId, facts: facts(origin, config.appBoardId)))
    case let .failure(error):
      dispatch(.loadFailed(token: token, error: error))
    }
  }

  private var launchAllowed: Bool { controller.appVisible && !boardSetupOpen && !PendingLinkConnect.isArmed }

  /// @platform-diff iOS has no restart window: it never starts a Board Session by itself after Exit.
  private func facts(_ origin: BoardConnectOrigin, _ boardId: String?) -> BoardConnectFacts {
    guard origin == .launch else { return BoardConnectFacts() }
    guard launchAllowed else { return BoardConnectFacts(enabled: false) }
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "auto_connect_settings_read", error: error)
      return BoardConnectFacts(enabled: false)
    }
    return BoardConnectFacts(
      enabled: settings["autoConnect"] as? Bool ?? true,
      manualDisconnect: boardId.map { ManualBoardStop.isAutoStartSuppressed(boardId: $0) } ?? false
    )
  }

  private func begin(token: Int64) {
    guard let request = requests.removeValue(forKey: token), let config = request.config else { return }
    if let restoration = endRestoration() {
      controller.resumeSession(
        token: token, config: config, marker: restoration.marker, restoredPeripheralIds: restoration.peripheralIds
      )
    } else {
      controller.beginSession(token: token, config: config, onSuccess: request.onSuccess, onError: request.onError)
    }
  }

  private func reject(token: Int64, _ error: BoardConnectError) {
    guard let request = requests.removeValue(forKey: token) else { return }
    if request.origin == .restore {
      _ = endRestoration()
      SessionResumeStore.shared.clear()
    }
    request.onError(error.code, error.message)
  }

  private func endRestoration() -> Restoration? {
    defer { restoration = nil }
    restoration?.expiry.cancel()
    return restoration
  }
}

extension BoardConnectError {
  static func noLink(boardId: String) -> BoardConnectError {
    BoardConnectError(code: "NO_LINK", message: "Board has no Board Link: \(boardId)")
  }
}
