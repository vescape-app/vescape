import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchTakeover.kt `YIELD_RESEND_MS`
public let YIELD_RESEND_MS: Int64 = 4_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchTakeover.kt `YIELD_TIMEOUT_MS`
public let YIELD_TIMEOUT_MS: Int64 = 12_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchTakeover.kt `TAKEOVER_SCAN_MS`
public let TAKEOVER_SCAN_MS: Int64 = 10_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchTakeover.kt `TakeoverFailureReason`
public enum TakeoverFailureReason {
  public static let cancelled = "cancelled"
  public static let timedOut = "timed_out"
  public static let notConnected = "not_connected"
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchTakeover.kt `WatchSession`
/// @parity /modules/vescape-core/src/index.ts `WatchSession`
public struct WatchSession: Equatable, Sendable {
  public let boardId: String
  public let state: WatchSessionState
  public let recording: Bool
  public let takingOver: Bool

  public init(boardId: String, state: WatchSessionState, recording: Bool, takingOver: Bool) {
    self.boardId = boardId
    self.state = state
    self.recording = recording
    self.takingOver = takingOver
  }

  fileprivate init(_ status: WatchSessionStatus, takingOver: Bool) {
    self.init(boardId: status.boardId, state: status.state, recording: status.recording, takingOver: takingOver)
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchTakeover.kt `WatchTakeoverStart`
public enum WatchTakeoverStart: Equatable, Sendable {
  case started
  case running
  case notHeld
  case busy
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchTakeover.kt `WatchTakeoverHost`
@MainActor
public protocol WatchTakeoverHost: AnyObject {
  func isLinked(_ boardId: String) -> Bool
  func requestStatus(_ sourceId: String)
  func sendYield(_ sourceId: String, _ request: YieldRequest)
  func sendComplete(_ sourceId: String, _ message: TakeoverComplete)
  func adopt(_ boardId: String, _ reply: YieldedReply, onAdopted: @escaping @MainActor () -> Void)
  func startScan(_ boardId: String) -> Bool
  func connect(_ boardId: String, _ recordingIntent: StandaloneRecordingIntent)
  func unanswered(_ boardId: String)
  func holdChanged(_ boardId: String, held: Bool)
  func holdsStored(_ holds: [WatchHold])
  func sessionChanged(_ session: WatchSession?)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/WatchTakeover.kt `WatchTakeover`
@MainActor
public final class WatchTakeover {
  private enum Stage { case requesting, adopting, scanning, connecting }

  private final class Run {
    let requestId: String
    let hold: WatchHold
    var stage = Stage.requesting
    var attempts: Int64 = 0
    var watchEnded = false
    var recordingIntent = StandaloneRecordingIntent.default
    var timer: Cancellable?

    init(requestId: String, hold: WatchHold) {
      self.requestId = requestId
      self.hold = hold
    }

    var boardId: String { hold.status.boardId }
    var holdsBoard: Bool { stage != .connecting }
  }

  private let scheduler: Scheduler
  private let newRequestId: () -> String
  private weak var host: WatchTakeoverHost?
  private var holds: WatchHolds!
  private var announcedHeld = Set<String>()
  private var run: Run?
  private var unansweredRun: Run?

  public private(set) var session: WatchSession?

  public var selectedBoardId: String? {
    didSet { publish() }
  }

  public var scanningBoardId: String? { run.flatMap { $0.stage == .scanning ? $0.boardId : nil } }

  public var connectingBoardId: String? { run.flatMap { $0.stage == .connecting ? $0.boardId : nil } }

  public init(
    scheduler: Scheduler,
    nowMs: @escaping () -> Int64,
    newRequestId: @escaping () -> String = { UUID().uuidString },
    host: WatchTakeoverHost
  ) {
    self.scheduler = scheduler
    self.newRequestId = newRequestId
    self.host = host
    holds = WatchHolds(scheduler: scheduler, nowMs: nowMs) { [weak self] in self?.onHoldChanged($0) }
  }

  public func isHeld(_ boardId: String) -> Bool {
    if let run, run.holdsBoard, run.boardId == boardId { return true }
    return holds.holdOf(boardId) != nil
  }

  public func received(_ sourceId: String, _ status: WatchSessionStatus) {
    if status.state != .ended, host?.isLinked(status.boardId) == true {
      if status.state == .connecting || status.state == .reconnecting {
        host?.sendComplete(sourceId, takeoverComplete(newRequestId(), status))
      }
      return
    }
    noteEnd(sourceId, status)
    holds.received(sourceId, status)
  }

  public func replayed(_ sourceId: String, _ status: WatchSessionStatus) {
    noteEnd(sourceId, status)
    if holds.replayed(sourceId, status) { host?.requestStatus(sourceId) }
  }

  public func restore(_ stored: [WatchHold]) { holds.restore(stored) }

  public func refresh() { holds.refresh() }

  public func takeOver(_ boardId: String) -> WatchTakeoverStart {
    let hold = holds.holdOf(boardId)
    if let run {
      if run.boardId == boardId, run.holdsBoard || hold == nil { return .running }
      if run.holdsBoard { return .busy }
    }
    guard let hold else { return .notHeld }
    let next = Run(requestId: newRequestId(), hold: hold)
    run?.timer?.cancel()
    run = next
    unansweredRun = nil
    publish()
    request(next)
    return .started
  }

  public func yieldNotSent(requestId: String) {
    guard let current = requesting(requestId), current.attempts == 1 else { return }
    unanswered(current)
  }

  public func replied(_ sourceId: String, _ reply: YieldedReply, phoneNowMs: Int64) {
    if let late = unansweredRun, late.requestId == reply.requestId, late.hold.sourceId == sourceId {
      unansweredRun = nil
      complete(late, failure: TakeoverFailureReason.timedOut)
      return
    }
    guard let current = requesting(reply.requestId), current.hold.sourceId == sourceId else { return }
    current.timer?.cancel()
    current.stage = .adopting
    current.recordingIntent = reply.recordingIntent
    holds.retire(sourceId, sessionId: current.hold.status.sessionId)
    host?.adopt(current.boardId, reply.onPhoneClock(phoneNowMs: phoneNowMs)) { [weak self] in
      guard let self, self.run === current, current.stage == .adopting else { return }
      self.scan(current)
    }
  }

  public func boardNearby(_ boardId: String) {
    guard let run, run.stage == .scanning, run.boardId == boardId else { return }
    connect(run)
  }

  public func phoneConnected(_ boardId: String) {
    if let run, run.boardId == boardId {
      finish(run)
      complete(run)
    }
    for hold in holds.release(boardId) {
      host?.sendComplete(hold.sourceId, takeoverComplete(newRequestId(), hold.status))
    }
  }

  public func phoneSessionEnded(_ boardId: String) {
    guard let run, run.stage == .connecting, run.boardId == boardId else { return }
    finish(run)
    complete(run, failure: TakeoverFailureReason.notConnected)
  }

  @discardableResult
  public func cancel() -> String? {
    guard let run, run.holdsBoard else { return nil }
    finish(run)
    complete(run, failure: TakeoverFailureReason.cancelled)
    return run.boardId
  }

  private func requesting(_ requestId: String) -> Run? {
    guard let run, run.requestId == requestId, run.stage == .requesting else { return nil }
    return run
  }

  private func request(_ current: Run) {
    current.attempts += 1
    let sentForMs = (current.attempts - 1) * YIELD_RESEND_MS
    let delayMs = min(YIELD_RESEND_MS, YIELD_TIMEOUT_MS - sentForMs)
    current.timer = scheduler.postDelayed(delayMs) { [weak self, weak current] in
      guard let self, let current else { return }
      if sentForMs + delayMs >= YIELD_TIMEOUT_MS { self.unanswered(current) } else { self.request(current) }
    }
    let status = current.hold.status
    host?.sendYield(
      current.hold.sourceId,
      YieldRequest(requestId: current.requestId, sessionId: status.sessionId, boardId: status.boardId)
    )
  }

  private func unanswered(_ current: Run) {
    current.timer?.cancel()
    if current.watchEnded { return scan(current) }
    unansweredRun = current
    finish(current)
    host?.unanswered(current.boardId)
  }

  private func scan(_ current: Run) {
    current.stage = .scanning
    current.timer = scheduler.postDelayed(TAKEOVER_SCAN_MS) { [weak self, weak current] in
      if let current { self?.connect(current) }
    }
    if host?.startScan(current.boardId) != true { connect(current) }
  }

  private func connect(_ current: Run) {
    current.timer?.cancel()
    current.stage = .connecting
    host?.connect(current.boardId, current.recordingIntent)
    onHoldChanged(current.boardId)
  }

  private func finish(_ current: Run) {
    current.timer?.cancel()
    guard run === current else { return }
    run = nil
    onHoldChanged(current.boardId)
  }

  private func complete(_ ended: Run, failure: String? = nil) {
    host?.sendComplete(ended.hold.sourceId, takeoverComplete(ended.requestId, ended.hold.status, failure: failure))
  }

  private func takeoverComplete(
    _ requestId: String, _ status: WatchSessionStatus, failure: String? = nil
  ) -> TakeoverComplete {
    TakeoverComplete(
      requestId: requestId,
      sessionId: status.sessionId,
      boardId: status.boardId,
      success: failure == nil,
      reason: failure
    )
  }

  private func noteEnd(_ sourceId: String, _ status: WatchSessionStatus) {
    guard let run, status.state == .ended, run.hold.sourceId == sourceId,
      run.hold.status.sessionId == status.sessionId
    else { return }
    run.watchEnded = true
  }

  private func onHoldChanged(_ boardId: String) {
    host?.holdsStored(holds.current)
    publish()
    if isHeld(boardId) {
      announcedHeld.insert(boardId)
      host?.holdChanged(boardId, held: true)
    } else if announcedHeld.remove(boardId) != nil {
      host?.holdChanged(boardId, held: false)
    }
  }

  private func publish() {
    let next: WatchSession?
    if let run, run.holdsBoard {
      next = WatchSession(run.hold.status, takingOver: true)
    } else {
      let hold = selectedBoardId.flatMap { holds.holdOf($0) } ?? holds.current.last
      next = hold.map { WatchSession($0.status, takingOver: false) }
    }
    guard next != session else { return }
    session = next
    host?.sessionChanged(next)
  }
}
