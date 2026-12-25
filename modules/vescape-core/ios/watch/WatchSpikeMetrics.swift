#if DEBUG
import Foundation

enum WatchSpikeWire {
  static let fileTransferKey = "watchSpikeFile"
  static let transferIdKey = "watchSpikeTransferId"
  static let expectedBytesKey = "watchSpikeExpectedBytes"
  static let sentAtWallMsKey = "watchSpikeSentAtWallMs"
  static let ackKey = "watchSpikeFileAck"
  static let receivedBytesKey = "watchSpikeReceivedBytes"
  static let sizeMatchedKey = "watchSpikeSizeMatched"
  static let errorKey = "watchSpikeError"
  static let phoneReceivedAtWallMsKey = "watchSpikePhoneReceivedAtWallMs"
  static let summaryKey = "watchSpikeSummary"
  static let summaryJsonKey = "watchSpikeSummaryJson"
}

struct WatchSpikeRunSnapshot: Codable, Equatable {
  let savedAtWallMs: Int64
  let isRunning: Bool
  let elapsedMs: Int64
  let wholeRunHz: Double?
  let recentHz: Double?
  let telemetryCount: Int
  let telemetryTimeouts: Int
  let longestBleGapMs: Int64?
  let bleDisconnectCount: Int
  let gpsFixCount: Int
  let longestGpsGapMs: Int64?
  let lastGpsAccuracyM: Double?
  let batteryStartPercent: Double?
  let batteryCurrentPercent: Double?
  let batteryDrainPerHourPercent: Double?
  let beepEnabled: Bool
  let hapticEnabled: Bool
  let beepAttempted: Int
  let beepSucceeded: Int
  let beepFailed: Int
  let hapticAttempted: Int
  let boardName: String?
  let transportLabel: String?
  let firmwareVersion: String?
  let controllerId: String?
  let connectVerifyMs: Int64?
  let fileSizeBytes: Int?
  let fileAckedSizeBytes: Int?
  let fileAckMs: Int64?
  let fileStatus: String
  let workoutState: String
  let lastError: String?
  let watchModel: String?
  let watchOsVersion: String?

  func formattedSummary() -> String {
    let lines: [String] = [
      "Vescape WatchOS Spike Summary",
      "device: \(watchModel ?? "unknown") (watchOS \(watchOsVersion ?? "unknown"))",
      "state: \(isRunning ? "running" : "stopped"), workout: \(workoutState)",
      "elapsed: \(WatchSpikeFormatting.duration(ms: elapsedMs)) (\(elapsedMs) ms)",
      "board: \(boardName ?? "--"), transport: \(transportLabel ?? "--")",
      "firmware: \(firmwareVersion ?? "--")",
      "controllerId: \(controllerId ?? "--")",
      "tapToVerified: \(connectVerifyMs.map { "\($0) ms" } ?? "--")",
      "bleHz: whole=\(WatchSpikeFormatting.hz(wholeRunHz)) recent10s=\(WatchSpikeFormatting.hz(recentHz)) frames=\(telemetryCount) timeouts=\(telemetryTimeouts)",
      "bleGapMax: \(WatchSpikeFormatting.gap(ms: longestBleGapMs)), disconnects: \(bleDisconnectCount)",
      "gpsFixes: \(gpsFixCount), gpsGapMax: \(WatchSpikeFormatting.gap(ms: longestGpsGapMs)), lastAccM: \(lastGpsAccuracyM.map { String(format: "%.1f", $0) } ?? "--")",
      "battery: start=\(WatchSpikeFormatting.percent(batteryStartPercent)) now=\(WatchSpikeFormatting.percent(batteryCurrentPercent)) drain=\(WatchSpikeFormatting.percentPerHour(batteryDrainPerHourPercent))",
      "beep: enabled=\(beepEnabled) ok=\(beepSucceeded) attempted=\(beepAttempted) failed=\(beepFailed)",
      "haptic: enabled=\(hapticEnabled) attempted=\(hapticAttempted)",
      "file: status=\(fileStatus) size=\(WatchSpikeFormatting.bytes(fileSizeBytes)) ackedSize=\(WatchSpikeFormatting.bytes(fileAckedSizeBytes)) ackMs=\(fileAckMs.map { "\($0) ms" } ?? "--")",
      "lastError: \(lastError ?? "none")",
    ]
    return lines.joined(separator: "\n")
  }
}

