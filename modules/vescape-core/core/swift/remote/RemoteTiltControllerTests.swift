import XCTest

@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/remote/RemoteTiltControllerTest.kt
@MainActor
final class RemoteTiltControllerTests: XCTestCase {
  private var sent: [[UInt8]] = []
  private var urgentSent: [[UInt8]] = []
  private var transport: BoardTransport? = .direct
  private var speedKmh: Double? = 0
  private var scheduler = TestScheduler()

  override func setUp() {
    super.setUp()
    sent = []
    urgentSent = []
    transport = .direct
    speedKmh = 0
    scheduler = TestScheduler()
  }

  private func makeController() -> RemoteTiltController {
    RemoteTiltController(
      transport: { self.transport },
      send: { payload, urgent in
        self.sent.append(payload)
        if urgent { self.urgentSent.append(payload) }
        return true
      },
      speedKmh: { self.speedKmh },
      scheduler: scheduler
    )
  }

  private func tilt(_ value: Int) -> [UInt8] {
    buildRemoteTiltCommand(transport: .direct, value: value)
  }

  private func decayValue(from: Int, steps: Int, tick: Int) -> Int {
    if tick >= steps { return REMOTE_TILT_CENTER }
    let progress = Double(tick) / Double(steps)
    return Int((Double(from) + Double(REMOTE_TILT_CENTER - from) * progress).rounded())
  }

  func testHoldSendsImmediatelyThenRepeatsLatestValue() {
    let controller = makeController()

    XCTAssertTrue(controller.hold(200))
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(sent[0], tilt(200))

    scheduler.advance(100)
    XCTAssertEqual(sent.count, 2)
    XCTAssertEqual(sent[1], tilt(200))
  }

  func testRapidHoldUpdatesCoalesceToLatestWithoutFloodingWrites() {
    let controller = makeController()

    controller.hold(140)
    controller.hold(160)
    controller.hold(200)
    XCTAssertEqual(sent.count, 1)

    scheduler.advance(100)
    XCTAssertEqual(sent.count, 2)
    XCTAssertEqual(sent[1], tilt(200))
  }

  func testReleaseEasesLinearlyToNeutralThenStops() {
    let controller = makeController()
    let from = 255
    let steps = 4

    XCTAssertTrue(controller.release(from, durationMs: 400))
    XCTAssertEqual(sent[0], tilt(from))

    scheduler.advance(400)
    XCTAssertEqual(sent[1], tilt(decayValue(from: from, steps: steps, tick: 1)))
    XCTAssertEqual(sent.last, tilt(REMOTE_TILT_CENTER))
    XCTAssertEqual(sent.count, 5)

    scheduler.advance(200)
    XCTAssertEqual(sent.count, 5)
  }

  func testHoldThenReleaseEasesFromHeldValue() {
    let controller = makeController()
    controller.hold(255)
    XCTAssertEqual(sent.count, 1)

    controller.release(255, durationMs: 400)
    XCTAssertEqual(sent.count, 1)

    scheduler.advance(400)
    XCTAssertEqual(sent.last, tilt(REMOTE_TILT_CENTER))
  }

  func testReleaseWithSubTickDurationSnapsToNeutral() {
    let controller = makeController()
    controller.hold(200)
    sent.removeAll()

    XCTAssertTrue(controller.release(200, durationMs: 50))
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(sent[0], tilt(REMOTE_TILT_CENTER))

    scheduler.advance(200)
    XCTAssertEqual(sent.count, 1)
  }

  func testDistanceReturnFollowsMetresRiddenAndWaitsWhileStoppedOrStale() {
    let controller = makeController()
    XCTAssertTrue(controller.releaseOverDistance(255, distanceM: 10, delayMs: 200))
    XCTAssertEqual(controller.phase, .decaying)
    XCTAssertEqual(
      controller.distanceProgress, RemoteTiltDistanceProgress(delayMs: 200, travelledM: 0, totalM: 10))

    speedKmh = 36
    scheduler.advance(200)
    XCTAssertEqual(controller.currentValue, 255)

    scheduler.advance(300)
    XCTAssertEqual(controller.distanceProgress?.travelledM ?? 0, 3, accuracy: 1e-9)
    XCTAssertEqual(controller.currentValue, decayValue(from: 255, steps: 10, tick: 3))

    for paused in [0, nil] as [Double?] {
      speedKmh = paused
      scheduler.advance(5_000)
      XCTAssertEqual(controller.currentValue, decayValue(from: 255, steps: 10, tick: 3))
      XCTAssertEqual(sent.last, tilt(decayValue(from: 255, steps: 10, tick: 3)))
    }

    speedKmh = -36
    scheduler.advance(800)
    XCTAssertEqual(controller.phase, .idle)
    XCTAssertNil(controller.distanceProgress)
    XCTAssertEqual(sent.last, tilt(REMOTE_TILT_CENTER))
  }

