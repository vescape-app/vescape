import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkFlow.kt `BoardLinkConfigKind`
public enum BoardLinkConfigKind {
  case board
  case motor
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkFlow.kt `BoardLinkSessionRequest`
public struct BoardLinkSessionRequest {
  public let boardId: String
  public let bleId: String
  public let candidate: TransportDetection.Candidate
  public let refloatBaseVersion: String
  public let attemptId: Int64
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkFlow.kt `BoardProbeHandle`
public protocol BoardProbeHandle {
  func cancel(reason: String)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkFlow.kt `BoardProbeDetection`
public typealias BoardProbeDetection = (
  _ probeId: String,
  _ bleId: String,
  _ onProgress: @escaping ([String: Any?]) -> Void,
  _ onComplete: @escaping (TransportDetection.Result) -> Void,
  _ onError: @escaping (String, String) -> Void
) -> BoardProbeHandle

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkFlow.kt `BoardLinkHost`
@MainActor
public protocol BoardLinkHost: AnyObject {
  func stopBoardSession(onStopped: @escaping () -> Void)
  func startLinkSession(
    request: BoardLinkSessionRequest,
    onStarted: @escaping () -> Void,
    onFailed: @escaping (String, String) -> Void
  )
  func onProbeProgress(_ progress: [String: Any?])
  func onLinkingChanged(_ active: Bool)
  func setPendingLinkConnect(boardId: String?)
}

extension BoardTransportDetector: BoardProbeHandle {}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/connection/BoardLinkFlow.kt `BoardLinkFlow`
/// @parity /modules/vescape-core/src/index.ts `finalizeBoardLink`
@MainActor
public final class BoardLinkFlow {
  public static let configTimeoutMs: Int64 = 30_000
  public static let motorConfigTimeoutMs: Int64 = 20_000
  public static let linkPollIntervalMs = 100

  private final class ActiveProbe {
    let id: String
    let onResult: ([String: Any?]) -> Void
    let onError: (String, String) -> Void
    var detection: BoardProbeHandle?

    init(id: String, onResult: @escaping ([String: Any?]) -> Void, onError: @escaping (String, String) -> Void) {
      self.id = id
      self.onResult = onResult
      self.onError = onError
    }
  }

  private final class Finalizing {
    let attemptId: Int64
    let probeId: String
    let boardId: String
    let bleId: String
    let candidate: TransportDetection.Candidate
    let startMs: Int64
    let onLinked: ([String: Any?]) -> Void
    let onError: (String, String) -> Void
    var sessionStarted = false
    var awaitingMotorConfig = false
    var boardConfigSaved = false
    var motorConfigSettled = false
    var timeout: Cancellable?

    init(
      attemptId: Int64, probeId: String, boardId: String, bleId: String, candidate: TransportDetection.Candidate,
      startMs: Int64, onLinked: @escaping ([String: Any?]) -> Void, onError: @escaping (String, String) -> Void
    ) {
      self.attemptId = attemptId
      self.probeId = probeId
      self.boardId = boardId
      self.bleId = bleId
      self.candidate = candidate
      self.startMs = startMs
      self.onLinked = onLinked
      self.onError = onError
    }
  }

  private enum FinalizeEnd {
    case linked
    case failed(code: String, message: String)
  }

  private let scheduler: Scheduler
  private let host: BoardLinkHost
  private let detection: BoardProbeDetection
  private let diagnostics: DiagnosticsSink
  private let nowMs: () -> Int64
  private var activeProbe: ActiveProbe?
  private var finalizing: Finalizing?
  private var nextAttemptId: Int64 = 0
  private var completedProbes: [String: TransportDetection.Result] = [:]
  private var linkingReported = false

  public var isLinking: Bool { activeProbe != nil || finalizing != nil }

  public init(
    scheduler: Scheduler,
    host: BoardLinkHost,
    detection: @escaping BoardProbeDetection,
    diagnostics: @escaping DiagnosticsSink,
    nowMs: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
  ) {
    self.scheduler = scheduler
    self.host = host
    self.detection = detection
    self.diagnostics = diagnostics
    self.nowMs = nowMs
  }

  public func probe(
    probeId: String,
    bleId: String,
    onResult: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    cancel(probeId: nil, reason: "replaced")
    let active = ActiveProbe(id: probeId, onResult: onResult, onError: onError)
    activeProbe = active
    reportLinking()
    host.stopBoardSession { [weak self] in
      guard let self, self.activeProbe === active else { return }
      active.detection = self.detection(
        probeId,
        bleId,
        { [weak self] progress in
          guard let self, self.activeProbe === active else { return }
          self.host.onProbeProgress(progress)
        },
        { [weak self] result in
          guard let self, self.activeProbe === active else { return }
          self.activeProbe = nil
          self.completedProbes[probeId] = result
          self.reportLinking()
          onResult(Self.probeResultToBridge(result))
        },
        { [weak self] code, message in
          guard let self, self.activeProbe === active else { return }
          self.activeProbe = nil
          self.reportLinking()
          onError(code, message)
        }
      )
    }
  }

