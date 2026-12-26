import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/power/BoardPowerOffCoordinatorTest.kt
@MainActor
final class BoardPowerOffCoordinatorTests: XCTestCase {
  func testBuildShutdownCommandFramesDirectAndCanWithZeroForceAndRestart() {
    XCTAssertEqual(
      buildShutdownCommand(transport: .direct),
      [UInt8(COMM_SHUTDOWN), 0, 0]
    )
    XCTAssertEqual(
      buildShutdownCommand(transport: .can(98)),
      [UInt8(COMM_FORWARD_CAN), 98, UInt8(COMM_SHUTDOWN), 0, 0]
    )
  }

  func testSupportsBoardPowerOffChecksFirmwareVersionAndHardwareAllowlist() {
    let supported = [
      "FW 6.05 · Thor300",
      "FW 6.05 · Thor 301",
      "FW 6.05 · Thor_400",
      "FW 7.00 · Lightning400",
      "FW 7.00 · Z500",
      "FW 6.05 · UBOX_V2_100",
      "FW 6.05 · UBOX_SINGLE_100",
      "FW 6.05 · UBOX_SINGLE_80",
      "FW 6.05 · UBOX_SINGLE_85_200",
      "FW 7.00 · UBOX_SINGLE_75",
      "FW 7.00 · UBOX_126_100",
      "FW 6.05 · Little_FOCer_V4",
      "FW 6.05 · 60",
      "FW 6.05 · 60_MK6",
      "FW 6.05 · 60_75",
      "FW 6.05 · 60_100",
      "FW 6.05 · 75_300_MKIV",
      "FW 6.05 · 100_250_MKIII",
      "FW 6.05 · HD60",
      "FW 6.05 · HD75",
      "FW 6.05 · STR500",
      "FW 6.05 · EDU",
      "FW 6.05 · Stormcore_60D",
      "FW 6.05 · Stormcore_100D",
      "FW 6.05 · Stormcore_100S",
      "FW 6.05 · MKSESC_75_100_V2",
      "FW 6.05 · MKSESC_75_200_V2",
      "FW 6.05 · MKSESC_84_100_HP",
      "FW 6.05 · MKSESC_84_200_HP",
      "FW 6.05 · MKSESC_100_300_HP",
      "FW 6.05 · Classic+",
      "FW 6.05 · Duet XS",
      "FW 6.05 · Maxim+",
      "FW 7.00 · Maximp_120",
      "FW 6.05 · Minim",
      "FW 6.05 · Pronto",
      "FW 6.05 · STR365",
      "FW 6.05 · Luna_M600",
      "FW 6.05 · ENNOID_150V_mk8",
      "FW 6.05 · GO-FOC_DV6_Pro",
      "FW 6.05 · G300",
      "FW 6.05 · JetFleet_F6",
      "FW 6.05 · BMESC_BM60",
      "FW 6.05 · BM75",
      "FW 6.05 · mbot",
      "FW 6.05 · Unity",
      "FW 8.00 · Thor300 · Refloat",
    ]
    for fw in supported {
      XCTAssertTrue(supportsBoardPowerOff(fw), "Expected supported: \(fw)")
    }

    let unsupported: [String?] = [
      nil,
      "",
      "FW 6.02 · Thor300",
      "FW 6.04 · 60",
      "FW 5.03 · Stormcore_100D",
      "FW 6.05",
      "FW 6.05 · UBOX_SINGLE_75",
      "FW 6.06 · Maximp_120",
      "FW 6.05 · 75_100_V2",
      "FW 6.05 · Little_FOCer_V3",
      "FW 6.05 · Little_FOCer_V3_1",
      "FW 6.05 · ADV500",
      "FW 6.05 · Floatwheel_ADV",
      "FW 6.05 · Cheap_FOCer_2",
      "FW 6.05 · VESC Express",
    ]
    for fw in unsupported {
      XCTAssertFalse(supportsBoardPowerOff(fw), "Expected unsupported: \(fw ?? "nil")")
    }
  }

