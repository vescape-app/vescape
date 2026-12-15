import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/battery/ExternalBatteryLinkTest.kt
final class ExternalBatteryLinkTests: XCTestCase {
  private final class FakeTransport: ExternalBatteryTransport {
    var connects = 0
    var writes = 0

    func connect(listener: ExternalBatteryTransportListener) { connects += 1 }
    func write(_ payload: [UInt8]) { writes += 1 }
    func disconnect() {}
  }

  private struct FakeDriver: BmsDriver {
    final class Reader: BmsReader {
      func nextRequest() -> [UInt8] { [1] }
      func receive(_ chunk: [UInt8]) -> BmsReply? {
        switch chunk[0] {
        case 0: nil
        case 1: .requestNext
        default: .cells([Double(chunk[0]) / 10])
        }
      }
    }

    let typeId = "fake"
    let label = "Fake"
    let nameHints: [String] = []
    let gatt = SsbmsDriver().gatt
    let pollIntervalMs: Int64 = 1_000
    let replyTimeoutMs: Int64 = 1_500
    func newReader() -> BmsReader { Reader() }
  }

  private let scheduler = TestScheduler()
  private let transport = FakeTransport()
  private var changes = 0
  private lazy var link = ExternalBatteryLink(
    driver: FakeDriver(), transport: transport, scheduler: scheduler,
    nowMs: { [scheduler] in scheduler.currentTimeMs }, onChanged: { [unowned self] in changes += 1 })

  private func goLive() {
    link.start()
    link.onTransportReady()
    link.onTransportBytes([41])
  }

  func testPollsAtTheDriverIntervalAfterEachReading() {
    goLive()
    XCTAssertEqual(.live, link.phase)
    XCTAssertEqual(BatteryReading(capturedAtMs: 0, cellVoltages: [4.1]), link.reading)
    XCTAssertEqual(1, transport.writes)

    scheduler.advance(1_000)
    XCTAssertEqual(2, transport.writes)
    link.onTransportBytes([40])
    XCTAssertEqual(BatteryReading(capturedAtMs: 1_000, cellVoltages: [4]), link.reading)
  }

  func testAsksAgainImmediatelyWhenTheDriverNeedsAnotherRequest() {
    link.start()
    link.onTransportReady()
    link.onTransportBytes([1])
    XCTAssertEqual(2, transport.writes)
    XCTAssertEqual(.connecting, link.phase)
  }

  func testAQuietBatteryGoesStaleKeepsItsLastReadingAndReconnects() {
    goLive()
    scheduler.advance(1_000 + 3 * 1_500)
    XCTAssertEqual(.connecting, link.phase)
    XCTAssertEqual(.timeout, link.error)
    XCTAssertEqual([4.1], link.reading?.cellVoltages)
    XCTAssertEqual(1, transport.connects)

    scheduler.advance(5_000)
    XCTAssertEqual(2, transport.connects)
    link.onTransportReady()
    link.onTransportBytes([39])
    XCTAssertEqual(.live, link.phase)
    XCTAssertNil(link.error)
  }

  func testSetupThatNeverBecomesReadyTimesOut() {
    link.start()
    scheduler.advance(20_000)
    XCTAssertEqual(.timeout, link.error)
    scheduler.advance(5_000)
    XCTAssertEqual(2, transport.connects)
  }

  func testRetriesBackOffToAMinuteAndStartRetriesAtOnce() {
    link.start()
    for delayMs: Int64 in [5_000, 10_000, 20_000, 40_000, 60_000, 60_000] {
      let before = transport.connects
      link.onTransportClosed(.connectFailed)
      scheduler.advance(delayMs - 1)
      XCTAssertEqual(before, transport.connects)
      scheduler.advance(1)
      XCTAssertEqual(before + 1, transport.connects)
    }
    link.onTransportClosed(.connectFailed)
    let before = transport.connects
    link.start()
    XCTAssertEqual(before + 1, transport.connects)
    link.start()
    XCTAssertEqual(before + 1, transport.connects)
  }

  func testStopCancelsEverythingAndIgnoresLateCallbacks() {
    goLive()
    link.stop()
    let changesAtStop = changes
    link.onTransportReady()
    link.onTransportBytes([42])
    link.onTransportClosed(.disconnected)
    scheduler.advance(120_000)

    XCTAssertEqual(.idle, link.phase)
    XCTAssertNotNil(link.reading)
    XCTAssertEqual(1, transport.connects)
    XCTAssertEqual(1, transport.writes)
    XCTAssertEqual(changesAtStop, changes)
  }
}
