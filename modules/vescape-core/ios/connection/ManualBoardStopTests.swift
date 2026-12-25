import VescapeCore
import GRDB
import XCTest
@testable import VescapeNative

final class ManualBoardStopTests: XCTestCase {
  @MainActor
  func testWidgetStopAcrossConnectionPhasesIgnoresLateCallbacks() async throws {
    let queue = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(queue)
    let appData = AppDataRepository.forTesting(dbWriter: queue)
    let boardId = "widget-stop-board"
    try appData.upsertBoard(["id": boardId, "name": "Stop test"])
    try appData.updateSetting("connectionSoundsEnabled", rawValue: false)
    let config = BoardConnectConfig(
      appBoardId: boardId, bleId: UUID().uuidString, name: "Stop test", transport: .direct,
      linkVersion: 4, hasBms: false, vescFirmwareVersion: nil, refloatVersion: nil,
      refloatBaseVersion: nil, pollIntervalMs: 100, batteryConfig: nil, liveHistoryLimitMinutes: 5
    )
    defer {
      SessionResumeStore.shared.clear()
      ManualBoardStop.clearAutoStartSuppression()
    }
    for phase: BoardPhase in [.connecting, .discovering, .subscribing, .waitingForTelemetry, .rescanning, .reconnecting] {
      let scheduler = TestScheduler()
      let controller = BoardSessionController(appData: appData, scheduler: scheduler, makeGatt: {
        VescGattClient(listener: $0, scanListener: $0, scheduler: $1)
      })
      controller.connect(config: config)
      switch phase {
      case .discovering: controller.onTransportConnected()
      case .subscribing: controller.onTransportSubscribing()
      case .waitingForTelemetry: controller.onTransportReady()
      case .rescanning, .reconnecting:
        controller.onTransportDisconnected(intentional: false, status: nil, message: "Board unavailable")
        if phase == .reconnecting { scheduler.advance(Int64(ReconnectPolicy.rescanWindowMs)) }
      default: break
      }
      XCTAssertEqual(controller.phase, phase)

      let stopped = await BoardSessionCommands.stopRide(controller: controller)
      XCTAssertTrue(stopped, "Stop rejected in \(phase)")
      XCTAssertEqual(controller.phase, .idle)
      XCTAssertNil(controller.connectedBoardId)
      XCTAssertNil(SessionResumeStore.shared.pending)
      XCTAssertTrue(ManualBoardStop.isAutoStartSuppressed(boardId: boardId))
      controller.onTransportConnected()
      controller.onTransportReady()
      controller.onTransportDisconnected(intentional: false, status: nil, message: "Late callback")
      scheduler.advance(60_000)
      XCTAssertEqual(controller.phase, .idle, "Stopped \(phase) session restarted")
    }
  }

  @MainActor
  func testWidgetStopCancelsPendingRestoration() async {
    let scheduler = TestScheduler()
    let controller = BoardSessionController(scheduler: scheduler, makeGatt: {
      VescGattClient(listener: $0, scanListener: $0, scheduler: $1)
    })
    let boardId = "widget-stop-restoring"
    SessionResumeStore.shared.save(
      appBoardId: boardId, bleId: UUID().uuidString, recordingActive: false
    )
    defer {
      SessionResumeStore.shared.clear()
      ManualBoardStop.clearAutoStartSuppression()
    }
    controller.prepareForLaunch()

    let stopped = await BoardSessionCommands.stopRide(controller: controller)
    XCTAssertTrue(stopped)
    XCTAssertNil(SessionResumeStore.shared.pending)
    XCTAssertTrue(ManualBoardStop.isAutoStartSuppressed(boardId: boardId))
    XCTAssertEqual(scheduler.pendingCount, 0)
    controller.onGattRestored(peripheralIds: [])
    XCTAssertEqual(controller.phase, .idle)
    let stoppedAgain = await BoardSessionCommands.stopRide(controller: controller)
    XCTAssertFalse(stoppedAgain)
  }

  @MainActor
  func testStopCancelsConnectWaitingForBluetooth() {
    let listener = StopTestGattListener()
    let client = VescGattClient(listener: listener, scanListener: listener)
    let target = UUID()
    client.connect(deviceId: target.uuidString)
    XCTAssertEqual(client.pendingConnectId, target)
    client.disconnect()
    XCTAssertNil(client.pendingConnectId, "Stop must cancel the connect deferred until Bluetooth powers on")
    let nextTarget = UUID()
    client.connect(deviceId: nextTarget.uuidString)
    XCTAssertEqual(client.pendingConnectId, nextTarget)
    client.disconnect()
    XCTAssertNil(client.pendingConnectId)
  }
}

private final class StopTestGattListener: SessionTransportListener, BleScanListener {
  func onDeviceDiscovered(id: String, name: String, rssi: Int, serviceUUIDs: [String]) {}
  func onScanBlocked(_ block: ScanBlock) {}
  func onTransportConnected() {}
  func onTransportSubscribing() {}
  func onTransportReady() {}
  func onTransportDisconnected(intentional: Bool, status: Int?, message: String?) {}
  func onTransportFailure(code: String, message: String) {}
  func onTransportBytes(_ chunk: [UInt8]) {}
  func onGattRestored(peripheralIds: [String]) {}
}
