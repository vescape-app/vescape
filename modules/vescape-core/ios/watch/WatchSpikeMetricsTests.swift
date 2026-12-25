#if DEBUG
import Darwin
import XCTest
@testable import VescapeNative

final class WatchSpikeMetricsTests: XCTestCase {
  func testMonotonicClockUsesMonotonicRawAndAdvances() {
    XCTAssertEqual(WatchSpikeClock.clockId, CLOCK_MONOTONIC_RAW)
    XCTAssertNotEqual(WatchSpikeClock.clockId, CLOCK_UPTIME_RAW)
    let t0 = WatchSpikeClock.monotonicNowMs()
    XCTAssertGreaterThan(t0, 0)
    usleep(20_000)
    let t1 = WatchSpikeClock.monotonicNowMs()
    XCTAssertGreaterThanOrEqual(t1, t0 + 10)
  }

  func testPollHealthTriggersReconnectAtConsecutiveThresholdAndResetsOnReply() {
    var health = WatchSpikePollHealth()
    XCTAssertEqual(health.reconnectThreshold, 5)

    for expected in 1...4 {
      XCTAssertFalse(health.recordTimeout())
      XCTAssertEqual(health.consecutiveTimeouts, expected)
    }

    health.recordReply()
    XCTAssertEqual(health.consecutiveTimeouts, 0)

    for _ in 1...4 {
      XCTAssertFalse(health.recordTimeout())
    }
    XCTAssertTrue(health.recordTimeout())
    XCTAssertEqual(health.consecutiveTimeouts, 5)

    health.reset()
    XCTAssertEqual(health.consecutiveTimeouts, 0)
  }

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
    metrics.beginFileTransfer(id: "tx-1", sizeBytes: 4_194_304, nowMs: 5_000, wallClockMs: 1_700_000_005_000)
    XCTAssertTrue(metrics.recordFileTransferFinished(id: "tx-1", errorMessage: nil))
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

    metrics.beginFileTransfer(id: "tx-2", sizeBytes: 4_194_304, nowMs: 20_000, wallClockMs: 1_700_000_020_000)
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
    metrics.recordBleForcedReconnect()
    XCTAssertEqual(metrics.bleForcedReconnectCount, 0)

    metrics.startRun(id: "run-abc", nowMs: 1_000, batteryPercent: 80, bleAlreadyPolling: true)
    metrics.recordTelemetry(nowMs: 2_000)
    metrics.recordBleDisconnect()
    metrics.recordBleForcedReconnect()
    metrics.recordBleForcedReconnect()
    metrics.recordBeepAttempt()
    metrics.recordBeepSuccess()
    metrics.recordHapticAttempt()
    metrics.stopRun(nowMs: 61_000, batteryPercent: 78)

    let snap = metrics.snapshot(nowMs: 61_000, wallClockMs: 1_700_000_000_000)
    let encoded = try JSONEncoder().encode(snap)
    let decoded = try JSONDecoder().decode(WatchSpikeRunSnapshot.self, from: encoded)
    XCTAssertEqual(decoded, snap)