  func testRequestPowerOffEnforcesGatesAndConfirmsOnLinkDrop() {
    let scheduler = TestScheduler()
    let coordinator = BoardPowerOffCoordinator(scheduler: scheduler)
    let now: Int64 = 10_000
    let idle = BoardRideState(state: 0, switchState: 0, receivedAtMs: now)
    var outcomes: [BoardPowerOffOutcome] = []
    var sent: [[UInt8]] = []

    func request(
      phase: BoardPhase = .connected,
      firmwareVersion: String? = "FW 6.05 · Thor300",
      commandsTrusted: Bool = true,
      transport: BoardTransport? = .direct,
      configWriteInFlight: Bool = false,
      rideState: BoardRideState? = idle,
      erpm: Int? = 0,
      sendResult: Bool = true
    ) {
      coordinator.requestPowerOff(
        phase: phase,
        firmwareVersion: firmwareVersion,
        commandsTrusted: commandsTrusted,
        transport: transport,
        configWriteInFlight: configWriteInFlight,
        rideState: rideState,
        erpm: erpm,
        nowMs: now,
        send: { sent.append($0); return sendResult },
        onComplete: { outcomes.append($0) }
      )
    }

    request(phase: .idle)
    XCTAssertEqual(outcomes.popLast(), .notConnected)

    request(firmwareVersion: "FW 6.05 · ADV500")
    XCTAssertEqual(outcomes.popLast(), .notSupported)

    request(commandsTrusted: false)
    XCTAssertEqual(outcomes.popLast(), .notTrusted)

    request(configWriteInFlight: true)
    XCTAssertEqual(outcomes.popLast(), .busy)

    request(rideState: nil)
    XCTAssertEqual(outcomes.popLast(), .notIdle)

    request(rideState: BoardRideState(state: 0, switchState: 0, receivedAtMs: now - BoardSessionEngine.telemetryStaleMs - 1))
    XCTAssertEqual(outcomes.popLast(), .notIdle)

    request(rideState: BoardRideState(state: 1, switchState: 0, receivedAtMs: now))
    XCTAssertEqual(outcomes.popLast(), .notIdle)

    request(rideState: BoardRideState(state: 0, switchState: 0x08, receivedAtMs: now))
    XCTAssertEqual(outcomes.popLast(), .notIdle)

    request(erpm: nil)
    XCTAssertEqual(outcomes.popLast(), .notIdle)

    request(erpm: 101)
    XCTAssertEqual(outcomes.popLast(), .notIdle)

    request(erpm: -101)
    XCTAssertEqual(outcomes.popLast(), .notIdle)

    request(sendResult: false)
    XCTAssertEqual(outcomes.popLast(), .sendFailed)
    XCTAssertEqual(sent.count, 1)
    sent.removeAll()

    request(transport: .can(98), erpm: -100)
    XCTAssertTrue(coordinator.isPending)
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(sent[0], [UInt8(COMM_FORWARD_CAN), 98, UInt8(COMM_SHUTDOWN), 0, 0])

    request()
    XCTAssertEqual(outcomes.popLast(), .busy)

    XCTAssertTrue(coordinator.consumeExpectedDisconnect())
    XCTAssertFalse(coordinator.isPending)
    XCTAssertEqual(outcomes, [.poweredOff])

    scheduler.advance(powerOffConfirmTimeoutMs + 1_000)
    XCTAssertEqual(outcomes, [.poweredOff])
  }

  func testRequestPowerOffReportsDidNotPowerOffWhenLinkStaysUpAndSupportsCancel() {
    let scheduler = TestScheduler()
    let coordinator = BoardPowerOffCoordinator(scheduler: scheduler)
    let idle = BoardRideState(state: 0, switchState: 0, receivedAtMs: 1_000)
    var outcomes: [BoardPowerOffOutcome] = []

    coordinator.requestPowerOff(
      phase: .connected,
      firmwareVersion: "FW 6.05 · Thor300",
      commandsTrusted: true,
      transport: .direct,
      configWriteInFlight: false,
      rideState: idle,
      erpm: 100,
      nowMs: 1_000,
      send: { _ in true },
      onComplete: { outcomes.append($0) }
    )
    XCTAssertTrue(coordinator.isPending)

    scheduler.advance(powerOffConfirmTimeoutMs)
    XCTAssertFalse(coordinator.isPending)
    XCTAssertEqual(outcomes, [.didNotPowerOff])
    XCTAssertFalse(coordinator.consumeExpectedDisconnect())

    coordinator.requestPowerOff(
      phase: .connected,
      firmwareVersion: "FW 6.05 · Thor300",
      commandsTrusted: true,
      transport: .direct,
      configWriteInFlight: false,
      rideState: idle,
      erpm: 0,
      nowMs: 1_000,
      send: { _ in true },
      onComplete: { outcomes.append($0) }
    )
    XCTAssertTrue(coordinator.isPending)
    coordinator.cancel()
    XCTAssertFalse(coordinator.isPending)
    XCTAssertEqual(outcomes, [.didNotPowerOff, .notConnected])

    scheduler.advance(powerOffConfirmTimeoutMs + 1_000)
    XCTAssertEqual(outcomes.count, 2)
  }
}