  public func finalize(
    probeId: String,
    boardId: String,
    bleId: String,
    rawTransport: Any?,
    onLinked: @escaping ([String: Any?]) -> Void,
    onError: @escaping (String, String) -> Void
  ) {
    guard let result = completedProbes[probeId] else {
      return onError("PROBE_NOT_FOUND", "Board Probe is no longer finalizable")
    }
    guard let transport = BoardTransport.fromBridge(rawTransport) else {
      return onError("PROBE_CANDIDATE_INVALID", "Invalid Board Transport")
    }
    guard let candidate = result.candidates.first(where: { $0.transport == transport }) else {
      return onError("PROBE_CANDIDATE_UNVERIFIED", "Candidate was not confirmed by this Board Probe")
    }
    guard let baseVersion = candidate.refloatBaseVersion, !baseVersion.isEmpty else {
      return onError("PROBE_CONFIG_IDENTITY_MISSING", "Refloat Tune Compatibility is required")
    }
    let previous = finalizing
    nextAttemptId += 1
    let attemptId = nextAttemptId
    let state = Finalizing(
      attemptId: attemptId, probeId: probeId, boardId: boardId, bleId: bleId, candidate: candidate,
      startMs: nowMs(), onLinked: onLinked, onError: onError
    )
    finalizing = state
    reportLinking()
    emitFinalizeProgress(state, step: "session")
    let request = BoardLinkSessionRequest(
      boardId: boardId, bleId: bleId, candidate: candidate, refloatBaseVersion: baseVersion, attemptId: attemptId
    )
    guard let previous else { return startLinkSession(state, request) }
    endFinalize(previous, .failed(code: "PROBE_CANCELLED", message: "Board Probe cancelled")) { [weak self] in
      guard let self, self.finalizing === state else { return }
      self.startLinkSession(state, request)
    }
  }

  private func startLinkSession(_ state: Finalizing, _ request: BoardLinkSessionRequest) {
    host.startLinkSession(
      request: request,
      onStarted: { [weak self] in
        guard let self, self.finalizing === state else { return }
        state.sessionStarted = true
        self.emitFinalizeProgress(state, step: "config")
        if state.boardConfigSaved {
          self.awaitMotorConfig(state)
        } else {
          state.timeout = self.scheduler.postDelayed(Self.configTimeoutMs) { [weak self] in
            guard let self, self.finalizing === state else { return }
            self.endFinalize(
              state, .failed(code: "PROBE_CONFIG_TIMEOUT", message: "Full Refloat config was not acquired")
            )
          }
        }
      },
      onFailed: { [weak self] code, message in
        guard let self, self.finalizing === state else { return }
        self.endFinalize(state, .failed(code: code, message: message))
      }
    )
  }

  public func onFreshConfigPersisted(boardId: String, kind: BoardLinkConfigKind, attemptId: Int64) {
    guard let state = finalizing, state.boardId == boardId, state.attemptId == attemptId else { return }
    switch kind {
    case .board:
      state.boardConfigSaved = true
      if state.sessionStarted, !state.awaitingMotorConfig { awaitMotorConfig(state) }
    case .motor:
      motorConfigSettled(state)
    }
  }

  public func onLinkConfigUnavailable(
    boardId: String, kind: BoardLinkConfigKind, attemptId: Int64, code: String, message: String
  ) {
    guard let state = finalizing, state.boardId == boardId, state.attemptId == attemptId else { return }
    switch kind {
    case .board:
      endFinalize(
        state,
        .failed(code: "PROBE_CONFIG_UNSUPPORTED", message: "Refloat config could not be decoded (\(code)): \(message)")
      )
    case .motor:
      diagnostics("board_link_motor_config_unavailable", [
        "message": "Board Link continues without VESC motor config", "probe_id": state.probeId,
        "code": code, "detail": message,
      ])
      motorConfigSettled(state)
    }
  }

  private func motorConfigSettled(_ state: Finalizing) {
    state.motorConfigSettled = true
    if state.awaitingMotorConfig { endFinalize(state, .linked) }
  }

  public func onLinkSessionEnded(attemptId: Int64, code: String, message: String) {
    guard let state = finalizing, state.attemptId == attemptId else { return }
    endFinalize(state, .failed(code: code, message: message), stopSession: false)
  }