    let text = decoded.formattedSummary()
    XCTAssertTrue(text.contains("runId: run-abc"))
    XCTAssertTrue(text.contains("0123456789abcdef10203040"))
    XCTAssertTrue(text.contains("CAN 98"))
    XCTAssertTrue(text.contains("842 ms"))
    XCTAssertTrue(text.contains("disconnects: 1, forcedReconnects: 2"))
    XCTAssertTrue(text.contains("haptic: enabled=true attempted=1"))
    XCTAssertTrue(text.contains("ok=1 attempted=1"))
  }

  func testLegacySnapshotWithoutNewFieldsDecodesCleanly() throws {
    let legacyJson = """
    {
      "savedAtWallMs": 1700000000000,
      "isRunning": true,
      "elapsedMs": 3600000,
      "telemetryCount": 12000,
      "telemetryTimeouts": 4,
      "bleDisconnectCount": 1,
      "gpsFixCount": 3500,
      "beepEnabled": true,
      "hapticEnabled": true,
      "beepAttempted": 240,
      "beepSucceeded": 240,
      "beepFailed": 0,
      "hapticAttempted": 240,
      "fileStatus": "idle",
      "workoutState": "running"
    }
    """
    let decoded = try JSONDecoder().decode(WatchSpikeRunSnapshot.self, from: Data(legacyJson.utf8))
    XCTAssertNil(decoded.runId)
    XCTAssertEqual(decoded.bleForcedReconnectCount, 0)
    XCTAssertNil(decoded.fileTransferId)
    XCTAssertNil(decoded.fileSentAtWallMs)
    XCTAssertEqual(decoded.elapsedMs, 3_600_000)
    XCTAssertTrue(decoded.isRunning)
  }

  func testRunStorePreservesRecoveredRunAcrossPreRunSavesAndExportsRecoveredRun() throws {
    let dir = try makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }

    var originalMetrics = WatchSpikeMetrics()
    originalMetrics.boardName = "Thor301"
    originalMetrics.controllerId = "aaaabbbbccccddddeeeeffff"
    originalMetrics.startRun(id: "run-1", nowMs: 1_000, batteryPercent: 90, bleAlreadyPolling: true)
    originalMetrics.recordTelemetry(nowMs: 3_501_000)
    let crashedSnap = originalMetrics.snapshot(nowMs: 3_601_000, wallClockMs: 1_700_003_600_000)

    var firstSessionStore = WatchSpikeRunStore(directory: dir)
    firstSessionStore.beginNewRun(crashedSnap)

    var relaunchedStore = WatchSpikeRunStore(directory: dir)
    XCTAssertEqual(relaunchedStore.savedRun, crashedSnap)
    XCTAssertFalse(relaunchedStore.hasSessionRun)

    var preRunMetrics = WatchSpikeMetrics()
    preRunMetrics.boardName = "Thor301"
    preRunMetrics.controllerId = "aaaabbbbccccddddeeeeffff"
    preRunMetrics.connectVerifyMs = 450
    preRunMetrics.beginFileTransfer(id: "pre-tx", sizeBytes: 4_194_304, nowMs: 100, wallClockMs: 1_700_004_000_000)
    let preRunSnap = preRunMetrics.snapshot(nowMs: 200, wallClockMs: 1_700_004_000_100)

    XCTAssertFalse(relaunchedStore.persistActiveOrFinishedRun(preRunSnap))
    XCTAssertEqual(relaunchedStore.savedRun, crashedSnap)

    let exportTarget = relaunchedStore.primaryExportTarget(currentSnapshot: preRunSnap)
    XCTAssertEqual(exportTarget.kind, .recoveredRun)
    XCTAssertEqual(exportTarget.snapshot, crashedSnap)

    let reloadedStore = WatchSpikeRunStore(directory: dir)
    XCTAssertEqual(reloadedStore.savedRun, crashedSnap)
  }

  func testRunStoreArchivesPreviousRunWhenNewRunStarts() throws {
    let dir = try makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }

    var m1 = WatchSpikeMetrics()
    m1.startRun(id: "run-1", nowMs: 1_000, batteryPercent: 85, bleAlreadyPolling: true)
    m1.stopRun(nowMs: 3_601_000, batteryPercent: 60)
    let run1 = m1.snapshot(nowMs: 3_601_000, wallClockMs: 1_700_003_600_000)

    var store = WatchSpikeRunStore(directory: dir)
    store.beginNewRun(run1)
    XCTAssertNil(store.previousRun)

    var nextStore = WatchSpikeRunStore(directory: dir)
    XCTAssertEqual(nextStore.primaryExportTarget(currentSnapshot: WatchSpikeMetrics().snapshot(nowMs: 0, wallClockMs: 0)).kind, .lastSavedRun)

    var m2 = WatchSpikeMetrics()
    m2.startRun(id: "run-2", nowMs: 5_000, batteryPercent: 60, bleAlreadyPolling: false)
    let run2 = m2.snapshot(nowMs: 5_000, wallClockMs: 1_700_005_000_000)
    nextStore.beginNewRun(run2)

    XCTAssertEqual(nextStore.savedRun, run2)
    XCTAssertEqual(nextStore.previousRun, run1)
    XCTAssertEqual(nextStore.primaryExportTarget(currentSnapshot: run2).kind, .liveRun)

    let reloaded = WatchSpikeRunStore(directory: dir)
    XCTAssertEqual(reloaded.savedRun, run2)
    XCTAssertEqual(reloaded.previousRun, run1)
  }

  func testRunStoreAppliesLateFileAcksAfterStopAcrossRelaunchAndNewRun() throws {
    let dir = try makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }

    var m1 = WatchSpikeMetrics()
    m1.startRun(id: "run-1", nowMs: 1_000, batteryPercent: 80, bleAlreadyPolling: true)
    m1.beginFileTransfer(id: "tx-run-1", sizeBytes: 4_194_304, nowMs: 10_000, wallClockMs: 1_700_000_010_000)
    m1.stopRun(nowMs: 61_000, batteryPercent: 79)
    let stoppedRun1 = m1.snapshot(nowMs: 61_000, wallClockMs: 1_700_000_061_000)

    var store = WatchSpikeRunStore(directory: dir)
    store.beginNewRun(stoppedRun1)

    var afterRelaunch = WatchSpikeRunStore(directory: dir)
    XCTAssertTrue(
      afterRelaunch.applyLateFileTransferFinished(
        id: "tx-run-1",
        errorMessage: nil,
        wallClockMs: 1_700_000_070_000
      )
    )
    XCTAssertEqual(afterRelaunch.savedRun?.fileStatus, "sent, waiting ack")
    XCTAssertEqual(afterRelaunch.savedRun?.elapsedMs, 60_000)

    var m2 = WatchSpikeMetrics()
    m2.startRun(id: "run-2", nowMs: 1_000, batteryPercent: 79, bleAlreadyPolling: false)
    let run2 = m2.snapshot(nowMs: 1_000, wallClockMs: 1_700_000_080_000)
    afterRelaunch.beginNewRun(run2)

    XCTAssertTrue(
      afterRelaunch.applyLateFileAck(
        id: "tx-run-1",
        receivedBytes: 4_194_304,
        sizeMatched: true,
        errorMessage: nil,
        wallClockMs: 1_700_000_095_000
      )
    )
    XCTAssertEqual(afterRelaunch.previousRun?.fileStatus, "acked ok")
    XCTAssertEqual(afterRelaunch.previousRun?.fileAckedSizeBytes, 4_194_304)
    XCTAssertEqual(afterRelaunch.previousRun?.fileAckMs, 85_000)
    XCTAssertEqual(afterRelaunch.savedRun?.fileStatus, "idle")

    let reloaded = WatchSpikeRunStore(directory: dir)
    XCTAssertEqual(reloaded.previousRun?.fileStatus, "acked ok")
    XCTAssertEqual(reloaded.savedRun?.runId, "run-2")
  }

