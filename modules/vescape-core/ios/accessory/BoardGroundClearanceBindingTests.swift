import XCTest

import VescapeCore

@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/accessory/BoardGroundClearanceBindingTest.kt
@MainActor
final class BoardGroundClearanceBindingTests: XCTestCase {
  private var sent: [[UInt8]] = []
  private var transport: BoardTransport? = .direct
  private var canMove = true
  private var sensorBound = false
  private var scheduler = TestScheduler()
  private var tilt: RemoteTiltController!
  private var move: BoardMoveController!
  private var arbiter: RemoteInputArbiter!

  override func setUp() {
    super.setUp()
    sent = []
    transport = .direct
    canMove = true
    scheduler = TestScheduler()
    tilt = RemoteTiltController(
      transport: { self.transport },
      send: { payload, _ in
        self.sent.append(payload)
        return true
      },
      scheduler: scheduler
    )
    move = BoardMoveController(
      transport: { self.transport },
      canMove: { self.canMove },
      generation: { .remote },
      send: { payload, _ in
        self.sent.append(payload)
        return true
      },
      scheduler: scheduler
    )
    sensorBound = false
    arbiter = RemoteInputArbiter(
      tilt: tilt,
      move: move,
      nowMs: { self.scheduler.currentTimeMs },
      sensorBound: { self.sensorBound }
    )
  }

  private func tiltPacket(_ value: Int) -> [UInt8] {
    buildRemoteTiltCommand(transport: .direct, value: value)
  }

  private func movePacket(_ input: Int) -> [UInt8] {
    buildBoardMoveCommand(transport: .direct, generation: .remote, input: input)
  }

  private func settleSensor(at target: Int, file: StaticString = #filePath, line: UInt = #line) {
    for _ in 0..<12 {
      _ = arbiter.sensorDrive(target)
      scheduler.advance(100)
    }
    XCTAssertEqual(arbiter.sensorCommand, target, file: file, line: line)
  }

  func testABoundBindingKeepsReleasingAManualTiltItDidNotCatchWhenItArmed() {
    XCTAssertTrue(arbiter.manualLock(255))
    XCTAssertEqual(arbiter.owner, .manual)
    sensorBound = true

    let binding = BoardGroundClearanceBinding(
      remoteInput: arbiter,
      boundInput: { true },
      tiltInput: { .drive(tiltInput: 1.0, valueCm: 5.0) })
    let board = BoardGroundClearanceBinding.BoardInput(commandsTrusted: true, telemetryFresh: true)

    binding.tick(board)
    XCTAssertEqual(binding.state()["release"] as? String, "manual-tilt")
    XCTAssertEqual(tilt.phase, .decaying)
    let total = tilt.decayProgress?.totalMs

    scheduler.advance(200)
    binding.tick(board)
    XCTAssertEqual(tilt.decayProgress?.totalMs, total)

    scheduler.advance(600)
    binding.tick(board)
    XCTAssertEqual(arbiter.owner, .sensor, "the binding takes the slot once the ease finishes")
    XCTAssertNil(binding.state()["release"] as? String)
  }

  func testCorrectionMapsOntoThePadsOwnScaleAndSaturates() {
    XCTAssertEqual(GroundClearance.tiltCommand(tiltInput: 0), REMOTE_TILT_CENTER)
    XCTAssertEqual(GroundClearance.tiltCommand(tiltInput: 1), 255)
    XCTAssertEqual(GroundClearance.tiltCommand(tiltInput: -1), 1)
    XCTAssertEqual(GroundClearance.tiltCommand(tiltInput: 4), 255)
    XCTAssertEqual(GroundClearance.tiltCommand(tiltInput: -4), 1)
    XCTAssertEqual(GroundClearance.tiltCommand(tiltInput: .nan), REMOTE_TILT_CENTER)
  }

  func testBoardBindingOwnsTickCancellationAndBoardReasonPrecedence() {
    var sourceReads = 0
    let binding = BoardGroundClearanceBinding(
      remoteInput: arbiter,
      boundInput: {
        sourceReads += 1
        return true
      },
      tiltInput: { .drive(tiltInput: 1, valueCm: 5) })
    let schedule = { (tick: @escaping () -> Void) -> Cancellable in
      self.scheduler.postDelayed(BoardGroundClearanceBinding.tickMs, tick)
    }

    binding.start(schedule: schedule) {
      BoardGroundClearanceBinding.BoardInput(commandsTrusted: false, telemetryFresh: false)
    }
    scheduler.advance(BoardGroundClearanceBinding.tickMs)
    XCTAssertEqual(binding.state()["release"] as? String, "board-untrusted")
    XCTAssertEqual(arbiter.owner, .none)

    binding.stop()
    let readsAfterStop = sourceReads
    binding.start(schedule: schedule) {
      BoardGroundClearanceBinding.BoardInput(commandsTrusted: true, telemetryFresh: false)
    }
    scheduler.advance(BoardGroundClearanceBinding.tickMs)
    XCTAssertEqual(binding.state()["release"] as? String, "board-stale")
    XCTAssertEqual(sourceReads, readsAfterStop + 1)

    binding.stop()
    binding.start(schedule: schedule) {
      BoardGroundClearanceBinding.BoardInput(commandsTrusted: true, telemetryFresh: true)
    }
    scheduler.advance(BoardGroundClearanceBinding.tickMs * 2)
    XCTAssertEqual(arbiter.owner, .sensor)
    binding.stop()
    XCTAssertEqual(arbiter.sensorCommand, REMOTE_TILT_CENTER)
    XCTAssertEqual(tilt.phase, .decaying)
    let finalReads = sourceReads
    scheduler.advance(BoardGroundClearanceBinding.tickMs * 2)
    XCTAssertEqual(sourceReads, finalReads, "a stopped session cannot receive its old callback")
  }
}
