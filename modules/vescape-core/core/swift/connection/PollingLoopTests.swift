import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/connection/PollingLoopTest.kt
final class PollingLoopTests: XCTestCase {
  func testResponsePacingAndSafetyRetryUseVirtualTime() {
    let scheduler = TestScheduler()
    let session = BoardSession(id: 1)
    var current: BoardSession? = session
    let box = ValueBox([[UInt8]]())
    let loop = PollingLoop(
      scheduler: scheduler,
      isCurrentSession: { $0 === current },
      sendPayload: { payload, _ in box.value.append(payload); return true },
      nowMs: { scheduler.currentTimeMs }
    )

    loop.start(session: session, transport: .direct, hasBms: false, pollIntervalMs: 50)
    XCTAssertEqual(box.value.count, 1)
    scheduler.advance(20)
    loop.onResponse()
    scheduler.advance(29)
    XCTAssertEqual(box.value.count, 1)
    scheduler.advance(1)
    XCTAssertEqual(box.value.count, 2)

    scheduler.advance(999)
    XCTAssertEqual(box.value.count, 2)
    scheduler.advance(1)
    XCTAssertEqual(box.value.count, 3)
    current = nil
  }

  func testInvalidatedOrReplacedSessionRejectsScheduledPoll() {
    for invalidate in [true, false] {
      let scheduler = TestScheduler()
      let session = BoardSession(id: 1)
      var current: BoardSession? = session
      let sent = ValueBox([[UInt8]]())
      let loop = PollingLoop(
        scheduler: scheduler,
        isCurrentSession: { $0 === current },
        sendPayload: { payload, _ in sent.value.append(payload); return true },
        nowMs: { scheduler.currentTimeMs }
      )
      loop.start(session: session, transport: .direct, hasBms: false, pollIntervalMs: 50)
      scheduler.advance(20)
      loop.onResponse()
      if invalidate { session.invalidate() } else { current = BoardSession(id: 2) }
      scheduler.advance(30)
      XCTAssertEqual(sent.value.count, 1)
    }
  }

  func testRateIsUnknownUntilSecondPollThenTracksCadence() {
    let scheduler = TestScheduler()
    let session = BoardSession(id: 1)
    let sent = ValueBox([[UInt8]]())
    let loop = PollingLoop(
      scheduler: scheduler,
      isCurrentSession: { $0 === session },
      sendPayload: { payload, _ in sent.value.append(payload); return true },
      nowMs: { scheduler.currentTimeMs }
    )
    XCTAssertNil(loop.measuredRateHz())
    loop.start(session: session, transport: .direct, hasBms: false, pollIntervalMs: 50)
    XCTAssertNil(loop.measuredRateHz())
    for _ in 0..<10 {
      scheduler.advance(20)
      loop.onResponse()
      scheduler.advance(30)
    }
    XCTAssertEqual(loop.measuredRateHz()!, 20, accuracy: 0.001)
  }

  func testBmsCadenceFollowsElapsedTimeNotPollRate() {
    for (hz, expectedBms) in [(20, 10), (1, 5)] {
      let scheduler = TestScheduler()
      let session = BoardSession(id: 1)
      let sent = ValueBox([[UInt8]]())
      let loop = PollingLoop(
        scheduler: scheduler,
        isCurrentSession: { $0 === session },
        sendPayload: { payload, _ in sent.value.append(payload); return true },
        nowMs: { scheduler.currentTimeMs }
      )
      let floorMs = pollIntervalMsForHz(hz)
      loop.start(session: session, transport: .direct, hasBms: true, pollIntervalMs: floorMs)
      for _ in 1..<Int(5_000 / floorMs) {
        scheduler.advance(10)
        loop.onResponse()
        scheduler.advance(floorMs - 10)
      }
      loop.stop()
      let bms = sent.value.filter { $0 == [UInt8(COMM_BMS_GET_VALUES)] }.count
      XCTAssertEqual(bms, expectedBms, "\(hz) Hz")
    }
  }
}

private final class ValueBox<Value> {
  var value: Value
  init(_ value: Value) { self.value = value }
}
