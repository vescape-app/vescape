import XCTest
@testable import VescapeCore

private final class FakeLinkHost: BoardLinkHost {
  var events: [String] = []
  var progressSteps: [String] = []
  var linking: [Bool] = []
  var armedBoardId: String?
  var sessionRequest: BoardLinkSessionRequest?
  var onStarted: (() -> Void)?
  var onFailed: ((String, String) -> Void)?
  var deferStop = false
  var pendingStops: [() -> Void] = []

  func stopBoardSession(onStopped: @escaping () -> Void) {
    events.append("stop")
    if deferStop { pendingStops.append(onStopped) } else { onStopped() }
  }

  func startLinkSession(
    request: BoardLinkSessionRequest,
    onStarted: @escaping () -> Void,
    onFailed: @escaping (String, String) -> Void
  ) {
    events.append("start")
    sessionRequest = request
    self.onStarted = onStarted
    self.onFailed = onFailed
  }

  func onProbeProgress(_ progress: [String: Any?]) {
    progressSteps.append(progress["step"] as! String)
  }

  func onLinkingChanged(_ active: Bool) { linking.append(active) }

  func setPendingLinkConnect(boardId: String?) { armedBoardId = boardId }
}

private struct FakeProbeHandle: BoardProbeHandle {
  let onCancel: (String) -> Void
  func cancel(reason: String) { onCancel(reason) }
}

@MainActor
final class BoardLinkFlowTests: XCTestCase {
  private let scheduler = TestScheduler()
  private let host = FakeLinkHost()
  private var cancelledProbes: [String] = []
  private var complete: ((TransportDetection.Result) -> Void)?
  private var linked: [String: Any?]?
  private var error: (code: String, message: String)?
  private let candidate = TransportDetection.Candidate(
    transport: .can(84), hasBms: true, vescFirmwareVersion: "6.05",
    refloatVersion: "1.2.1", refloatBaseVersion: "1.2"
  )

  private lazy var flow = BoardLinkFlow(
    scheduler: scheduler,
    host: host,
    detection: { [unowned self] _, _, _, onComplete, _ in
      self.complete = onComplete
      return FakeProbeHandle { [unowned self] reason in self.cancelledProbes.append(reason) }
    },
    diagnostics: { _, _ in },
    nowMs: { [unowned self] in self.scheduler.currentTimeMs }
  )

  @discardableResult
  private func probed(probeId: String = "probe-1") -> [String: Any?] {
    var result: [String: Any?]?
    flow.probe(probeId: probeId, bleId: "AA:BB", onResult: { result = $0 }, onError: { self.error = ($0, $1) })
    complete!(TransportDetection.Result(candidates: [candidate], outcome: .resolved(candidate.transport)))
    return result!
  }

  private func finalizeLink(probeId: String = "probe-1", transport: Any? = 84) {
    flow.finalize(
      probeId: probeId, boardId: "board-1", bleId: "AA:BB", rawTransport: transport,
      onLinked: { self.linked = $0 }, onError: { self.error = ($0, $1) }
    )
  }

  func testProbeReportsResultAndHoldsLinkingGateOnlyWhileRunning() {
    let result = probed()

    XCTAssertEqual(result["outcome"] as? String, "resolved")
    XCTAssertEqual(result["transport"] as? Int, 84)
    XCTAssertEqual(host.linking, [true, false])
    XCTAssertEqual(host.events, ["stop"])
  }

