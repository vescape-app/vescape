import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardLinking.kt `ServiceBoardLinkHost`
@MainActor
private final class ControllerBoardLinkHost: BoardLinkHost {
  private let controller: BoardSessionController
  private let onProgress: ([String: Any?]) -> Void

  init(controller: BoardSessionController, onProgress: @escaping ([String: Any?]) -> Void) {
    self.controller = controller
    self.onProgress = onProgress
  }

  func stopBoardSession(onStopped: @escaping () -> Void) {
    controller.connects.stop(byRider: false)
    onStopped()
  }

  func startLinkSession(
    request: BoardLinkSessionRequest,
    onStarted: @escaping () -> Void,
    onFailed: @escaping (String, String) -> Void
  ) {
    let candidate = request.candidate
    controller.connects.startLinkSession(
      config: BoardConnectConfig(
        appBoardId: request.boardId, bleId: request.bleId, name: "Board Probe", transport: candidate.transport,
        linkVersion: LinkIdentity.currentLinkVersion, hasBms: candidate.hasBms,
        vescFirmwareVersion: candidate.vescFirmwareVersion,
        refloatVersion: candidate.refloatVersion, refloatBaseVersion: request.refloatBaseVersion,
        pollIntervalMs: BoardLinkFlow.linkPollIntervalMs, batteryConfig: nil, liveHistoryLimitMinutes: 5,
        autoReconnect: false, linkAttemptId: request.attemptId, controllerId: candidate.controllerId
      ),
      onSuccess: onStarted,
      onError: onFailed
    )
  }

  func onProbeProgress(_ progress: [String: Any?]) { onProgress(progress) }

  func onLinkingChanged(_ active: Bool) { controller.connects.linkingChanged(active: active) }

  func setPendingLinkConnect(boardId: String?) {
    if let boardId { return PendingLinkConnect.arm(boardId: boardId) }
    PendingLinkConnect.clear()
    controller.connects.launch()
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/BoardLinking.kt `createBoardLinkFlow`
@MainActor
func createBoardLinkFlow(
  controller: BoardSessionController,
  scheduler: Scheduler,
  onProgress: @escaping ([String: Any?]) -> Void
) -> BoardLinkFlow {
  let diagnostics: DiagnosticsSink = { name, props in
    DiagnosticsRecorder.shared.record(eventName: name, properties: props)
  }
  let flow = BoardLinkFlow(
    scheduler: scheduler,
    host: ControllerBoardLinkHost(controller: controller, onProgress: onProgress),
    detection: BoardLinkFlow.detector(
      scheduler: scheduler,
      openTransport: { bleId, listener, scheduler in
        if isVirtualBoardId(bleId), let transport = VirtualBoards.create(
          deviceId: bleId, listener: listener, scheduler: scheduler, onLocation: { _ in }
        ) {
          return transport
        }
        return VescGattClient(listener: listener, scheduler: scheduler)
      },
      diagnostics: diagnostics
    ),
    diagnostics: diagnostics
  )
  controller.onFreshConfigPersisted = { [weak flow] boardId, kind, attemptId in
    flow?.onFreshConfigPersisted(boardId: boardId, kind: kind, attemptId: attemptId)
  }
  controller.onLinkConfigUnavailable = { [weak flow] boardId, kind, attemptId, code, message in
    flow?.onLinkConfigUnavailable(boardId: boardId, kind: kind, attemptId: attemptId, code: code, message: message)
  }
  controller.onLinkSessionEnded = { [weak flow] attemptId, code, message in
    flow?.onLinkSessionEnded(attemptId: attemptId, code: code, message: message)
  }
  return flow
}
