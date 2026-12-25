import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/WatchHandover.kt `WATCH_UNANSWERED_MESSAGE`
let watchUnansweredMessage = "The watch did not answer. Disconnect on the watch, then connect here."

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/WatchHandover.kt `WATCH_TAKEOVER_NOTICE_KEY`
let watchTakeoverNoticeKey = "watch-takeover"

private let failureNoticeMs: Int64 = 20_000

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/WatchHandover.kt `Connects`
@MainActor
protocol WatchHandoverConnects: AnyObject {
  func startTakeoverScan(boardId: String) -> Bool
  func connectTakenOver(boardId: String, recordingIntent: StandaloneRecordingIntent)
  func watchHoldChanged(boardId: String, held: Bool)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/service/WatchHandover.kt
@MainActor
final class WatchHandover: WatchTakeoverHost {
  private unowned let controller: BoardSessionController
  private weak var connects: WatchHandoverConnects?
  private let appData: AppDataRepository
  private let messages: WatchSessionMessages
  private let store: WatchHoldStore
  private var takeover: WatchTakeover!

  init(
    controller: BoardSessionController,
    connects: WatchHandoverConnects,
    appData: AppDataRepository,
    scheduler: Scheduler,
    messages: WatchSessionMessages,
    store: WatchHoldStore,
    nowMs: @escaping () -> Int64
  ) {
    self.controller = controller
    self.connects = connects
    self.appData = appData
    self.messages = messages
    self.store = store
    takeover = WatchTakeover(scheduler: scheduler, nowMs: nowMs, host: self)
    messages.onStatus = { [weak self] sourceId, status, live in
      if live { self?.takeover.received(sourceId, status) } else { self?.takeover.replayed(sourceId, status) }
    }
    messages.onYielded = { [weak self] sourceId, reply in
      self?.takeover.replied(sourceId, reply, phoneNowMs: telemetryNowMs())
    }
  }

  var session: WatchSession? { takeover.session }
  var scanningBoardId: String? { takeover.scanningBoardId }
  var connectingBoardId: String? { takeover.connectingBoardId }
  var takingOverBoardId: String? { takeover.session.flatMap { $0.takingOver ? $0.boardId : nil } }

  func restore() { takeover.restore(store.read()) }

  func refresh() { takeover.refresh() }

  func isHeld(_ boardId: String) -> Bool { takeover.isHeld(boardId) }

  func takeOver(_ boardId: String) -> WatchTakeoverStart {
    RideNotices.shared.clear(key: watchTakeoverNoticeKey)
    return takeover.takeOver(boardId)
  }

  func reportFailure(_ message: String) {
    let nowMs = telemetryNowMs()
    RideNotices.shared.post(
      key: watchTakeoverNoticeKey,
      content: RideNoticeContent(
        severity: .warning, title: "Watch takeover failed", details: message, postedAt: nowMs,
        expiresAt: nowMs + failureNoticeMs
      ),
      revision: String(nowMs)
    )
  }

  func boardNearby(_ boardId: String) { takeover.boardNearby(boardId) }

  func phoneConnected(_ boardId: String) { takeover.phoneConnected(boardId) }

  func phoneSessionEnded(_ boardId: String) { takeover.phoneSessionEnded(boardId) }

  func cancelTakeover() { takeover.cancel() }

  func selectionRead(_ boardId: String?) { takeover.selectedBoardId = boardId }

  func boardSelected(_ boardId: String?) {
    if takingOverBoardId != boardId { takeover.cancel() }
    selectionRead(boardId)
  }

  func isLinked(_ boardId: String) -> Bool {
    controller.replayPlayback == nil && controller.linkedBoardId == boardId
  }

  func requestStatus(_ sourceId: String) { messages.requestStatus() }

  func sendYield(_ sourceId: String, _ request: YieldRequest) {
    messages.sendYield(request) { [weak self] in self?.takeover.yieldNotSent(requestId: request.requestId) }
  }

  func sendComplete(_ sourceId: String, _ message: TakeoverComplete) { messages.sendComplete(message) }

  func adopt(_ boardId: String, _ reply: YieldedReply, onAdopted: @escaping @MainActor () -> Void) {
    if let fault = reply.openFault, fault.boardId == boardId {
      storing("watch_takeover_fault") {
        let settings = try appData.getSettings()
        VescFaultCoordinator.shared.collectionEnabled = settings["vescFaultCollectionEnabled"] as? Bool ?? true
        VescFaultCoordinator.shared.adopt(fault)
      }
    }
    if let battery = reply.lastBattery {
      storing("watch_takeover_battery") {
        try appData.updateLastBattery(
          boardId: boardId, percent: battery.percent, voltage: battery.voltage, atMs: battery.at)
      }
    }
    if let odometer = reply.lastOdometer {
      storing("watch_takeover_odometer") {
        try appData.updateLastOdometer(boardId: boardId, meters: odometer.meters, atMs: odometer.at)
      }
    }
    onAdopted()
  }

  func startScan(_ boardId: String) -> Bool { connects?.startTakeoverScan(boardId: boardId) == true }

  func connect(_ boardId: String, _ recordingIntent: StandaloneRecordingIntent) {
    connects?.connectTakenOver(boardId: boardId, recordingIntent: recordingIntent)
  }

  func unanswered(_ boardId: String) { reportFailure(watchUnansweredMessage) }

  func holdChanged(_ boardId: String, held: Bool) { connects?.watchHoldChanged(boardId: boardId, held: held) }

  func holdsStored(_ holds: [WatchHold]) { store.write(holds) }

  func sessionChanged(_ session: WatchSession?) { controller.onStateChanged?() }

  private func storing(_ operation: String, _ write: () throws -> Void) {
    do { try write() } catch {
      RecordingStorageFailure.report(operation: operation, category: "write_failed", error: error)
    }
  }
}