  func testFinalizeLinksOnceBoardAndMotorConfigAreFreshlyPersisted() {
    probed()
    finalizeLink()
    let attemptId = host.sessionRequest!.attemptId
    host.onStarted!()
    scheduler.advance(1_000)
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: attemptId)
    scheduler.advance(500)
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .motor, attemptId: attemptId)

    XCTAssertEqual(host.sessionRequest?.refloatBaseVersion, "1.2")
    XCTAssertEqual(host.progressSteps, ["session", "config", "motor-config"])
    XCTAssertEqual(linked?["linkVersion"] as? Int, 4)
    XCTAssertEqual(linked?["refloatBaseVersion"] as? String, "1.2")
    XCTAssertEqual(host.armedBoardId, "board-1")
    XCTAssertEqual(host.events, ["stop", "start", "stop"])
    XCTAssertEqual(host.linking, [true, false, true, false])
    XCTAssertFalse(flow.isLinking)
  }

  func testConfigSavedBeforeSessionReportsStartedStillLinks() {
    probed()
    finalizeLink()
    let attemptId = host.sessionRequest!.attemptId
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .motor, attemptId: attemptId)
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: attemptId)
    XCTAssertNil(linked)

    host.onStarted!()

    XCTAssertEqual(host.progressSteps, ["session", "config", "motor-config"])
    XCTAssertEqual(host.armedBoardId, "board-1")
    XCTAssertEqual(linked?["linkVersion"] as? Int, 4)
  }

  func testConfigForAnotherBoardDoesNotAdvanceTheLink() {
    probed()
    finalizeLink()
    let attemptId = host.sessionRequest!.attemptId
    host.onStarted!()
    flow.onFreshConfigPersisted(boardId: "board-2", kind: .board, attemptId: attemptId)
    scheduler.advance(BoardLinkFlow.configTimeoutMs)

    XCTAssertEqual(error?.code, "PROBE_CONFIG_TIMEOUT")
    XCTAssertNil(host.armedBoardId)
  }

  func testLateConfigSaveFromCancelledLinkAttemptDoesNotAdvanceRetryForSameBoard() {
    probed(probeId: "probe-1")
    finalizeLink(probeId: "probe-1")
    let firstAttemptId = host.sessionRequest!.attemptId
    host.onStarted!()
    flow.cancel(probeId: "probe-1", reason: "js_cancelled")
    error = nil

    probed(probeId: "probe-2")
    finalizeLink(probeId: "probe-2")
    let secondAttemptId = host.sessionRequest!.attemptId
    XCTAssertNotEqual(firstAttemptId, secondAttemptId)
    host.onStarted!()

    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: firstAttemptId)
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .motor, attemptId: firstAttemptId)
    XCTAssertNil(linked)
    XCTAssertNil(host.armedBoardId)
    XCTAssertEqual(host.progressSteps.last, "config")

    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: secondAttemptId)
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .motor, attemptId: secondAttemptId)
    XCTAssertEqual(linked?["linkVersion"] as? Int, 4)
    XCTAssertEqual(host.armedBoardId, "board-1")
  }

  func testLateConfigSaveDuringDeferredStopOfReplacedFinalizeDoesNotAdvanceReplacement() {
    probed()
    finalizeLink()
    let firstAttemptId = host.sessionRequest!.attemptId
    host.deferStop = true
    finalizeLink()
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: firstAttemptId)
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .motor, attemptId: firstAttemptId)
    host.deferStop = false
    host.pendingStops.removeFirst()()
    error = nil

    host.onStarted!()
    XCTAssertNil(linked)
    scheduler.advance(BoardLinkFlow.configTimeoutMs)
    XCTAssertEqual(error?.code, "PROBE_CONFIG_TIMEOUT")
    XCTAssertNil(host.armedBoardId)
  }

  func testUndecodableMotorConfigLinksWithoutMotorValues() {
    probed()
    finalizeLink()
    let attemptId = host.sessionRequest!.attemptId
    host.onStarted!()
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: attemptId)
    flow.onLinkConfigUnavailable(
      boardId: "board-1", kind: .motor, attemptId: attemptId, code: "MCCONF_UNKNOWN_SIGNATURE", message: "signature 1"
    )

    XCTAssertNil(error)
    XCTAssertEqual(linked?["linkVersion"] as? Int, 4)
    XCTAssertEqual(host.armedBoardId, "board-1")
  }

  func testUndecodableBoardConfigFailsTheLinkWithoutWaitingForTheTimeout() {
    probed()
    finalizeLink()
    let attemptId = host.sessionRequest!.attemptId
    host.onStarted!()
    flow.onLinkConfigUnavailable(
      boardId: "board-1", kind: .board, attemptId: attemptId, code: "UNSUPPORTED_SCHEMA", message: "unknown type"
    )

    XCTAssertEqual(error?.code, "PROBE_CONFIG_UNSUPPORTED")
    XCTAssertNil(linked)
    XCTAssertEqual(host.events, ["stop", "start", "stop"])
    XCTAssertFalse(flow.isLinking)
  }

  func testMotorConfigTimeoutCountsFromBoardConfigSaveAndStopsSession() {
    probed()
    finalizeLink()
    let attemptId = host.sessionRequest!.attemptId
    host.onStarted!()
    scheduler.advance(25_000)
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: attemptId)
    scheduler.advance(BoardLinkFlow.motorConfigTimeoutMs - 1)
    XCTAssertNil(error)

    scheduler.advance(1)

    XCTAssertEqual(error?.code, "PROBE_MOTOR_CONFIG_TIMEOUT")
    XCTAssertEqual(host.events, ["stop", "start", "stop"])
    XCTAssertFalse(flow.isLinking)
  }

  func testSessionStartFailureEndsFinalizeAndFreesProbe() {
    probed()
    finalizeLink()
    host.onFailed!("NEEDS_LINK", "no link")

    XCTAssertEqual(error?.code, "NEEDS_LINK")
    XCTAssertEqual(error?.message, "no link")
    finalizeLink()
    XCTAssertEqual(error?.code, "PROBE_NOT_FOUND")
  }

  func testCancelDuringFinalizeStopsSessionAndDropsPendingConnect() {
    probed()
    finalizeLink()
    host.onStarted!()
    flow.cancel(probeId: "probe-1", reason: "js_cancelled")

    XCTAssertEqual(error?.code, "PROBE_CANCELLED")
    XCTAssertNil(host.armedBoardId)
    XCTAssertEqual(host.events, ["stop", "start", "stop"])
    XCTAssertEqual(scheduler.pendingCount, 0)
  }

  func testReplacingAFinalizeStartsTheNewSessionOnlyAfterTheOldOneStopped() {
    probed()
    finalizeLink()
    host.deferStop = true
    finalizeLink()

    XCTAssertEqual(host.events, ["stop", "start", "stop"])
    XCTAssertNil(error)
    host.pendingStops.removeFirst()()
    XCTAssertEqual(error?.code, "PROBE_CANCELLED")
    XCTAssertEqual(host.events, ["stop", "start", "stop", "start"])
  }

  func testCancelDuringDetectionCancelsDetectorWithReason() {
    flow.probe(probeId: "probe-1", bleId: "AA:BB", onResult: { _ in }, onError: { self.error = ($0, $1) })
    flow.cancel(probeId: nil, reason: "replaced")

    XCTAssertEqual(cancelledProbes, ["replaced"])
    XCTAssertEqual(error?.code, "PROBE_CANCELLED")
    XCTAssertEqual(host.linking, [true, false])
  }

  func testFinalizeRejectsInvalidAndUnverifiedCandidatesWithoutStartingSession() {
    probed()
    finalizeLink(transport: "bogus")
    XCTAssertEqual(error?.code, "PROBE_CANDIDATE_INVALID")
    finalizeLink(transport: "direct")
    XCTAssertEqual(error?.code, "PROBE_CANDIDATE_UNVERIFIED")
    XCTAssertEqual(host.events, ["stop"])
  }

  func testLinkSessionEndingAfterStartFailsFinalizePromptlyWithoutWaitingForConfigTimeout() {
    probed()
    finalizeLink()
    let attemptId = host.sessionRequest!.attemptId
    host.onStarted!()

    flow.onLinkSessionEnded(attemptId: attemptId, code: "BOARD_READY_TIMEOUT", message: "Board telemetry unavailable")

    XCTAssertEqual(error?.code, "BOARD_READY_TIMEOUT")
    XCTAssertEqual(error?.message, "Board telemetry unavailable")
    XCTAssertNil(host.armedBoardId)
    XCTAssertEqual(scheduler.pendingCount, 0)
    XCTAssertFalse(flow.isLinking)
    XCTAssertEqual(host.events, ["stop", "start"])
    XCTAssertEqual(host.linking, [true, false, true, false])
    error = nil
    finalizeLink()
    XCTAssertEqual(error?.code, "PROBE_NOT_FOUND")
  }

  func testLinkSessionEndingDuringMotorConfigFailsFinalizePromptlyWithoutWaitingForMotorTimeout() {
    probed()
    finalizeLink()
    let attemptId = host.sessionRequest!.attemptId
    host.onStarted!()
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: attemptId)

    flow.onLinkSessionEnded(attemptId: attemptId, code: "DISCONNECTED", message: "Board disconnected")

    XCTAssertEqual(error?.code, "DISCONNECTED")
    XCTAssertEqual(error?.message, "Board disconnected")
    XCTAssertNil(host.armedBoardId)
    XCTAssertEqual(scheduler.pendingCount, 0)
    XCTAssertFalse(flow.isLinking)
  }

  func testStaleLinkSessionEndFromCancelledAttemptDoesNotAbortRetry() {
    probed(probeId: "probe-1")
    finalizeLink(probeId: "probe-1")
    let firstAttemptId = host.sessionRequest!.attemptId
    host.onStarted!()
    flow.cancel(probeId: "probe-1", reason: "js_cancelled")
    error = nil

    probed(probeId: "probe-2")
    finalizeLink(probeId: "probe-2")
    let secondAttemptId = host.sessionRequest!.attemptId
    host.onStarted!()

    flow.onLinkSessionEnded(attemptId: firstAttemptId, code: "BOARD_READY_TIMEOUT", message: "Board telemetry unavailable")
    XCTAssertNil(error)

    flow.onFreshConfigPersisted(boardId: "board-1", kind: .board, attemptId: secondAttemptId)
    flow.onFreshConfigPersisted(boardId: "board-1", kind: .motor, attemptId: secondAttemptId)
    XCTAssertEqual(linked?["linkVersion"] as? Int, 4)
    XCTAssertEqual(host.armedBoardId, "board-1")
  }
}