#if os(iOS)
  func testReceiverRejectsOlderQueuedSummaryAndDuplicateDelivery() throws {
    let dir = try makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }

    var events: [String] = []
    let record: (String, [String: Any?]) -> Void = { name, _ in events.append(name) }

    var mNew = WatchSpikeMetrics()
    mNew.startRun(id: "run-new", nowMs: 0, batteryPercent: 90, bleAlreadyPolling: true)
    mNew.stopRun(nowMs: 3_600_000, batteryPercent: 70)
    let snapNew = mNew.snapshot(nowMs: 3_600_000, wallClockMs: 20_000)
    let payloadNew: [String: Any] = [
      WatchSpikeWire.summaryKey: snapNew.formattedSummary(),
      WatchSpikeWire.summaryJsonKey: try JSONEncoder().encode(snapNew),
      WatchSpikeWire.summarySentAtWallMsKey: Int64(20_000),
      WatchSpikeWire.summaryIdKey: "summary-new",
    ]

    var mOld = WatchSpikeMetrics()
    mOld.startRun(id: "run-old", nowMs: 0, batteryPercent: 100, bleAlreadyPolling: true)
    mOld.stopRun(nowMs: 60_000, batteryPercent: 99)
    let snapOld = mOld.snapshot(nowMs: 60_000, wallClockMs: 10_000)
    let payloadOld: [String: Any] = [
      WatchSpikeWire.summaryKey: snapOld.formattedSummary(),
      WatchSpikeWire.summaryJsonKey: try JSONEncoder().encode(snapOld),
      WatchSpikeWire.summarySentAtWallMsKey: Int64(10_000),
      WatchSpikeWire.summaryIdKey: "summary-old",
    ]

    XCTAssertTrue(WatchSpikeReceiver.handleReceivedSummary(payloadNew, record: record, directory: dir))
    XCTAssertTrue(WatchSpikeReceiver.handleReceivedSummary(payloadOld, record: record, directory: dir))
    XCTAssertTrue(WatchSpikeReceiver.handleReceivedSummary(payloadNew, record: record, directory: dir))

    let storedText = try String(
      contentsOf: dir.appendingPathComponent(WatchSpikeReceiver.summaryTextFilename),
      encoding: .utf8
    )
    XCTAssertTrue(storedText.contains("runId: run-new"))
    XCTAssertFalse(storedText.contains("runId: run-old"))

    let storedJsonData = try Data(
      contentsOf: dir.appendingPathComponent(WatchSpikeReceiver.summaryJsonFilename)
    )
    let storedSnap = try JSONDecoder().decode(WatchSpikeRunSnapshot.self, from: storedJsonData)
    XCTAssertEqual(storedSnap.runId, "run-new")
    XCTAssertEqual(events, ["watch_spike_summary_received", "watch_spike_summary_ignored_stale"])

    let payloadNewest: [String: Any] = [
      WatchSpikeWire.summaryKey: snapOld.formattedSummary(),
      WatchSpikeWire.summaryJsonKey: try JSONEncoder().encode(snapOld),
      WatchSpikeWire.summarySentAtWallMsKey: Int64(30_000),
      WatchSpikeWire.summaryIdKey: "summary-reexport-old",
    ]
    XCTAssertTrue(WatchSpikeReceiver.handleReceivedSummary(payloadNewest, record: record, directory: dir))
    let updatedText = try String(
      contentsOf: dir.appendingPathComponent(WatchSpikeReceiver.summaryTextFilename),
      encoding: .utf8
    )
    XCTAssertTrue(updatedText.contains("runId: run-old"))
  }
