#if DEBUG
import XCTest
@testable import VescapeNative

final class WatchSpikeMetricsTests: XCTestCase {
  func testWholeRunAndRecentTelemetryRatesHandleStallsAndFreezeOnStop() {
    var metrics = WatchSpikeMetrics()
    metrics.startRun(nowMs: 1_000, batteryPercent: 80, bleAlreadyPolling: true)

    XCTAssertNil(metrics.wholeRunTelemetryHz(nowMs: 1_500))
    XCTAssertNil(metrics.recentTelemetryHz(nowMs: 1_500))

    for i in 1...100 {
      metrics.recordTelemetry(nowMs: 1_000 + Int64(i * 100))
    }

    XCTAssertEqual(metrics.wholeRunTelemetryHz(nowMs: 11_000) ?? 0, 10.0, accuracy: 0.01)
    XCTAssertEqual(metrics.recentTelemetryHz(nowMs: 11_000) ?? 0, 10.0, accuracy: 0.01)

    XCTAssertEqual(metrics.wholeRunTelemetryHz(nowMs: 21_000) ?? 0, 5.0, accuracy: 0.01)
    XCTAssertEqual(metrics.recentTelemetryHz(nowMs: 21_000) ?? 0, 0.0, accuracy: 0.001)

    metrics.stopRun(nowMs: 21_000, batteryPercent: 78)
    XCTAssertEqual(metrics.elapsedMs(nowMs: 99_000), 20_000)
    XCTAssertEqual(metrics.wholeRunTelemetryHz(nowMs: 99_000) ?? 0, 5.0, accuracy: 0.01)
    XCTAssertEqual(metrics.recentTelemetryHz(nowMs: 99_000) ?? 0, 0.0, accuracy: 0.001)
  }

  func testLongestBleAndGpsGapsIncludeStillOpenGapsAndFreezeAtStop() {
    var metrics = WatchSpikeMetrics()
    metrics.startRun(nowMs: 10_000, batteryPercent: 90, bleAlreadyPolling: false)

    XCTAssertNil(metrics.longestBleGapMs(nowMs: 15_000))
    XCTAssertEqual(metrics.longestGpsGapMs(nowMs: 15_000), 5_000)

    metrics.markBlePollingStarted(nowMs: 15_000)
    XCTAssertEqual(metrics.longestBleGapMs(nowMs: 17_500), 2_500)

    metrics.recordTelemetry(nowMs: 16_000)
    metrics.recordTelemetry(nowMs: 16_200)
    XCTAssertEqual(metrics.longestBleGapMs(nowMs: 16_300), 1_000)
    XCTAssertEqual(metrics.longestBleGapMs(nowMs: 22_200), 6_000)

    metrics.recordGpsFix(nowMs: 14_000, accuracyM: 5.0)
    metrics.recordGpsFix(nowMs: 15_000, accuracyM: 4.5)
    XCTAssertEqual(metrics.longestGpsGapMs(nowMs: 17_000), 4_000)
    XCTAssertEqual(metrics.longestGpsGapMs(nowMs: 25_000), 10_000)

    metrics.stopRun(nowMs: 25_000, batteryPercent: 89)
    XCTAssertEqual(metrics.longestBleGapMs(nowMs: 90_000), 8_800)
    XCTAssertEqual(metrics.longestGpsGapMs(nowMs: 90_000), 10_000)
  }

