import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/faults/VescFaultSessionCoordinatorTest.kt
@MainActor
final class VescFaultSessionCoordinatorTests: XCTestCase {
  func testThrottlesRepeatedFaultAndNormalObservationsPerInterval() {
    let now: Int64 = 10_000
    let coordinator = VescFaultSessionCoordinator(scheduler: TestScheduler(), nowMs: { now })

    XCTAssertTrue(coordinator.shouldDispatchFault(code: 5, atMs: now))
    XCTAssertFalse(coordinator.shouldDispatchFault(code: 5, atMs: now + 999))
    XCTAssertTrue(coordinator.shouldDispatchFault(code: 5, atMs: now + 1_000))
    XCTAssertTrue(coordinator.shouldDispatchFault(code: 7, atMs: now + 1_001))

    XCTAssertTrue(coordinator.shouldDispatchNormal(atMs: now + 1_002))
    XCTAssertFalse(coordinator.shouldDispatchNormal(atMs: now + 1_500))
    XCTAssertTrue(coordinator.shouldDispatchNormal(atMs: now + 2_002))

    coordinator.resetObservation()
    XCTAssertTrue(coordinator.shouldDispatchNormal(atMs: now + 2_003))
  }

  func testEnforcesPreflightGuardsBeforeSendingFaultLogCommand() {
    let scheduler = TestScheduler()
    let now: Int64 = 5_000
    let session = BoardSession(id: 1)
    let coordinator = VescFaultSessionCoordinator(scheduler: scheduler, nowMs: { now })

    func attempt(
      boardId: String = "b1",
      phase: BoardPhase = .connected,
      activeBoardId: String? = "b1",
      linkIntegrity: LinkIntegrity = .trusted,
      lastTelemetryAtMs: Int64? = 4_500,
      speedKmh: Double? = 0.0,
      transport: BoardTransport? = .direct
    ) -> String? {
      var errorCode: String?
      coordinator.readFaultLog(
        boardId: boardId,
        phase: phase,
        activeBoardId: activeBoardId,
        linkIntegrity: linkIntegrity,
        lastTelemetryAtMs: lastTelemetryAtMs,
        speedKmh: speedKmh,
        session: session,
        transport: transport,
        isCurrentSession: { $0.isActive },
        sendPayload: { _, _ in },
        onSuccess: { _ in },
        onError: { code, _ in errorCode = code }
      )
      return errorCode
    }

    XCTAssertEqual(attempt(phase: .idle), "VESC_FAULT_LOG_BOARD_NOT_CONNECTED")
    XCTAssertEqual(attempt(activeBoardId: "b2"), "VESC_FAULT_LOG_BOARD_NOT_CONNECTED")
    XCTAssertEqual(attempt(linkIntegrity: .unknown), "VESC_FAULT_LOG_LINK_NOT_TRUSTED")
    XCTAssertEqual(attempt(speedKmh: 1.5), "VESC_FAULT_LOG_BOARD_MOVING")
    XCTAssertEqual(attempt(lastTelemetryAtMs: 1_000), "VESC_FAULT_LOG_BOARD_MOVING")
    XCTAssertEqual(attempt(speedKmh: .nan), "VESC_FAULT_LOG_BOARD_MOVING")
  }

  func testReadsChunksAcrossTicksRejectsConcurrentBusyReadsAndSupportsCancel() {
    let scheduler = TestScheduler()
    var now: Int64 = 1_000
    let session = BoardSession(id: 1)
    let coordinator = VescFaultSessionCoordinator(scheduler: scheduler, nowMs: { now })
    var sentPayloads = 0
    var result: String?
    var busyCode: String?

    coordinator.readFaultLog(
      boardId: "b1",
      phase: .connected,
      activeBoardId: "b1",
      linkIntegrity: .trusted,
      lastTelemetryAtMs: 900,
      speedKmh: 0.5,
      session: session,
      transport: .direct,
      isCurrentSession: { $0.isActive },
      sendPayload: { _, _ in sentPayloads += 1 },
      onSuccess: { result = $0 },
      onError: { _, _ in XCTFail("unexpected") }
    )
    XCTAssertEqual(sentPayloads, 1)
    XCTAssertTrue(coordinator.isReadingFaultLog)

    coordinator.readFaultLog(
      boardId: "b1",
      phase: .connected,
      activeBoardId: "b1",
      linkIntegrity: .trusted,
      lastTelemetryAtMs: 900,
      speedKmh: 0.0,
      session: session,
      transport: .direct,
      isCurrentSession: { $0.isActive },
      sendPayload: { _, _ in sentPayloads += 1 },
      onSuccess: { _ in },
      onError: { code, _ in busyCode = code }
    )
    XCTAssertEqual(busyCode, "VESC_FAULT_LOG_BUSY")

    now = 1_100
    coordinator.onPrintPayload(Array("FAULT_CODE_NONE\n".utf8), atMs: now)
    now = 1_600
    scheduler.advance(VescFaultLogReader.tickMs)

    XCTAssertEqual(result, "FAULT_CODE_NONE\n")
    XCTAssertFalse(coordinator.isReadingFaultLog)

    var cancelCode: String?
    coordinator.readFaultLog(
      boardId: "b1",
      phase: .connected,
      activeBoardId: "b1",
      linkIntegrity: .trusted,
      lastTelemetryAtMs: 1_500,
      speedKmh: 0.0,
      session: session,
      transport: .direct,
      isCurrentSession: { $0.isActive },
      sendPayload: { _, _ in },
      onSuccess: { _ in },
      onError: { code, _ in cancelCode = code }
    )
    coordinator.cancelRead()
    XCTAssertEqual(cancelCode, "VESC_FAULT_LOG_DISCONNECTED")
    XCTAssertFalse(coordinator.isReadingFaultLog)
  }
}