#endif

  func testRunStoreReportsFailedSaveWithoutStoppingTrackingAndRecoversWhenWritable() throws {
    let dir = try makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }

    var store = WatchSpikeRunStore(directory: dir)
    XCTAssertNil(store.lastError)

    let currentURL = dir.appendingPathComponent(WatchSpikeRunStore.currentFilename)
    try FileManager.default.createDirectory(at: currentURL, withIntermediateDirectories: true)

    var metrics = WatchSpikeMetrics()
    metrics.startRun(id: "run-fail", nowMs: 1_000, batteryPercent: 88, bleAlreadyPolling: true)
    let initialSnap = metrics.snapshot(nowMs: 1_000, wallClockMs: 1_700_000_001_000)

    XCTAssertFalse(store.beginNewRun(initialSnap))
    XCTAssertNotNil(store.lastError)
    XCTAssertTrue(store.hasSessionRun)
    XCTAssertTrue(store.isTrackingRun("run-fail"))
    XCTAssertNil(store.savedRun)

    metrics.recordTelemetry(nowMs: 16_000)
    let laterSnap = metrics.snapshot(nowMs: 16_000, wallClockMs: 1_700_000_016_000)
    XCTAssertFalse(store.persistActiveOrFinishedRun(laterSnap))
    XCTAssertNotNil(store.lastError)
    XCTAssertNil(store.savedRun)

    try FileManager.default.removeItem(at: currentURL)
    XCTAssertTrue(store.persistActiveOrFinishedRun(laterSnap))
    XCTAssertNil(store.lastError)
    XCTAssertEqual(store.savedRun, laterSnap)

    let reloaded = WatchSpikeRunStore(directory: dir)
    XCTAssertEqual(reloaded.savedRun, laterSnap)
    XCTAssertNil(reloaded.lastError)

    var nilDirStore = WatchSpikeRunStore(directory: nil)
    XCTAssertNotNil(nilDirStore.lastError)
    XCTAssertFalse(nilDirStore.beginNewRun(initialSnap))
    XCTAssertNotNil(nilDirStore.lastError)
  }

  func testRunStorePreservesPreviousRunWhenArchivingFailsOnNewRun() throws {
    let dir = try makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }

    var m1 = WatchSpikeMetrics()
    m1.startRun(id: "run-1", nowMs: 1_000, batteryPercent: 90, bleAlreadyPolling: true)
    m1.stopRun(nowMs: 3_601_000, batteryPercent: 65)
    let run1 = m1.snapshot(nowMs: 3_601_000, wallClockMs: 1_700_003_600_000)

    var firstStore = WatchSpikeRunStore(directory: dir)
    XCTAssertTrue(firstStore.beginNewRun(run1))

    let previousURL = dir.appendingPathComponent(WatchSpikeRunStore.previousFilename)
    try FileManager.default.createDirectory(at: previousURL, withIntermediateDirectories: true)

    var nextStore = WatchSpikeRunStore(directory: dir)
    XCTAssertEqual(nextStore.savedRun, run1)
    XCTAssertTrue(nextStore.hasUnreadablePreviousRun)
    XCTAssertNotNil(nextStore.lastError)

    var m2 = WatchSpikeMetrics()
    m2.startRun(id: "run-2", nowMs: 5_000, batteryPercent: 65, bleAlreadyPolling: false)
    let run2 = m2.snapshot(nowMs: 5_000, wallClockMs: 1_700_005_000_000)

    XCTAssertFalse(nextStore.beginNewRun(run2))
    XCTAssertNotNil(nextStore.lastError)
    XCTAssertEqual(nextStore.savedRun, run1)
    XCTAssertNil(nextStore.previousRun)
    XCTAssertFalse(nextStore.isTrackingRun("run-2"))
    XCTAssertFalse(nextStore.persistActiveOrFinishedRun(run2))

    let reloaded = WatchSpikeRunStore(directory: dir)
    XCTAssertEqual(reloaded.savedRun, run1)
  }

  func testRunStoreDoesNotTreatUnreadableSavedFileAsNoSavedRun() throws {
    let dir = try makeTempDir()
    defer { try? FileManager.default.removeItem(at: dir) }

    let corruptPayload = Data("{corrupt json".utf8)
    let currentURL = dir.appendingPathComponent(WatchSpikeRunStore.currentFilename)
    try corruptPayload.write(to: currentURL, options: .atomic)

    var store = WatchSpikeRunStore(directory: dir)
    XCTAssertNil(store.savedRun)
    XCTAssertTrue(store.hasUnreadableSavedRun)
    XCTAssertNotNil(store.lastError)

    var m2 = WatchSpikeMetrics()
    m2.startRun(id: "run-after-corrupt", nowMs: 2_000, batteryPercent: 80, bleAlreadyPolling: false)
    let run2 = m2.snapshot(nowMs: 2_000, wallClockMs: 1_700_000_002_000)

    XCTAssertTrue(store.beginNewRun(run2))
    XCTAssertFalse(store.hasUnreadableSavedRun)
    XCTAssertNil(store.lastError)
    XCTAssertEqual(store.savedRun, run2)

    let contents = try FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)
    let backup = contents.first { $0.lastPathComponent.hasPrefix("watch-spike-unreadable-run-") }
    XCTAssertNotNil(backup)
    if let backup {
      XCTAssertEqual(try Data(contentsOf: backup), corruptPayload)
    }

    let unreadableDir = try makeTempDir()
    defer { try? FileManager.default.removeItem(at: unreadableDir) }
    try FileManager.default.createDirectory(
      at: unreadableDir.appendingPathComponent(WatchSpikeRunStore.currentFilename),
      withIntermediateDirectories: true
    )
    let failedReadStore = WatchSpikeRunStore(directory: unreadableDir)
    XCTAssertNil(failedReadStore.savedRun)
    XCTAssertTrue(failedReadStore.hasUnreadableSavedRun)
    XCTAssertNotNil(failedReadStore.lastError)
  }

  private func makeTempDir() throws -> URL {
    let dir = FileManager.default.temporaryDirectory
      .appendingPathComponent("watch-spike-tests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir
  }
}
#endif
