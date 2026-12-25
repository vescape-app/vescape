/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardConnectArbiter.kt `BoardConnectOrigin`
public enum BoardConnectOrigin: String {
  case launch
  case autoStart
  case rider
  case notification
  case linkFinished
  case restore
  case replay

  public var isAutomatic: Bool { self == .launch || self == .autoStart }

  var replacesAnything: Bool { self == .rider || self == .linkFinished || self == .replay }

  var clearsManualDisconnect: Bool { self == .rider || self == .notification || self == .linkFinished }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardConnectArbiter.kt `BoardConnectFacts`
public struct BoardConnectFacts: Equatable {
  public let enabled: Bool
  public let manualDisconnect: Bool
  public let restartWindow: Bool
  public let canScan: Bool
  public let heldByWatch: Bool

  public init(
    enabled: Bool = true, manualDisconnect: Bool = false, restartWindow: Bool = false, canScan: Bool = true,
    heldByWatch: Bool = false
  ) {
    self.enabled = enabled
    self.manualDisconnect = manualDisconnect
    self.restartWindow = restartWindow
    self.canScan = canScan
    self.heldByWatch = heldByWatch
  }

  func allows(_ origin: BoardConnectOrigin) -> Bool {
    if origin.isAutomatic { return enabled && !manualDisconnect && !restartWindow && !heldByWatch }
    return origin != .restore || !heldByWatch
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardConnectArbiter.kt `BoardConnectState`
public enum BoardConnectState: Equatable {
  public struct Waiting: Equatable {
    public let token: Int64
    public let boardId: String
  }

  public struct Resolving: Equatable {
    public let token: Int64
    public let origin: BoardConnectOrigin
    public internal(set) var boardId: String?
    public internal(set) var replacing: Session?
    public internal(set) var nearbyBoardId: String?
  }

  public struct Session: Equatable {
    public let token: Int64
    public let origin: BoardConnectOrigin
    public let boardId: String
    public internal(set) var connected = false
    public internal(set) var linkLost = false

    var isWaitingLaunch: Bool { origin == .launch && !connected }

    var yieldsToWatch: Bool { connected ? linkLost : origin.isAutomatic || origin == .restore }

    func yields(to nearbyBoardId: String) -> Bool { isWaitingLaunch && boardId != nearbyBoardId }
  }

  case idle
  case waiting(Waiting)
  case resolving(Resolving)
  case session(Session)
  case linking

  public var session: Session? {
    switch self {
    case let .session(session): return session
    case let .resolving(resolving): return resolving.replacing
    case .idle, .waiting, .linking: return nil
    }
  }

  public var connectedBoardId: String? {
    session.flatMap { $0.connected && !$0.linkLost && $0.origin != .replay ? $0.boardId : nil }
  }

  public func connects(to boardId: String) -> Bool {
    switch self {
    case let .session(session): return session.boardId == boardId
    case let .resolving(resolving): return resolving.boardId == boardId
    case .idle, .waiting, .linking: return false
    }
  }

  public var leavesRadioFree: Bool {
    switch self {
    case .idle, .waiting: return true
    case let .resolving(resolving): return resolving.replacing == nil && resolving.origin != .restore
    case .session, .linking: return false
    }
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardConnectArbiter.kt `BoardConnectEvent`
public enum BoardConnectEvent: Equatable {
  case start(token: Int64, origin: BoardConnectOrigin, boardId: String? = nil, facts: BoardConnectFacts = .init())
  case boardKnown(token: Int64, boardId: String)
  case loaded(token: Int64, boardId: String, facts: BoardConnectFacts = .init())
  case loadFailed(token: Int64, error: BoardConnectError)
  case boardNearby(token: Int64)
  case sessionConnected(token: Int64)
  case sessionLinkLost(token: Int64, heldByWatch: Bool)
  case sessionEnded(token: Int64)
  case watchHoldChanged(boardId: String, held: Bool)
  case watchTakeoverStarted
  case stop(byRider: Bool)
  case linkingChanged(active: Bool)
  case startLinkSession(token: Int64)
  case boardSelected(boardId: String?)
  case boardChanged(boardId: String)
  case disallowed(origin: BoardConnectOrigin)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardConnectArbiter.kt `BoardConnectError`
public struct BoardConnectError: Error, Equatable {
  public let code: String
  public let message: String

  public init(code: String, message: String) {
    self.code = code
    self.message = message
  }

  public static let sessionEnded = BoardConnectError(code: "ERROR", message: "Board session ended")
  public static let probeActive = BoardConnectError(code: "PROBE_ACTIVE", message: "Board Probe is active")
  public static let notAllowed = BoardConnectError(
    code: "CONNECT_NOT_ALLOWED", message: "Board connect is not allowed now"
  )
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardConnectArbiter.kt `BoardConnectEffect`
public enum BoardConnectEffect: Equatable {
  case load(token: Int64, origin: BoardConnectOrigin)
  case begin(token: Int64, origin: BoardConnectOrigin, boardId: String, replacing: Int64?)
  case end(token: Int64)
  case beginLinkSession(token: Int64)
  case endLinkSession
  case storeManualDisconnect(boardId: String)
  case clearManualDisconnect
  case reject(token: Int64, error: BoardConnectError)
  case tryLaunch
  case nothingToDo
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardConnectArbiter.kt `BoardConnectStep`
public struct BoardConnectStep: Equatable {
  public let state: BoardConnectState
  public let effects: [BoardConnectEffect]

  init(_ state: BoardConnectState, _ effects: [BoardConnectEffect] = []) {
    self.state = state
    self.effects = effects
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardConnectArbiter.kt `BoardConnectArbiter`
@MainActor
public final class BoardConnectArbiter {
  public private(set) var state: BoardConnectState = .idle

  private let run: (BoardConnectEffect) -> Void
  private var queue: [BoardConnectEvent] = []
  private var draining = false
  private var lastToken: Int64 = 0

  public init(run: @escaping (BoardConnectEffect) -> Void) {
    self.run = run
  }

  public func nextToken() -> Int64 {
    lastToken += 1
    return lastToken
  }

  public func dispatch(_ event: BoardConnectEvent) {
    queue.append(event)
    guard !draining else { return }
    draining = true
    defer { draining = false }
    while !queue.isEmpty {
      let step = Self.reduce(state, queue.removeFirst())
      state = step.state
      step.effects.forEach(run)
    }
  }

  public nonisolated static func reduce(_ state: BoardConnectState, _ event: BoardConnectEvent) -> BoardConnectStep {
    switch event {
    case let .start(token, origin, boardId, facts):
      return start(state, token: token, origin: origin, boardId: boardId, facts: facts)
    case let .boardKnown(token, boardId):
      guard var resolving = resolving(state, token) else { return BoardConnectStep(state) }
      resolving.boardId = boardId
      return BoardConnectStep(.resolving(resolving))
    case let .loaded(token, boardId, facts):
      guard let resolving = resolving(state, token) else { return BoardConnectStep(state) }
      return loaded(resolving, boardId: boardId, facts: facts)
    case let .loadFailed(token, error):
      guard let resolving = resolving(state, token) else { return BoardConnectStep(state) }
      return abandon(resolving, error)
    case let .boardNearby(token):
      return boardNearby(state, token)
    case let .sessionConnected(token):
      return BoardConnectStep(updateSession(state, token) { session in
        var connected = session
        connected.connected = true
        connected.linkLost = false
        return connected
      })
    case let .sessionLinkLost(token, heldByWatch):
      return sessionLinkLost(state, token, heldByWatch: heldByWatch)
    case let .sessionEnded(token):
      return BoardConnectStep(updateSession(state, token) { _ in nil })
    case let .watchHoldChanged(boardId, held):
      return watchHoldChanged(state, boardId, held: held)
    case .watchTakeoverStarted:
      return watchTakeoverStarted(state)
    case let .stop(byRider):
      return stop(state, byRider: byRider)
    case let .linkingChanged(active):
      return linkingChanged(state, active: active)
    case let .startLinkSession(token):
      return BoardConnectStep(
        state, [state == .linking ? .beginLinkSession(token: token) : .reject(token: token, error: .sessionEnded)]
      )
    case let .boardSelected(boardId):
      return boardSelected(state, boardId)
    case let .boardChanged(boardId):
      return boardChanged(state, boardId)
    case let .disallowed(origin):
      return disallowed(state, origin)
    }
  }

  private nonisolated static func resolving(
    _ state: BoardConnectState, _ token: Int64
  ) -> BoardConnectState.Resolving? {
    guard case let .resolving(resolving) = state, resolving.token == token else { return nil }
    return resolving
  }

  private nonisolated static func start(
    _ state: BoardConnectState,
    token: Int64,
    origin: BoardConnectOrigin,
    boardId: String?,
    facts: BoardConnectFacts
  ) -> BoardConnectStep {
    let allowed = facts.allows(origin)
    var replacedToken: Int64?
    var replacing: BoardConnectState.Session?
    let accepted: Bool
    switch state {
    case .idle:
      accepted = allowed
    case let .waiting(waiting):
      replacedToken = waiting.token
      accepted = allowed && origin != .launch && origin != .restore
    case let .resolving(current):
      replacedToken = current.token
      replacing = current.replacing
      accepted = allowed
        && (origin.replacesAnything || (origin == .notification && current.origin.isAutomatic)
          || (origin == .autoStart && current.origin == .launch))
    case let .session(current):
      replacing = current
      accepted = allowed && (origin.replacesAnything || (origin == .autoStart && current.isWaitingLaunch))
    case .linking:
      accepted = false
    }
    guard accepted else {
      let probing = state == .linking && origin.replacesAnything
      return BoardConnectStep(
        state,
        [.reject(token: token, error: probing ? .probeActive : .notAllowed)] + (state == .idle ? [.nothingToDo] : [])
      )
    }
    return BoardConnectStep(
      .resolving(.init(token: token, origin: origin, boardId: boardId, replacing: replacing)),
      (replacedToken.map { [.reject(token: $0, error: .sessionEnded)] } ?? []) + [.load(token: token, origin: origin)]
    )
  }

  private nonisolated static func boardNearby(_ state: BoardConnectState, _ token: Int64) -> BoardConnectStep {
    guard case let .waiting(waiting) = state, waiting.token == token else { return BoardConnectStep(state) }
    return BoardConnectStep(
      .resolving(.init(
        token: token, origin: .launch, boardId: waiting.boardId, nearbyBoardId: waiting.boardId
      )),
      [.load(token: token, origin: .launch)]
    )
  }

  private nonisolated static func loaded(
    _ state: BoardConnectState.Resolving, boardId: String, facts: BoardConnectFacts
  ) -> BoardConnectStep {
    if !facts.allows(state.origin) { return abandon(state, .notAllowed) }
    if state.origin == .autoStart, let replacing = state.replacing, !replacing.yields(to: boardId) {
      return abandon(state, .notAllowed)
    }
    if state.origin == .launch, facts.canScan, state.nearbyBoardId != boardId {
      return BoardConnectStep(.waiting(.init(token: state.token, boardId: boardId)), [.nothingToDo])
    }
    return BoardConnectStep(
      .session(.init(token: state.token, origin: state.origin, boardId: boardId)),
      (state.origin.clearsManualDisconnect ? [.clearManualDisconnect] : [])
        + [.begin(token: state.token, origin: state.origin, boardId: boardId, replacing: state.replacing?.token)]
    )
  }

  private nonisolated static func abandon(
    _ state: BoardConnectState.Resolving, _ error: BoardConnectError
  ) -> BoardConnectStep {
    var effects: [BoardConnectEffect] = [.reject(token: state.token, error: error)]
    if state.replacing == nil { effects.append(state.origin == .launch ? .nothingToDo : .tryLaunch) }
    return BoardConnectStep(state.replacing.map { .session($0) } ?? .idle, effects)
  }

  private nonisolated static func updateSession(
    _ state: BoardConnectState,
    _ token: Int64,
    _ update: (BoardConnectState.Session) -> BoardConnectState.Session?
  ) -> BoardConnectState {
    switch state {
    case let .session(session) where session.token == token:
      return update(session).map { .session($0) } ?? .idle
    case var .resolving(resolving) where resolving.replacing?.token == token:
      resolving.replacing = resolving.replacing.flatMap(update)
      return .resolving(resolving)
    default:
      return state
    }
  }

  private nonisolated static func sessionLinkLost(
    _ state: BoardConnectState, _ token: Int64, heldByWatch: Bool
  ) -> BoardConnectStep {
    let lost = updateSession(state, token) { session in
      var lost = session
      lost.linkLost = session.connected
      return lost
    }
    guard heldByWatch, let session = lost.session, session.token == token else { return BoardConnectStep(lost) }
    return yieldToWatch(lost, session.boardId)
  }

  private nonisolated static func watchHoldChanged(
    _ state: BoardConnectState, _ boardId: String, held: Bool
  ) -> BoardConnectStep {
    if held { return yieldToWatch(state, boardId) }
    return BoardConnectStep(state, state == .idle ? [.tryLaunch] : [])
  }

  private nonisolated static func watchTakeoverStarted(_ state: BoardConnectState) -> BoardConnectStep {
    guard state != .idle, state != .linking, state.connectedBoardId == nil else { return BoardConnectStep(state) }
    return BoardConnectStep(.idle, endAll(state))
  }

  private nonisolated static func yieldToWatch(_ state: BoardConnectState, _ boardId: String) -> BoardConnectStep {
    if case let .waiting(waiting) = state, waiting.boardId == boardId { return disallowed(state, .launch) }
    guard let session = state.session, session.boardId == boardId, session.yieldsToWatch else {
      return BoardConnectStep(state)
    }
    return BoardConnectStep(updateSession(state, session.token) { _ in nil }, [.end(token: session.token)])
  }

  private nonisolated static func stop(_ state: BoardConnectState, byRider: Bool) -> BoardConnectStep {
    if state == .linking { return BoardConnectStep(state, [.endLinkSession]) }
    let stopped = byRider ? manualDisconnectBoardId(state) : nil
    return BoardConnectStep(.idle, endAll(state) + (stopped.map { [.storeManualDisconnect(boardId: $0)] } ?? []))
  }

  private nonisolated static func manualDisconnectBoardId(_ state: BoardConnectState) -> String? {
    switch state {
    case let .session(session):
      return session.origin == .replay ? nil : session.boardId
    case let .waiting(waiting):
      return waiting.boardId
    case let .resolving(resolving):
      if resolving.origin != .replay, let boardId = resolving.boardId { return boardId }
      return resolving.replacing.flatMap { manualDisconnectBoardId(.session($0)) }
    case .idle, .linking:
      return nil
    }
  }

  private nonisolated static func linkingChanged(_ state: BoardConnectState, active: Bool) -> BoardConnectStep {
    switch state {
    case .linking: return active ? BoardConnectStep(.linking) : BoardConnectStep(.idle, [.tryLaunch])
    case .idle: return BoardConnectStep(active ? .linking : .idle)
    case .waiting, .resolving, .session:
      return active ? BoardConnectStep(.linking, endAll(state)) : BoardConnectStep(state)
    }
  }

  private nonisolated static func boardSelected(_ state: BoardConnectState, _ boardId: String?) -> BoardConnectStep {
    let next: BoardConnectStep
    switch state {
    case .idle:
      next = BoardConnectStep(.idle, [.tryLaunch])
    case let .waiting(waiting) where waiting.boardId != boardId:
      next = restartLaunch(waiting.token)
    case let .resolving(resolving)
      where resolving.origin.isAutomatic && (boardId == nil || resolving.boardId != boardId):
      next = resolving.replacing.map {
        BoardConnectStep(.session($0), [.reject(token: resolving.token, error: .sessionEnded)])
      } ?? restartLaunch(resolving.token)
    default:
      next = BoardConnectStep(state)
    }
    return BoardConnectStep(next.state, [.clearManualDisconnect] + next.effects)
  }

  private nonisolated static func boardChanged(_ state: BoardConnectState, _ boardId: String) -> BoardConnectStep {
    switch state {
    case let .waiting(waiting) where waiting.boardId == boardId:
      return restartLaunch(waiting.token)
    case let .resolving(resolving)
      where resolving.origin == .launch && (resolving.boardId == nil || resolving.boardId == boardId):
      return restartLaunch(resolving.token)
    default:
      return BoardConnectStep(state)
    }
  }

  private nonisolated static func restartLaunch(_ token: Int64) -> BoardConnectStep {
    BoardConnectStep(.idle, [.reject(token: token, error: .sessionEnded), .tryLaunch])
  }

  private nonisolated static func disallowed(
    _ state: BoardConnectState, _ origin: BoardConnectOrigin
  ) -> BoardConnectStep {
    switch state {
    case let .waiting(waiting) where origin == .launch:
      return BoardConnectStep(.idle, [.reject(token: waiting.token, error: .notAllowed), .nothingToDo])
    case let .resolving(resolving) where resolving.origin == origin:
      return abandon(resolving, .notAllowed)
    default:
      return BoardConnectStep(state)
    }
  }

  private nonisolated static func endAll(_ state: BoardConnectState) -> [BoardConnectEffect] {
    switch state {
    case let .session(session):
      return [.end(token: session.token)]
    case let .waiting(waiting):
      return [.reject(token: waiting.token, error: .sessionEnded), .nothingToDo]
    case let .resolving(resolving):
      return [
        .reject(token: resolving.token, error: .sessionEnded),
        resolving.replacing.map { .end(token: $0.token) } ?? .nothingToDo,
      ]
    case .idle, .linking:
      return [.nothingToDo]
    }
  }
}