enum WatchSpikeFormatting {
  static func duration(ms: Int64) -> String {
    let totalSeconds = max(0, ms / 1_000)
    let hours = totalSeconds / 3_600
    let minutes = (totalSeconds % 3_600) / 60
    let seconds = totalSeconds % 60
    if hours > 0 {
      return String(format: "%d:%02d:%02d", hours, minutes, seconds)
    }
    return String(format: "%02d:%02d", minutes, seconds)
  }

  static func gap(ms: Int64?) -> String {
    guard let ms else { return "--" }
    if ms < 1_000 { return "\(ms)ms" }
    return String(format: "%.1fs", Double(ms) / 1_000.0)
  }

  static func hz(_ value: Double?) -> String {
    guard let value else { return "--" }
    return String(format: "%.1fHz", value)
  }

  static func percent(_ value: Double?) -> String {
    guard let value else { return "--" }
    return String(format: "%.0f%%", value)
  }

  static func percentPerHour(_ value: Double?) -> String {
    guard let value else { return "--" }
    return String(format: "%.1f%%/h", value)
  }

  static func bytes(_ value: Int?) -> String {
    guard let value else { return "--" }
    if value >= 1_048_576 {
      return String(format: "%.2f MB", Double(value) / 1_048_576.0)
    }
    if value >= 1_024 {
      return String(format: "%.1f KB", Double(value) / 1_024.0)
    }
    return "\(value) B"
  }
}

struct WatchSpikeMetrics {
  static let recentWindowMs: Int64 = 10_000
  static let minRateElapsedMs: Int64 = 1_000

  private(set) var isRunning = false
  private(set) var startedAtMs: Int64?
  private(set) var endedAtMs: Int64?

  private(set) var bleTrackingStartedAtMs: Int64?
  private(set) var telemetryCount = 0
  private(set) var telemetryTimeouts = 0
  private var recentTelemetryMs: [Int64] = []
  private var recentHead = 0
  private(set) var lastTelemetryAtMs: Int64?
  private(set) var maxClosedBleGapMs: Int64 = 0
  private(set) var bleDisconnectCount = 0

  private(set) var gpsTrackingStartedAtMs: Int64?
  private(set) var gpsFixCount = 0
  private(set) var lastGpsFixAtMs: Int64?
  private(set) var maxClosedGpsGapMs: Int64 = 0
  private(set) var lastGpsAccuracyM: Double?

  private(set) var batteryStartPercent: Double?
  private(set) var batteryCurrentPercent: Double?

  var beepEnabled = true
  var hapticEnabled = true
  private(set) var beepAttempted = 0
  private(set) var beepSucceeded = 0
  private(set) var beepFailed = 0
  private(set) var hapticAttempted = 0

  var boardName: String?
  var transportLabel: String?
  var firmwareVersion: String?
  var controllerId: String?
  var connectVerifyMs: Int64?

  private(set) var fileTransferId: String?
  private(set) var fileSizeBytes: Int?
  private(set) var fileSentAtMs: Int64?
  private(set) var fileAckedSizeBytes: Int?
  private(set) var fileAckMs: Int64?
  var fileStatus = "idle"

  var workoutState = "not started"
  var lastError: String?
  var watchModel: String?
  var watchOsVersion: String?

  mutating func startRun(
    nowMs: Int64,
    batteryPercent: Double?,
    bleAlreadyPolling: Bool
  ) {
    isRunning = true
    startedAtMs = nowMs
    endedAtMs = nil

    bleTrackingStartedAtMs = bleAlreadyPolling ? nowMs : nil
    telemetryCount = 0
    telemetryTimeouts = 0
    recentTelemetryMs.removeAll(keepingCapacity: true)
    recentHead = 0
    lastTelemetryAtMs = nil
    maxClosedBleGapMs = 0
    bleDisconnectCount = 0

    gpsTrackingStartedAtMs = nowMs
    gpsFixCount = 0
    lastGpsFixAtMs = nil
    maxClosedGpsGapMs = 0
    lastGpsAccuracyM = nil

    batteryStartPercent = batteryPercent
    batteryCurrentPercent = batteryPercent

    beepAttempted = 0
    beepSucceeded = 0
    beepFailed = 0
    hapticAttempted = 0
    lastError = nil
  }

  mutating func stopRun(nowMs: Int64, batteryPercent: Double?) {
    guard isRunning else { return }
    isRunning = false
    endedAtMs = max(startedAtMs ?? nowMs, nowMs)
    if let batteryPercent {
      updateBattery(batteryPercent)
    }
    pruneRecent(nowMs: endedAtMs ?? nowMs)
  }