  func testCancelReplacesADistanceReturnWithATimedOneWhileStopped() {
    let controller = makeController()
    controller.releaseOverDistance(255, distanceM: 100)
    scheduler.advance(1_000)

    XCTAssertTrue(controller.cancel())
    XCTAssertNil(controller.distanceProgress)
    scheduler.advance(600)
    XCTAssertEqual(controller.phase, .idle)
  }

  func testDistanceReturnBelowAMetreSnapsToNeutral() {
    let controller = makeController()
    controller.hold(200)

    controller.releaseOverDistance(200, distanceM: 0.5)
    XCTAssertEqual(controller.phase, .idle)
    XCTAssertEqual(sent.last, tilt(REMOTE_TILT_CENTER))
  }

  func testStopSnapsToNeutralAndCancelsRepeat() {
    let controller = makeController()
    controller.hold(200)
    sent.removeAll()

    XCTAssertTrue(controller.stop())
    XCTAssertEqual(sent.count, 1)
    XCTAssertEqual(sent[0], tilt(REMOTE_TILT_CENTER))
    XCTAssertEqual(urgentSent, [tilt(REMOTE_TILT_CENTER)])

    scheduler.advance(200)
    XCTAssertEqual(sent.count, 1)
  }

  func testCancelEasesLockedTiltBackToNeutralInsteadOfSnapping() {
    let controller = makeController()
    controller.lock(255)
    sent.removeAll()

    XCTAssertTrue(controller.cancel())
    XCTAssertTrue(sent.isEmpty)
    XCTAssertEqual(controller.phase, .decaying)
    XCTAssertEqual(controller.decayProgress?.totalMs, 600)

    scheduler.advance(100)
    XCTAssertTrue(((REMOTE_TILT_CENTER + 1)..<255).contains(controller.currentValue))

    scheduler.advance(500)
    XCTAssertEqual(sent.last, tilt(REMOTE_TILT_CENTER))
    XCTAssertEqual(controller.currentValue, REMOTE_TILT_CENTER)
    XCTAssertNotEqual(controller.phase, .locked)
    XCTAssertEqual(controller.phase, .idle)
  }

  func testCancelAtNeutralStopsImmediately() {
    let controller = makeController()
    controller.lock(REMOTE_TILT_CENTER)
    sent.removeAll()

    XCTAssertTrue(controller.cancel())
    XCTAssertEqual(sent, [tilt(REMOTE_TILT_CENTER)])
    XCTAssertEqual(controller.phase, .idle)
  }

  func testExposesCommandedValueAndLockState() {
    let controller = makeController()
    XCTAssertEqual(controller.currentValue, REMOTE_TILT_CENTER)
    XCTAssertNotEqual(controller.phase, .locked)

    controller.lock(200)
    XCTAssertEqual(controller.currentValue, 200)
    XCTAssertEqual(controller.phase, .locked)

    controller.hold(160)
    XCTAssertEqual(controller.currentValue, 160)
    XCTAssertNotEqual(controller.phase, .locked)

    controller.lock(255)
    XCTAssertEqual(controller.phase, .locked)
    controller.release(255, durationMs: 400)
    XCTAssertNotEqual(controller.phase, .locked)
    scheduler.advance(200)
    XCTAssertTrue((REMOTE_TILT_CENTER..<255).contains(controller.currentValue))

    scheduler.advance(400)
    XCTAssertEqual(controller.currentValue, REMOTE_TILT_CENTER)
    XCTAssertNotEqual(controller.phase, .locked)
  }

  func testStopClearsLockState() {
    let controller = makeController()
    controller.lock(200)
    XCTAssertEqual(controller.phase, .locked)

    controller.stop()
    XCTAssertNotEqual(controller.phase, .locked)
    XCTAssertEqual(controller.currentValue, REMOTE_TILT_CENTER)
  }

