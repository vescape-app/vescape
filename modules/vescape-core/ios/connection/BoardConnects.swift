import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardConnects.kt `PHONE_BUSY_TAKEOVER_MESSAGE`
let phoneBusyTakeoverMessage = "The phone is connected to another Board. Disconnect it first."

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardConnects.kt `BoardStartRequest`
struct BoardStartRequest {
  typealias Loaded = @MainActor (Result<BoardConnectConfig, BoardConnectError>) -> Void

  let origin: BoardConnectOrigin
  let boardId: String?
  let load: @MainActor (_ done: @escaping Loaded) -> Void
  let onBegun: () -> Void
  let onRejected: (String, String) -> Void
  let onSuccess: () -> Void
  let onError: (String, String) -> Void
  var config: BoardConnectConfig?

  init(
    origin: BoardConnectOrigin,
    boardId: String? = nil,
    load: @escaping @MainActor (_ done: @escaping Loaded) -> Void,
    onBegun: @escaping () -> Void = {},
    onRejected: ((String, String) -> Void)? = nil,
    onSuccess: @escaping () -> Void = {},
    onError: ((String, String) -> Void)? = nil
  ) {
    self.origin = origin
    self.boardId = boardId
    self.load = load
    self.onBegun = onBegun
    self.onRejected = onRejected ?? { _, message in
      NSLog("[VescConnect] %@ connect skipped: %@", origin.rawValue, message)
    }
    self.onSuccess = onSuccess
    self.onError = onError ?? { code, message in
      NSLog("[VescConnect] %@ connect failed %@: %@", origin.rawValue, code, message)
    }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardConnects.kt
@MainActor
final class BoardConnects {
  private struct WaitingBoard: Equatable {
    let token: Int64
    let bleId: String
  }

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
  private var restoredDiscarded = false
  private var dispatchDepth = 0
  private var boardSetupOpen = false
  private var watching = false
  private var waitingBoard: WaitingBoard?
  private var linkedBoards: [LinkedBoard] = []
  private var linkedBoardsRead: Cancellable?
  private let presence: BoardPresenceScanner
  private let boardReach: BoardReach
  private var watch: WatchHandover!
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardSelection.kt
  private let selectionQueue = DispatchQueue(label: "app.vescape.board-selection", qos: .userInitiated)

  var state: BoardConnectState { arbiter.state }

  var reach: BoardsInReach { boardReach.current }

  var watchSession: WatchSession? { watch.session }

  var isRestoring: Bool {
    guard case let .resolving(resolving) = state else { return false }
    return resolving.origin == .restore
  }

  init(
    controller: BoardSessionController,
    appData: AppDataRepository,
    scheduler: Scheduler,
    presence: BoardPresenceScanner,
    watchMessages: WatchSessionMessages,
    holdClockMs: @escaping () -> Int64
  ) {
    self.controller = controller
    self.appData = appData
    self.scheduler = scheduler
    self.presence = presence
    boardReach = BoardReach(
      scheduler: scheduler,
      nowMs: { Int64(ProcessInfo.processInfo.systemUptime * 1000) },
      onChanged: { [weak controller] _ in controller?.onStateChanged?() }
    )
    watch = WatchHandover(
      controller: controller, connects: self, appData: appData, scheduler: scheduler,
      messages: watchMessages, store: WatchHoldStore(), nowMs: holdClockMs
    )
    presence.onSeen = { [weak self] in self?.seen($0, rssi: $1) }
    presence.onWithdrawn = { [weak self] in self?.boardReach.withdrawn($0) }
    presence.onBluetoothOff = { [weak self] in
      self?.boardReach.radioLost()
      self?.takeoverScanLost()
    }
  }

  func start(_ request: BoardStartRequest) {
    let token = arbiter.nextToken()
    requests[token] = request
    dispatch(.start(
      token: token, origin: request.origin, boardId: request.boardId, facts: facts(request.origin, request.boardId)
    ))
    if !request.origin.isAutomatic { watch.cancelTakeover() }
  }

  func restoreWatchHold() { watch.restore() }

  func selectAndConnect(
    boardId: String,
    recordingIntent: StandaloneRecordingIntent = .default,
    onBegun: @escaping () -> Void = {},
    onRejected: @escaping (BoardConnectError) -> Void
  ) {
    start(BoardStartRequest(
      origin: .rider,
      boardId: boardId,
      load: { [weak self, selectionQueue, appData] done in
        selectionQueue.async {
          let result = Self.select(boardId: boardId, appData: appData).map { config in
            var config = config
            config.recordingIntent = recordingIntent
            return config
          }
          onMain {
            self?.controller.pushWatchLastBattery()
            self?.controller.pushStandaloneColdState()
            done(result)
          }
        }
      },
      onBegun: onBegun,
      onRejected: { onRejected(BoardConnectError(code: $0, message: $1)) },
      onError: { [weak self] _, message in self?.controller.reportConnectError(message) }
    ))
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardConnects.kt `takeOverFromWatch`
  func takeOverFromWatch(boardId: String) {
    if state == .linking { return watch.reportFailure(BoardConnectError.probeActive.message) }
    if let connected = state.connectedBoardId {
      if connected != boardId { watch.reportFailure(phoneBusyTakeoverMessage) }
      return
    }
    switch watch.takeOver(boardId) {
    case .started: dispatch(.watchTakeoverStarted)
    case .running: break
    case .notHeld: connectTakenOver(boardId: boardId, recordingIntent: .default)
    case .busy: watch.reportFailure("Another Board is being taken over from the watch")
    }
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
    guard let marker = restoration?.marker, let done = restoration?.done else {
      restoredDiscarded = true
      return releaseDiscardedPeripherals()
    }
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
      origin: .linkFinished, boardId: config.appBoardId, load: { _ in },
      onRejected: onError, onSuccess: onSuccess, onError: onError
    )
    request.config = config
    requests[token] = request
    dispatch(.startLinkSession(token: token))
  }

  func stop(byRider: Bool) {
    if byRider, let boardId = watch.takingOverBoardId { ManualBoardStop.suppressAutoStart(boardId: boardId) }
    watch.cancelTakeover()
    dispatch(.stop(byRider: byRider))
  }

  func linkingChanged(active: Bool) {
    dispatch(.linkingChanged(active: active))
    if active { watch.cancelTakeover() }
  }

  func boardSelected(_ boardId: String?) {
    dispatch(.boardSelected(boardId: boardId))
    watch.boardSelected(boardId)
    linkedBoardsChanged()
  }

  func boardChanged(_ boardId: String, bleId: String?) {
    linkedBoardsChanged()
    if case let .waiting(waiting) = state, waiting.boardId == boardId,
       requests[waiting.token]?.config?.bleId == bleId {
      return
    }
    dispatch(.boardChanged(boardId: boardId))
  }

  func linkedBoardsChanged() {
    guard watching else { return }
    linkedBoardsRead?.cancel()
    linkedBoardsRead = scheduler.post { [weak self] in self?.readLinkedBoards() }
  }

  func disallow(_ origin: BoardConnectOrigin) { dispatch(.disallowed(origin: origin)) }

  func visibilityChanged() {
    if controller.appVisible { launch() } else { disallow(.launch) }
  }

  func appResumed() {
    watch.refresh()
    presence.retry()
    if state == .idle { launch() }
  }

  func boardSetupChanged(open: Bool) {
    guard boardSetupOpen != open else { return }
    boardSetupOpen = open
    if open { disallow(.launch) } else { launch() }
  }

  func sessionConnected(token: Int64) {
    dispatch(.sessionConnected(token: token))
    guard case let .session(session) = state, session.token == token, session.origin != .replay else { return }
    watch.phoneConnected(session.boardId)
  }

  func sessionLinkLost(token: Int64) {
    scheduler.post { [weak self] in
      guard let self, let session = state.session, session.token == token else { return }
      dispatch(.sessionLinkLost(token: token, heldByWatch: watch.isHeld(session.boardId)))
    }
  }

  func sessionEnded(token: Int64) { dispatch(.sessionEnded(token: token)) }

  private func dispatch(_ event: BoardConnectEvent) {
    dispatchDepth += 1
    arbiter.dispatch(event)
    syncPresence()
    if let boardId = watch.connectingBoardId, !state.connects(to: boardId) { watch.phoneSessionEnded(boardId) }
    dispatchDepth -= 1
    releaseDiscardedPeripherals()
  }

  private func releaseDiscardedPeripherals() {
    guard restoredDiscarded, dispatchDepth == 0 else { return }
    if case .resolving = state { return }
    restoredDiscarded = false
    controller.releaseRestoredPeripherals()
  }

  private func syncPresence() {
    let visible = controller.appVisible && !boardSetupOpen && state.leavesRadioFree
    if visible != watching {
      watching = visible
      if visible { linkedBoardsChanged() } else { setLinkedBoards([], selectedBoardId: nil) }
    }
    var waiting: WaitingBoard?
    if visible, case let .waiting(state) = state, let bleId = requests[state.token]?.config?.bleId {
      waiting = WaitingBoard(token: state.token, bleId: bleId)
    }
    let began = waiting != waitingBoard
    waitingBoard = waiting
    presence.watch(visible ? Set(linkedBoards.map(\.bleId)).union([waiting?.bleId].compactMap { $0 }) : [])
    if began, let waiting, presence.isAnnounced(waiting.bleId) { waitingBoardNearby(waiting) }
  }

  private func seen(_ bleId: String, rssi: Int) {
    boardReach.seen(bleId, rssi: rssi)
    if let waitingBoard, waitingBoard.bleId.caseInsensitiveCompare(bleId) == .orderedSame {
      waitingBoardNearby(waitingBoard)
    }
    if let boardId = watch.scanningBoardId, isLinked(boardId, to: bleId) { watch.boardNearby(boardId) }
  }

  private func takeoverScanLost() {
    guard let boardId = watch.scanningBoardId,
          linkedBoards.first(where: { $0.boardId == boardId }).map({ isVirtualBoardId($0.bleId) }) != true
    else { return }
    watch.boardNearby(boardId)
  }

  private func isLinked(_ boardId: String, to bleId: String) -> Bool {
    linkedBoards.contains { $0.boardId == boardId && $0.bleId.caseInsensitiveCompare(bleId) == .orderedSame }
  }

  private func waitingBoardNearby(_ board: WaitingBoard) { dispatch(.boardNearby(token: board.token)) }

  private func readLinkedBoards() {
    linkedBoardsRead = nil
    guard watching else { return }
    do {
      let settings = try appData.getSettings()
      let selectedBoardId = settings["selectedBoardId"] as? String
      let boards = linkedBoardsOf(try appData.getBoards())
      watch.selectionRead(selectedBoardId)
      setLinkedBoards(boards, selectedBoardId: selectedBoardId)
    } catch {
      return RecordingStorageFailure.reportRead(operation: "linked_boards_read", error: error)
    }
    syncPresence()
  }

  private func setLinkedBoards(_ boards: [LinkedBoard], selectedBoardId: String?) {
    linkedBoards = boards
    boardReach.setBoards(boards, selectedBoardId: selectedBoardId)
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

  private nonisolated static func select(
    boardId: String, appData: AppDataRepository
  ) -> Result<BoardConnectConfig, BoardConnectError> {
    let failure = BoardConnectError(code: "APP_STORAGE_WRITE_FAILED", message: "Could not select Board")
    do { try RecordingStorageFailure.requireAvailable() } catch { return .failure(failure) }
    do { try appData.updateSetting("selectedBoardId", rawValue: boardId) }
    catch {
      RecordingStorageFailure.report(operation: "setting_save", category: "write_failed", error: error)
      return .failure(failure)
    }
    LiveStateMapper.setSelectedBoardId(boardId)
    return BoardSessionLaunch.connectConfig(boardId: boardId, appData: appData)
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
    let heldByWatch = boardId.map(watch.isHeld) ?? false
    guard origin == .launch else { return BoardConnectFacts(heldByWatch: heldByWatch) }
    guard launchAllowed else { return BoardConnectFacts(enabled: false) }
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "auto_connect_settings_read", error: error)
      return BoardConnectFacts(enabled: false)
    }
    return BoardConnectFacts(
      enabled: settings["autoConnect"] as? Bool ?? true,
      manualDisconnect: boardId.map { ManualBoardStop.isAutoStartSuppressed(boardId: $0) } ?? false,
      heldByWatch: heldByWatch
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
    request.onBegun()
  }

  private func reject(token: Int64, _ error: BoardConnectError) {
    guard let request = requests.removeValue(forKey: token) else { return }
    if request.origin == .rider { linkedBoardsChanged() }
    if request.origin == .restore {
      _ = endRestoration()
      SessionResumeStore.shared.clear()
    }
    request.onRejected(error.code, error.message)
  }

  private func endRestoration() -> Restoration? {
    guard let ended = restoration else { return nil }
    restoration = nil
    ended.expiry.cancel()
    restoredDiscarded = true
    return ended
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/BoardConnects.kt `linkedBoardsOf`
private func linkedBoardsOf(_ boards: [[String: Any?]]) -> [LinkedBoard] {
  boards.compactMap { board in
    guard let boardId = board["id"] as? String,
          let bleId = (board["link"] as? [String: Any?])?["bleId"] as? String
    else { return nil }
    return LinkedBoard(boardId: boardId, bleId: bleId, announcesOnce: isVirtualBoardId(bleId))
  }
}

extension BoardConnects: WatchHandoverConnects {
  func startTakeoverScan(boardId: String) -> Bool {
    guard watching, let board = linkedBoards.first(where: { $0.boardId == boardId }),
          presence.canSeeNow(board.bleId), !presence.isAnnounced(board.bleId)
    else { return false }
    presence.retry()
    return true
  }

  func connectTakenOver(boardId: String, recordingIntent: StandaloneRecordingIntent) {
    selectAndConnect(boardId: boardId, recordingIntent: recordingIntent) { [weak self] error in
      if error != .sessionEnded { self?.watch.reportFailure(error.message) }
    }
  }

  func watchHoldChanged(boardId: String, held: Bool) { dispatch(.watchHoldChanged(boardId: boardId, held: held)) }
}

extension BoardConnectError {
  static func noLink(boardId: String) -> BoardConnectError {
    BoardConnectError(code: "NO_LINK", message: "Board has no Board Link: \(boardId)")
  }
}