  mutating func markBlePollingStarted(nowMs: Int64) {
    guard isRunning, bleTrackingStartedAtMs == nil else { return }
    bleTrackingStartedAtMs = nowMs
  }

  mutating func recordTelemetry(nowMs: Int64) {
    guard isRunning else { return }
    if bleTrackingStartedAtMs == nil {
      bleTrackingStartedAtMs = nowMs
    }
    let anchor = lastTelemetryAtMs ?? bleTrackingStartedAtMs ?? nowMs
    let gap = max(0, nowMs - anchor)
    if gap > maxClosedBleGapMs {
      maxClosedBleGapMs = gap
    }
    lastTelemetryAtMs = nowMs
    telemetryCount += 1
    recentTelemetryMs.append(nowMs)
    pruneRecent(nowMs: nowMs)
  }

  mutating func recordTelemetryTimeout() {
    guard isRunning else { return }
    telemetryTimeouts += 1
  }

  mutating func recordBleDisconnect() {
    guard isRunning else { return }
    bleDisconnectCount += 1
  }

  mutating func recordGpsFix(nowMs: Int64, accuracyM: Double?) {
    guard isRunning else { return }
    if gpsTrackingStartedAtMs == nil {
      gpsTrackingStartedAtMs = nowMs
    }
    let anchor = lastGpsFixAtMs ?? gpsTrackingStartedAtMs ?? nowMs
    let gap = max(0, nowMs - anchor)
    if gap > maxClosedGpsGapMs {
      maxClosedGpsGapMs = gap
    }
    lastGpsFixAtMs = nowMs
    gpsFixCount += 1
    lastGpsAccuracyM = accuracyM
  }

  mutating func updateBattery(_ percent: Double?) {
    guard let percent, percent.isFinite, percent >= 0 else { return }
    if isRunning && batteryStartPercent == nil {
      batteryStartPercent = percent
    }
    batteryCurrentPercent = percent
  }

  mutating func recordBeepAttempt() {
    guard isRunning else { return }
    beepAttempted += 1
  }

  mutating func recordBeepSuccess() {
    beepSucceeded += 1
  }

  mutating func recordBeepFailure() {
    beepFailed += 1
  }

  mutating func recordHapticAttempt() {
    guard isRunning else { return }
    hapticAttempted += 1
  }

  mutating func beginFileTransfer(id: String, sizeBytes: Int, nowMs: Int64) {
    fileTransferId = id
    fileSizeBytes = sizeBytes
    fileSentAtMs = nowMs
    fileAckedSizeBytes = nil
    fileAckMs = nil
    fileStatus = "sending"
  }

  mutating func recordFileTransferFinished(id: String, errorMessage: String?) {
    guard fileTransferId == id else { return }
    if let errorMessage {
      fileStatus = "send err"
      lastError = "File: \(errorMessage)"
    } else if fileAckMs == nil {
      fileStatus = "sent, waiting ack"
    }
  }

  @discardableResult
  mutating func recordFileAck(
    id: String,
    receivedBytes: Int,
    sizeMatched: Bool,
    errorMessage: String?,
    nowMs: Int64
  ) -> Bool {
    guard fileTransferId == id, fileAckMs == nil else { return false }
    let sentAt = fileSentAtMs ?? nowMs
    fileAckMs = max(0, nowMs - sentAt)
    fileAckedSizeBytes = receivedBytes
    if let errorMessage, !errorMessage.isEmpty {
      fileStatus = "phone err"
      lastError = "File: \(errorMessage)"
    } else if sizeMatched && fileSizeBytes == receivedBytes {
      fileStatus = "acked ok"
    } else {
      fileStatus = "size mismatch"
      lastError = "File: expected \(fileSizeBytes ?? -1) B, phone got \(receivedBytes) B"
    }
    return true
  }

  func effectiveNowMs(nowMs: Int64) -> Int64 {
    if isRunning { return nowMs }
    return endedAtMs ?? nowMs
  }

  func elapsedMs(nowMs: Int64) -> Int64 {
    guard let startedAtMs else { return 0 }
    return max(0, effectiveNowMs(nowMs: nowMs) - startedAtMs)
  }