  func testPhaseTracksTheActiveStream() {
    let controller = makeController()
    XCTAssertEqual(controller.phase, .idle)
    XCTAssertNil(controller.decayProgress)

    controller.hold(200)
    XCTAssertEqual(controller.phase, .holding)

    controller.lock(200)
    XCTAssertEqual(controller.phase, .locked)

    controller.release(200, durationMs: 400)
    XCTAssertEqual(controller.phase, .decaying)
    XCTAssertEqual(controller.decayProgress, RemoteTiltDecayProgress(delayMs: 0, elapsedMs: 0, totalMs: 400))

    scheduler.advance(100)
    XCTAssertEqual(controller.decayProgress, RemoteTiltDecayProgress(delayMs: 0, elapsedMs: 100, totalMs: 400))

    scheduler.advance(400)
    XCTAssertEqual(controller.phase, .idle)
    XCTAssertNil(controller.decayProgress)
  }

  func testHoldReturnsFalseWhenNotStreamable() {
    transport = nil
    let controller = makeController()

    XCTAssertFalse(controller.hold(200))
    XCTAssertEqual(sent.count, 0)
  }

  func testRepeatStopsWhenTransportIsLost() {
    let controller = makeController()
    controller.hold(200)
    sent.removeAll()

    transport = nil
    scheduler.advance(100)
    XCTAssertEqual(sent.count, 0)

    transport = .direct
    scheduler.advance(200)
    XCTAssertEqual(sent.count, 0)
  }

  func testSwitchingTheReturnKindMidwayStartsTheNewOneFromScratch() {
    let controller = makeController()
    speedKmh = 36
    controller.releaseOverDistance(255, distanceM: 10)
    scheduler.advance(500)
    let eased = controller.currentValue
    XCTAssertEqual(eased, decayValue(from: 255, steps: 10, tick: 5))

    controller.release(eased, durationMs: 1_000)
    XCTAssertNil(controller.distanceProgress)
    XCTAssertEqual(
      controller.decayProgress, RemoteTiltDecayProgress(delayMs: 0, elapsedMs: 0, totalMs: 1_000))
    XCTAssertEqual(controller.currentValue, eased)
    scheduler.advance(500)
    XCTAssertEqual(controller.currentValue, decayValue(from: eased, steps: 10, tick: 5))

    controller.releaseOverDistance(255, distanceM: 20)
    XCTAssertNil(controller.decayProgress)
    XCTAssertEqual(
      controller.distanceProgress, RemoteTiltDistanceProgress(delayMs: 0, travelledM: 0, totalM: 20))
    XCTAssertEqual(controller.currentValue, 255)
  }

  func testHoldingOrLockingDuringADistanceReturnIgnoresMetresRidden() {
    let grabs: [(RemoteTiltController) -> Bool] = [{ $0.hold(200) }, { $0.lock(200) }]
    for grab in grabs {
      let controller = makeController()
      speedKmh = 36
      controller.releaseOverDistance(255, distanceM: 10)
      scheduler.advance(300)

      XCTAssertTrue(grab(controller))
      XCTAssertNil(controller.distanceProgress)
      scheduler.advance(5_000)
      XCTAssertEqual(controller.currentValue, 200)
      XCTAssertEqual(sent.last, tilt(200))
      controller.stop()
    }
  }

  func testDistanceReturnFromALockStartsAtZeroMetresAfterItsDelay() {
    let controller = makeController()
    speedKmh = 36
    controller.lock(255)
    scheduler.advance(5_000)

    controller.releaseOverDistance(255, distanceM: 10, delayMs: 200)
    XCTAssertEqual(controller.phase, .decaying)
    scheduler.advance(200)
    XCTAssertEqual(
      controller.distanceProgress, RemoteTiltDistanceProgress(delayMs: 0, travelledM: 0, totalM: 10))
    scheduler.advance(1_000)
    XCTAssertEqual(controller.phase, .idle)
  }

  func testSwitchingModesMidStreamNeverAddsASecondRepeat() {
    let controller = makeController()
    speedKmh = 36
    controller.hold(200)
    controller.releaseOverDistance(200, distanceM: 100)
    controller.lock(200)
    controller.release(200, durationMs: 10_000)
    controller.releaseOverDistance(200, distanceM: 100)
    sent.removeAll()

    scheduler.advance(1_000)
    XCTAssertEqual(sent.count, 10)
  }

  func testLostTransportEndsADistanceReturn() {
    let controller = makeController()
    controller.releaseOverDistance(255, distanceM: 10)
    transport = nil
    scheduler.advance(100)
    XCTAssertEqual(controller.phase, .idle)
    XCTAssertNil(controller.distanceProgress)
  }
}