  public func cancel(probeId: String?, reason: String) {
    host.setPendingLinkConnect(boardId: nil)
    if let probeId { completedProbes.removeValue(forKey: probeId) }
    if let active = activeProbe, probeId == nil || active.id == probeId {
      activeProbe = nil
      active.detection?.cancel(reason: reason)
      reportLinking()
      active.onError("PROBE_CANCELLED", "Board Probe cancelled")
    }
    if let state = finalizing, probeId == nil || state.probeId == probeId {
      endFinalize(state, .failed(code: "PROBE_CANCELLED", message: "Board Probe cancelled"))
    }
  }

  private func awaitMotorConfig(_ state: Finalizing) {
    state.awaitingMotorConfig = true
    state.timeout?.cancel()
    state.timeout = nil
    emitFinalizeProgress(state, step: "motor-config")
    if state.motorConfigSettled {
      endFinalize(state, .linked)
      return
    }
    state.timeout = scheduler.postDelayed(Self.motorConfigTimeoutMs) { [weak self] in
      guard let self, self.finalizing === state else { return }
      self.endFinalize(
        state,
        .failed(
          code: "PROBE_MOTOR_CONFIG_TIMEOUT",
          message: "VESC motor config was not acquired"
        )
      )
    }
  }

  private func endFinalize(
    _ state: Finalizing,
    _ end: FinalizeEnd,
    stopSession: Bool = true,
    then: @escaping () -> Void = {}
  ) {
    if finalizing === state { finalizing = nil }
    state.timeout?.cancel()
    state.timeout = nil
    completedProbes.removeValue(forKey: state.probeId)
    let elapsedMs = nowMs() - state.startMs
    switch end {
    case .linked:
      host.setPendingLinkConnect(boardId: state.boardId)
      diagnostics("board_link_finalized", [
        "message": "Board Link finalized", "probe_id": state.probeId, "elapsed_ms": elapsedMs,
      ])
    case .failed(let code, _):
      diagnostics("board_link_finalize_failed", [
        "message": "Board Link finalize failed", "probe_id": state.probeId, "code": code,
        "elapsed_ms": elapsedMs,
      ])
    }
    let finish = { [weak self] in
      self?.reportLinking()
      switch end {
      case .linked: state.onLinked(Self.linkToBridge(state))
      case .failed(let code, let message): state.onError(code, message)
      }
      then()
    }
    if stopSession { host.stopBoardSession(onStopped: finish) } else { finish() }
  }

  private func emitFinalizeProgress(_ state: Finalizing, step: String) {
    host.onProbeProgress([
      "probeId": state.probeId,
      "step": step,
      "elapsedMs": nowMs() - state.startMs,
      "transport": state.candidate.transport.bridgeValue,
    ])
  }

  private func reportLinking() {
    let linking = isLinking
    guard linking != linkingReported else { return }
    linkingReported = linking
    host.onLinkingChanged(linking)
  }

  public static func detector(
    scheduler: Scheduler,
    openTransport: @escaping (_ bleId: String, SessionTransportListener, Scheduler) -> SessionTransport,
    diagnostics: @escaping DiagnosticsSink
  ) -> BoardProbeDetection {
    { probeId, bleId, onProgress, onComplete, onError in
      let detector = BoardTransportDetector(
        probeId: probeId,
        bleId: bleId,
        openTransport: { listener, scheduler in openTransport(bleId, listener, scheduler) },
        diagnostics: diagnostics,
        onProgress: onProgress,
        onComplete: onComplete,
        onError: onError,
        scheduler: scheduler
      )
      detector.start()
      return detector
    }
  }

  private static func probeResultToBridge(_ result: TransportDetection.Result) -> [String: Any?] {
    let outcome: String
    switch result.outcome {
    case .resolved: outcome = "resolved"
    case .needsPick: outcome = "needs-pick"
    case .none: outcome = "none"
    }
    return [
      "outcome": outcome,
      "transport": result.resolvedTransport?.bridgeValue,
      "candidates": result.candidates.map { candidate in
        [
          "transport": candidate.transport.bridgeValue,
          "hasBms": candidate.hasBms,
          "vescFirmwareVersion": candidate.vescFirmwareVersion,
          "refloatVersion": candidate.refloatVersion,
          "refloatBaseVersion": candidate.refloatBaseVersion,
          "controllerId": candidate.controllerId,
        ] as [String: Any?]
      },
    ]
  }

  private static func linkToBridge(_ state: Finalizing) -> [String: Any?] {
    [
      "linkVersion": LinkIdentity.currentLinkVersion,
      "bleId": state.bleId,
      "transport": state.candidate.transport.bridgeValue,
      "hasBms": state.candidate.hasBms,
      "vescFirmwareVersion": state.candidate.vescFirmwareVersion,
      "refloatVersion": state.candidate.refloatVersion,
      "refloatBaseVersion": state.candidate.refloatBaseVersion,
      "controllerId": state.candidate.controllerId,
    ]
  }
}