  func wholeRunTelemetryHz(nowMs: Int64) -> Double? {
    guard let bleStart = bleTrackingStartedAtMs else { return nil }
    let spanMs = max(0, effectiveNowMs(nowMs: nowMs) - bleStart)
    guard spanMs >= Self.minRateElapsedMs else { return nil }
    return Double(telemetryCount) / (Double(spanMs) / 1_000.0)
  }

  func recentTelemetryHz(nowMs: Int64) -> Double? {
    guard let bleStart = bleTrackingStartedAtMs else { return nil }
    let effective = effectiveNowMs(nowMs: nowMs)
    let spanMs = max(0, effective - bleStart)
    guard spanMs >= Self.minRateElapsedMs else { return nil }
    let windowMs = min(spanMs, Self.recentWindowMs)
    let cutoff = effective - Self.recentWindowMs
    var count = 0
    if recentHead < recentTelemetryMs.count {
      for idx in recentHead..<recentTelemetryMs.count {
        let ts = recentTelemetryMs[idx]
        if ts > cutoff && ts <= effective {
          count += 1
        }
      }
    }
    return Double(count) / (Double(windowMs) / 1_000.0)
  }

  func longestBleGapMs(nowMs: Int64) -> Int64? {
    guard let bleStart = bleTrackingStartedAtMs else { return nil }
    let anchor = lastTelemetryAtMs ?? bleStart
    let openGap = max(0, effectiveNowMs(nowMs: nowMs) - anchor)
    return max(maxClosedBleGapMs, openGap)
  }

  func longestGpsGapMs(nowMs: Int64) -> Int64? {
    guard let gpsStart = gpsTrackingStartedAtMs else { return nil }
    let anchor = lastGpsFixAtMs ?? gpsStart
    let openGap = max(0, effectiveNowMs(nowMs: nowMs) - anchor)
    return max(maxClosedGpsGapMs, openGap)
  }

  func batteryDrainPerHourPercent(nowMs: Int64) -> Double? {
    guard let start = batteryStartPercent, let current = batteryCurrentPercent else { return nil }
    let spanMs = elapsedMs(nowMs: nowMs)
    guard spanMs >= Self.minRateElapsedMs else { return nil }
    return (start - current) * 3_600_000.0 / Double(spanMs)
  }

  func snapshot(nowMs: Int64, wallClockMs: Int64) -> WatchSpikeRunSnapshot {
    WatchSpikeRunSnapshot(
      savedAtWallMs: wallClockMs,
      isRunning: isRunning,
      elapsedMs: elapsedMs(nowMs: nowMs),
      wholeRunHz: wholeRunTelemetryHz(nowMs: nowMs),
      recentHz: recentTelemetryHz(nowMs: nowMs),
      telemetryCount: telemetryCount,
      telemetryTimeouts: telemetryTimeouts,
      longestBleGapMs: longestBleGapMs(nowMs: nowMs),
      bleDisconnectCount: bleDisconnectCount,
      gpsFixCount: gpsFixCount,
      longestGpsGapMs: longestGpsGapMs(nowMs: nowMs),
      lastGpsAccuracyM: lastGpsAccuracyM,
      batteryStartPercent: batteryStartPercent,
      batteryCurrentPercent: batteryCurrentPercent,
      batteryDrainPerHourPercent: batteryDrainPerHourPercent(nowMs: nowMs),
      beepEnabled: beepEnabled,
      hapticEnabled: hapticEnabled,
      beepAttempted: beepAttempted,
      beepSucceeded: beepSucceeded,
      beepFailed: beepFailed,
      hapticAttempted: hapticAttempted,
      boardName: boardName,
      transportLabel: transportLabel,
      firmwareVersion: firmwareVersion,
      controllerId: controllerId,
      connectVerifyMs: connectVerifyMs,
      fileSizeBytes: fileSizeBytes,
      fileAckedSizeBytes: fileAckedSizeBytes,
      fileAckMs: fileAckMs,
      fileStatus: fileStatus,
      workoutState: workoutState,
      lastError: lastError,
      watchModel: watchModel,
      watchOsVersion: watchOsVersion
    )
  }

  private mutating func pruneRecent(nowMs: Int64) {
    let cutoff = nowMs - Self.recentWindowMs
    while recentHead < recentTelemetryMs.count && recentTelemetryMs[recentHead] <= cutoff {
      recentHead += 1
    }
    if recentHead > 256 && recentHead * 2 >= recentTelemetryMs.count {
      recentTelemetryMs.removeFirst(recentHead)
      recentHead = 0
    }
  }
}
#endif
