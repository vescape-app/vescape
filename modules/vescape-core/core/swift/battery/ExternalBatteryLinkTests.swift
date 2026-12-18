import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/battery/ExternalBatteryLinkTest.kt
final class ExternalBatteryLinkTests: XCTestCase {
  private final class FakeTransport: ExternalBatteryTransport {
    var connects = 0
    var writes = 0
    var rssiReads = 0

    func connect(listener: ExternalBatteryTransportListener) { connects += 1 }
    func write(_ payload: [UInt8]) { writes += 1 }
    func readRssi() { rssiReads += 1 }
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
  private var boardConnected = false
  private var log: [(eventName: String, properties: [String: Any?])] = []
  private lazy var link = ExternalBatteryLink(
    driver: FakeDriver(), transport: transport, scheduler: scheduler,
    nowMs: { [scheduler] in scheduler.currentTimeMs },
    isBoardConnected: { [unowned self] in boardConnected },
    log: { [unowned self] in log.append(($0, $1)) }, onChanged: { [unowned self] in changes += 1 })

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

  func testAMissingBatteryOrBluetoothBeingOffNeverUsesQuickRetries() {
    link.start()
    scheduler.advance(20_000)
    scheduler.advance(4_999)
    XCTAssertEqual(1, transport.connects)
    scheduler.advance(1)
    XCTAssertEqual(2, transport.connects)
    link.onTransportClosed(.bluetoothUnavailable)
    XCTAssertEqual(.bluetoothUnavailable, link.error)
    scheduler.advance(9_999)
    XCTAssertEqual(2, transport.connects)
  }

  func testReportsAnErrorOnlyOnceQuickRetriesAreUsedUp() {
    link.start()
    for _ in 0..<5 {
      link.onTransportClosed(.connectFailed)
      XCTAssertNil(link.error)
      scheduler.advance(1_000)
    }
    link.onTransportClosed(.connectFailed)
    XCTAssertEqual(.connectFailed, link.error)
    scheduler.advance(5_000)
    XCTAssertEqual(.connectFailed, link.error)

    link.onTransportClosed(.connectFailed)
    link.start()
    XCTAssertNil(link.error)
  }

  func testWaitsAtMostTenSecondsWhileTheBoardIsConnectedUnlessTheBatteryNeverAnswers() {
    boardConnected = true
    link.start()
    for delayMs: Int64 in [1_000, 1_000, 1_000, 1_000, 1_000, 5_000, 10_000, 10_000, 10_000] {
      let before = transport.connects
      link.onTransportClosed(.connectFailed)
      scheduler.advance(delayMs - 1)
      XCTAssertEqual(before, transport.connects)
      scheduler.advance(1)
      XCTAssertEqual(before + 1, transport.connects)
    }
    let before = transport.connects
    scheduler.advance(20_000 + 59_999)
    XCTAssertEqual(before, transport.connects)
    scheduler.advance(1)
    XCTAssertEqual(before + 1, transport.connects)
  }

  func testABatteryThatKeepsRefusingNearItsBoardFallsBackToLongWaits() {
    boardConnected = true
    link.start()
    for delayMs: Int64 in [1_000, 1_000, 1_000, 1_000, 1_000, 5_000, 10_000, 10_000, 10_000, 10_000, 10_000] {
      link.onTransportClosed(.connectFailed)
      scheduler.advance(delayMs)
    }
    let before = transport.connects
    link.onTransportClosed(.connectFailed)
    scheduler.advance(59_999)
    XCTAssertEqual(before, transport.connects)
    scheduler.advance(1)
    XCTAssertEqual(before + 1, transport.connects)
  }

  func testAReadingRestoresQuickRetries() {
    link.start()
    for _ in 0..<6 {
      link.onTransportClosed(.connectFailed)
      scheduler.advance(5_000)
    }
    link.onTransportReady()
    link.onTransportBytes([41])
    let before = transport.connects
    link.onTransportClosed(.disconnected)
    scheduler.advance(1_000)
    XCTAssertEqual(before + 1, transport.connects)
  }

  func testReadsSignalStrengthWithEachRequestAndForgetsItWhenTheConnectionEnds() {
    link.start()
    link.onTransportRssi(-40)
    XCTAssertNil(link.rssi)
    link.onTransportReady()
    XCTAssertEqual(1, transport.rssiReads)
    link.onTransportRssi(-79)
    link.onTransportRssi(127)
    link.onTransportBytes([41])
    XCTAssertEqual(-79, link.rssi)
    XCTAssertEqual(-79, log.last?.properties["rssi"] as? Int)

    link.onTransportClosed(.disconnected)
    XCTAssertNil(link.rssi)
    XCTAssertEqual(-79, log.last?.properties["rssi"] as? Int)
    scheduler.advance(999)
    XCTAssertEqual(1, transport.rssiReads)
  }

  func testRetriesQuicklyBacksOffToAMinuteAndStartRetriesAtOnce() {
    link.start()
    for delayMs: Int64 in [1_000, 1_000, 1_000, 1_000, 1_000, 5_000, 10_000, 20_000, 40_000, 60_000, 60_000] {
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

  private func frames() -> [[String: Any?]] {
    log.filter { $0.eventName == "external_battery_frame" }.map(\.properties)
  }

  func testLogsFramesUpToALimitAndAgainAfterAMissedReply() {
    goLive()
    XCTAssertEqual(["tx", "rx"], frames().map { $0["phase"] as? String })
    XCTAssertEqual(["01", "29"], frames().map { $0["message"] as? String })

    for _ in 0..<100 {
      scheduler.advance(1_000)
      link.onTransportBytes([41])
    }
    XCTAssertEqual(60, frames().count)

    scheduler.advance(1_000 + 1_500)
    XCTAssertEqual("external_battery_reply_missed", log[log.count - 2].eventName)
    XCTAssertEqual(61, frames().count)
  }

  func testLogsWhyAConnectionFailed() {
    link.start()
    link.onTransportReady()
    scheduler.advance(4_500)

    XCTAssertEqual("external_battery_failed", log.last?.eventName)
    XCTAssertEqual("timeout", log.last?.properties["message"] as? String)
    XCTAssertEqual(true, log.last?.properties["subscribed"] as? Bool)
    XCTAssertEqual(false, log.last?.properties["setup_complete"] as? Bool)
    XCTAssertEqual(4_500, log.last?.properties["after_ms"] as? Int64)
  }

  func testScanLogNamesEachDeviceOnceAndHidesAddressesOfIgnoredOnes() {
    let scan = ExternalBatteryScanLog { [unowned self] in log.append(($0, $1)) }
    scan.started()
    for _ in 0..<2 { scan.found(deviceId: "AA", name: "SSBMS-1", serviceUuids: [], rssi: -50, typeId: "ssbms") }
    scan.found(deviceId: "BB", name: "Headphones", serviceUuids: [], rssi: -60, typeId: nil)
    scan.found(deviceId: "CC", name: nil, serviceUuids: [], rssi: -70, typeId: nil)
    scan.stopped()
    scan.found(deviceId: "DD", name: "Late", serviceUuids: [], rssi: -50, typeId: nil)

    let devices = log.filter { $0.eventName == "external_battery_scan_device" }.map(\.properties)
    XCTAssertEqual(["SSBMS-1", "Headphones"], devices.map { $0["message"] as? String })
    XCTAssertEqual(["AA", nil], devices.map { $0["ble_id"] as? String })
  }
}