  func testBatteryDrainPerHourComputesNormalZeroChargingAndMissing() {
    var metrics = WatchSpikeMetrics()
    metrics.startRun(nowMs: 0, batteryPercent: nil, bleAlreadyPolling: false)
    XCTAssertNil(metrics.batteryDrainPerHourPercent(nowMs: 1_800_000))

    metrics.startRun(nowMs: 0, batteryPercent: 100, bleAlreadyPolling: false)
    XCTAssertNil(metrics.batteryDrainPerHourPercent(nowMs: 500))
    XCTAssertEqual(metrics.batteryDrainPerHourPercent(nowMs: 1_800_000) ?? -1, 0.0, accuracy: 0.01)

    metrics.updateBattery(85)
    XCTAssertEqual(metrics.batteryDrainPerHourPercent(nowMs: 1_800_000) ?? 0, 30.0, accuracy: 0.01)

    metrics.updateBattery(90)
    XCTAssertEqual(metrics.batteryDrainPerHourPercent(nowMs: 3_600_000) ?? 0, 10.0, accuracy: 0.01)

    metrics.startRun(nowMs: 0, batteryPercent: 50, bleAlreadyPolling: false)
    metrics.updateBattery(60)
    XCTAssertEqual(metrics.batteryDrainPerHourPercent(nowMs: 1_800_000) ?? 0, -20.0, accuracy: 0.01)
  }

  func testFileAckDeduplicatesAndValidatesSize() {
    var metrics = WatchSpikeMetrics()
    metrics.beginFileTransfer(id: "tx-1", sizeBytes: 4_194_304, nowMs: 5_000)
    metrics.recordFileTransferFinished(id: "tx-1", errorMessage: nil)
    XCTAssertEqual(metrics.fileStatus, "sent, waiting ack")

    let firstAccepted = metrics.recordFileAck(
      id: "tx-1",
      receivedBytes: 4_194_304,
      sizeMatched: true,
      errorMessage: nil,
      nowMs: 9_250
    )
    XCTAssertTrue(firstAccepted)
    XCTAssertEqual(metrics.fileAckMs, 4_250)
    XCTAssertEqual(metrics.fileStatus, "acked ok")

    let duplicateAccepted = metrics.recordFileAck(
      id: "tx-1",
      receivedBytes: 4_194_304,
      sizeMatched: true,
      errorMessage: nil,
      nowMs: 12_000
    )
    XCTAssertFalse(duplicateAccepted)
    XCTAssertEqual(metrics.fileAckMs, 4_250)

    metrics.beginFileTransfer(id: "tx-2", sizeBytes: 4_194_304, nowMs: 20_000)
    _ = metrics.recordFileAck(
      id: "tx-2",
      receivedBytes: 1_024,
      sizeMatched: false,
      errorMessage: nil,
      nowMs: 22_000
    )
    XCTAssertEqual(metrics.fileStatus, "size mismatch")
    XCTAssertNotNil(metrics.lastError)
  }

  func testSnapshotJsonRoundTripAndSummaryFormatting() throws {
    var metrics = WatchSpikeMetrics()
    metrics.boardName = "Thor301"
    metrics.transportLabel = "CAN 98"
    metrics.firmwareVersion = "FW 6.05 · Thor301"
    metrics.controllerId = "0123456789abcdef10203040"
    metrics.connectVerifyMs = 842
    metrics.workoutState = "running"
    metrics.watchModel = "Watch6,1"
    metrics.watchOsVersion = "11.2"
    metrics.startRun(nowMs: 1_000, batteryPercent: 80, bleAlreadyPolling: true)
    metrics.recordTelemetry(nowMs: 2_000)
    metrics.recordBeepAttempt()
    metrics.recordBeepSuccess()
    metrics.recordHapticAttempt()
    metrics.stopRun(nowMs: 61_000, batteryPercent: 78)

    let snap = metrics.snapshot(nowMs: 61_000, wallClockMs: 1_700_000_000_000)
    let encoded = try JSONEncoder().encode(snap)
    let decoded = try JSONDecoder().decode(WatchSpikeRunSnapshot.self, from: encoded)
    XCTAssertEqual(decoded, snap)

    let text = decoded.formattedSummary()
    XCTAssertTrue(text.contains("0123456789abcdef10203040"))
    XCTAssertTrue(text.contains("CAN 98"))
    XCTAssertTrue(text.contains("842 ms"))
    XCTAssertTrue(text.contains("haptic: enabled=true attempted=1"))
    XCTAssertTrue(text.contains("ok=1 attempted=1"))
  }
}
#endif
