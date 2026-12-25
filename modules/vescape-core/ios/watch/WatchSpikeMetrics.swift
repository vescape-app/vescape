#if DEBUG
import Darwin
import Foundation
import os

enum WatchSpikeClock {
  static let clockId: clockid_t = CLOCK_MONOTONIC_RAW

  static func monotonicNowMs() -> Int64 {
    Int64(clock_gettime_nsec_np(clockId) / 1_000_000)
  }

  static func wallClockMs() -> Int64 {
    Int64(Date().timeIntervalSince1970 * 1_000)
  }
}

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
  static let summarySentAtWallMsKey = "watchSpikeSummarySentAtWallMs"
  static let summaryIdKey = "watchSpikeSummaryId"
}

struct WatchSpikePollHealth: Equatable {
  static let defaultReconnectThreshold = 5

  let reconnectThreshold: Int
  private(set) var consecutiveTimeouts = 0

  init(reconnectThreshold: Int = Self.defaultReconnectThreshold) {
    self.reconnectThreshold = max(1, reconnectThreshold)
  }

  mutating func recordReply() {
    consecutiveTimeouts = 0
  }

  mutating func recordTimeout() -> Bool {
    consecutiveTimeouts += 1
    return consecutiveTimeouts >= reconnectThreshold
  }

  mutating func reset() {
    consecutiveTimeouts = 0
  }
}

struct WatchSpikeRunSnapshot: Codable, Equatable {
  let runId: String?
  let savedAtWallMs: Int64
  let isRunning: Bool
  let elapsedMs: Int64
  let wholeRunHz: Double?
  let recentHz: Double?
  let telemetryCount: Int
  let telemetryTimeouts: Int
  let longestBleGapMs: Int64?
  let bleDisconnectCount: Int
  let bleForcedReconnectCount: Int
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
  let fileTransferId: String?
  let fileSizeBytes: Int?
  let fileSentAtWallMs: Int64?
  let fileAckedSizeBytes: Int?
  let fileAckMs: Int64?
  let fileStatus: String
  let workoutState: String
  let lastError: String?
  let watchModel: String?
  let watchOsVersion: String?

  init(
    runId: String? = nil,
    savedAtWallMs: Int64,
    isRunning: Bool,
    elapsedMs: Int64,
    wholeRunHz: Double?,
    recentHz: Double?,
    telemetryCount: Int,
    telemetryTimeouts: Int,
    longestBleGapMs: Int64?,
    bleDisconnectCount: Int,
    bleForcedReconnectCount: Int = 0,
    gpsFixCount: Int,
    longestGpsGapMs: Int64?,
    lastGpsAccuracyM: Double?,
    batteryStartPercent: Double?,
    batteryCurrentPercent: Double?,
    batteryDrainPerHourPercent: Double?,
    beepEnabled: Bool,
    hapticEnabled: Bool,
    beepAttempted: Int,
    beepSucceeded: Int,
    beepFailed: Int,
    hapticAttempted: Int,
    boardName: String?,
    transportLabel: String?,
    firmwareVersion: String?,
    controllerId: String?,
    connectVerifyMs: Int64?,
    fileTransferId: String? = nil,
    fileSizeBytes: Int?,
    fileSentAtWallMs: Int64? = nil,
    fileAckedSizeBytes: Int?,
    fileAckMs: Int64?,
    fileStatus: String,
    workoutState: String,
    lastError: String?,
    watchModel: String?,
    watchOsVersion: String?
  ) {
    self.runId = runId
    self.savedAtWallMs = savedAtWallMs
    self.isRunning = isRunning
    self.elapsedMs = elapsedMs
    self.wholeRunHz = wholeRunHz
    self.recentHz = recentHz
    self.telemetryCount = telemetryCount
    self.telemetryTimeouts = telemetryTimeouts
    self.longestBleGapMs = longestBleGapMs
    self.bleDisconnectCount = bleDisconnectCount
    self.bleForcedReconnectCount = bleForcedReconnectCount
    self.gpsFixCount = gpsFixCount
    self.longestGpsGapMs = longestGpsGapMs
    self.lastGpsAccuracyM = lastGpsAccuracyM
    self.batteryStartPercent = batteryStartPercent
    self.batteryCurrentPercent = batteryCurrentPercent
    self.batteryDrainPerHourPercent = batteryDrainPerHourPercent
    self.beepEnabled = beepEnabled
    self.hapticEnabled = hapticEnabled
    self.beepAttempted = beepAttempted
    self.beepSucceeded = beepSucceeded
    self.beepFailed = beepFailed
    self.hapticAttempted = hapticAttempted
    self.boardName = boardName
    self.transportLabel = transportLabel
    self.firmwareVersion = firmwareVersion
    self.controllerId = controllerId
    self.connectVerifyMs = connectVerifyMs
    self.fileTransferId = fileTransferId
    self.fileSizeBytes = fileSizeBytes
    self.fileSentAtWallMs = fileSentAtWallMs
    self.fileAckedSizeBytes = fileAckedSizeBytes
    self.fileAckMs = fileAckMs
    self.fileStatus = fileStatus
    self.workoutState = workoutState
    self.lastError = lastError
    self.watchModel = watchModel
    self.watchOsVersion = watchOsVersion
  }

  init(from decoder: Decoder) throws {
    let c = try decoder.container(keyedBy: CodingKeys.self)
    runId = try c.decodeIfPresent(String.self, forKey: .runId)
    savedAtWallMs = try c.decode(Int64.self, forKey: .savedAtWallMs)
    isRunning = try c.decode(Bool.self, forKey: .isRunning)
    elapsedMs = try c.decode(Int64.self, forKey: .elapsedMs)
    wholeRunHz = try c.decodeIfPresent(Double.self, forKey: .wholeRunHz)
    recentHz = try c.decodeIfPresent(Double.self, forKey: .recentHz)
    telemetryCount = try c.decode(Int.self, forKey: .telemetryCount)
    telemetryTimeouts = try c.decode(Int.self, forKey: .telemetryTimeouts)
    longestBleGapMs = try c.decodeIfPresent(Int64.self, forKey: .longestBleGapMs)
    bleDisconnectCount = try c.decode(Int.self, forKey: .bleDisconnectCount)
    bleForcedReconnectCount = try c.decodeIfPresent(Int.self, forKey: .bleForcedReconnectCount) ?? 0
    gpsFixCount = try c.decode(Int.self, forKey: .gpsFixCount)
    longestGpsGapMs = try c.decodeIfPresent(Int64.self, forKey: .longestGpsGapMs)
    lastGpsAccuracyM = try c.decodeIfPresent(Double.self, forKey: .lastGpsAccuracyM)
    batteryStartPercent = try c.decodeIfPresent(Double.self, forKey: .batteryStartPercent)
    batteryCurrentPercent = try c.decodeIfPresent(Double.self, forKey: .batteryCurrentPercent)
    batteryDrainPerHourPercent = try c.decodeIfPresent(Double.self, forKey: .batteryDrainPerHourPercent)
    beepEnabled = try c.decode(Bool.self, forKey: .beepEnabled)
    hapticEnabled = try c.decode(Bool.self, forKey: .hapticEnabled)
    beepAttempted = try c.decode(Int.self, forKey: .beepAttempted)
    beepSucceeded = try c.decode(Int.self, forKey: .beepSucceeded)
    beepFailed = try c.decode(Int.self, forKey: .beepFailed)
    hapticAttempted = try c.decode(Int.self, forKey: .hapticAttempted)
    boardName = try c.decodeIfPresent(String.self, forKey: .boardName)
    transportLabel = try c.decodeIfPresent(String.self, forKey: .transportLabel)
    firmwareVersion = try c.decodeIfPresent(String.self, forKey: .firmwareVersion)
    controllerId = try c.decodeIfPresent(String.self, forKey: .controllerId)
    connectVerifyMs = try c.decodeIfPresent(Int64.self, forKey: .connectVerifyMs)
    fileTransferId = try c.decodeIfPresent(String.self, forKey: .fileTransferId)
    fileSizeBytes = try c.decodeIfPresent(Int.self, forKey: .fileSizeBytes)
    fileSentAtWallMs = try c.decodeIfPresent(Int64.self, forKey: .fileSentAtWallMs)
    fileAckedSizeBytes = try c.decodeIfPresent(Int.self, forKey: .fileAckedSizeBytes)
    fileAckMs = try c.decodeIfPresent(Int64.self, forKey: .fileAckMs)
    fileStatus = try c.decode(String.self, forKey: .fileStatus)
    workoutState = try c.decode(String.self, forKey: .workoutState)
    lastError = try c.decodeIfPresent(String.self, forKey: .lastError)
    watchModel = try c.decodeIfPresent(String.self, forKey: .watchModel)
    watchOsVersion = try c.decodeIfPresent(String.self, forKey: .watchOsVersion)
  }

  func applyingFileTransferFinished(
    id: String,
    errorMessage: String?,
    wallClockMs: Int64
  ) -> WatchSpikeRunSnapshot? {
    guard fileTransferId == id else { return nil }
    let nextStatus: String
    let nextError: String?
    if let errorMessage {
      nextStatus = "send err"
      nextError = "File: \(errorMessage)"
    } else if fileAckMs == nil {
      nextStatus = "sent, waiting ack"
      nextError = lastError
    } else {
      return nil
    }
    return replacingFileState(
      savedAtWallMs: wallClockMs,
      fileAckedSizeBytes: fileAckedSizeBytes,
      fileAckMs: fileAckMs,
      fileStatus: nextStatus,
      lastError: nextError
    )
  }

  func applyingFileAck(
    id: String,
    receivedBytes: Int,
    sizeMatched: Bool,
    errorMessage: String?,
    wallClockMs: Int64
  ) -> WatchSpikeRunSnapshot? {
    guard fileTransferId == id, fileAckMs == nil else { return nil }
    let ackMs = fileSentAtWallMs.map { max(0, wallClockMs - $0) } ?? 0
    let nextStatus: String
    let nextError: String?
    if let errorMessage, !errorMessage.isEmpty {
      nextStatus = "phone err"
      nextError = "File: \(errorMessage)"
    } else if sizeMatched && fileSizeBytes == receivedBytes {
      nextStatus = "acked ok"
      nextError = lastError
    } else {
      nextStatus = "size mismatch"
      nextError = "File: expected \(fileSizeBytes ?? -1) B, phone got \(receivedBytes) B"
    }
    return replacingFileState(
      savedAtWallMs: wallClockMs,
      fileAckedSizeBytes: receivedBytes,
      fileAckMs: ackMs,
      fileStatus: nextStatus,
      lastError: nextError
    )
  }

  private func replacingFileState(
    savedAtWallMs: Int64,
    fileAckedSizeBytes: Int?,
    fileAckMs: Int64?,
    fileStatus: String,
    lastError: String?
  ) -> WatchSpikeRunSnapshot {
    WatchSpikeRunSnapshot(
      runId: runId,
      savedAtWallMs: savedAtWallMs,
      isRunning: isRunning,
      elapsedMs: elapsedMs,
      wholeRunHz: wholeRunHz,
      recentHz: recentHz,
      telemetryCount: telemetryCount,
      telemetryTimeouts: telemetryTimeouts,
      longestBleGapMs: longestBleGapMs,
      bleDisconnectCount: bleDisconnectCount,
      bleForcedReconnectCount: bleForcedReconnectCount,
      gpsFixCount: gpsFixCount,
      longestGpsGapMs: longestGpsGapMs,
      lastGpsAccuracyM: lastGpsAccuracyM,
      batteryStartPercent: batteryStartPercent,
      batteryCurrentPercent: batteryCurrentPercent,
      batteryDrainPerHourPercent: batteryDrainPerHourPercent,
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
      fileTransferId: fileTransferId,
      fileSizeBytes: fileSizeBytes,
      fileSentAtWallMs: fileSentAtWallMs,
      fileAckedSizeBytes: fileAckedSizeBytes,
      fileAckMs: fileAckMs,
      fileStatus: fileStatus,
      workoutState: workoutState,
      lastError: lastError,
      watchModel: watchModel,
      watchOsVersion: watchOsVersion
    )
  }

  func formattedSummary() -> String {
    let lines: [String] = [
      "Vescape WatchOS Spike Summary",
      "runId: \(runId ?? "none"), savedAtWallMs: \(savedAtWallMs)",
      "device: \(watchModel ?? "unknown") (watchOS \(watchOsVersion ?? "unknown"))",
      "state: \(isRunning ? "running" : "stopped"), workout: \(workoutState)",
      "elapsed: \(WatchSpikeFormatting.duration(ms: elapsedMs)) (\(elapsedMs) ms)",
      "board: \(boardName ?? "--"), transport: \(transportLabel ?? "--")",
      "firmware: \(firmwareVersion ?? "--")",
      "controllerId: \(controllerId ?? "--")",
      "tapToVerified: \(connectVerifyMs.map { "\($0) ms" } ?? "--")",
      "bleHz: whole=\(WatchSpikeFormatting.hz(wholeRunHz)) recent10s=\(WatchSpikeFormatting.hz(recentHz)) frames=\(telemetryCount) timeouts=\(telemetryTimeouts)",
      "bleGapMax: \(WatchSpikeFormatting.gap(ms: longestBleGapMs)), disconnects: \(bleDisconnectCount), forcedReconnects: \(bleForcedReconnectCount)",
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

enum WatchSpikeExportKind: Equatable {
  case liveRun
  case finishedRun
  case recoveredRun
  case lastSavedRun
  case previousRun
  case liveStatus

  var label: String {
    switch self {
    case .liveRun: return "Live Run"
    case .finishedRun: return "Finished Run"
    case .recoveredRun: return "Recovered Run"
    case .lastSavedRun: return "Last Saved Run"
    case .previousRun: return "Previous Run"
    case .liveStatus: return "Live Status"
    }
  }
}

struct WatchSpikeExportSelection: Equatable {
  let kind: WatchSpikeExportKind
  let snapshot: WatchSpikeRunSnapshot
}

struct WatchSpikeRunStore {
  static let currentFilename = "watch-spike-last-run.json"
  static let previousFilename = "watch-spike-previous-run.json"
  private static let log = Logger(subsystem: "app.vescape.core", category: "WatchSpikeRunStore")

  private enum LoadOutcome {
    case loaded(WatchSpikeRunSnapshot)
    case missing
    case failed(String)
  }

  private let directory: URL?
  private(set) var savedRun: WatchSpikeRunSnapshot?
  private(set) var previousRun: WatchSpikeRunSnapshot?
  private(set) var activeSessionRunId: String?
  private(set) var lastError: String?
  private(set) var hasUnreadableSavedRun = false
  private(set) var hasUnreadablePreviousRun = false

  var hasSessionRun: Bool { activeSessionRunId != nil }

  func isTrackingRun(_ runId: String?) -> Bool {
    guard let activeId = activeSessionRunId, let runId else { return false }
    return activeId == runId
  }

  init(directory: URL? = Self.defaultDirectory()) {
    self.directory = directory
    guard let directory else {
      let message = "Save: storage directory unavailable"
      Self.log.error("[WatchSpike] \(message, privacy: .public)")
      self.lastError = message
      return
    }
    switch Self.load(from: directory.appendingPathComponent(Self.currentFilename), label: "saved run") {
    case .loaded(let snap):
      self.savedRun = snap
    case .missing:
      self.savedRun = nil
    case .failed(let message):
      self.savedRun = nil
      self.hasUnreadableSavedRun = true
      self.lastError = message
    }
    switch Self.load(from: directory.appendingPathComponent(Self.previousFilename), label: "previous run") {
    case .loaded(let snap):
      self.previousRun = snap
    case .missing:
      self.previousRun = nil
    case .failed(let message):
      self.previousRun = nil
      self.hasUnreadablePreviousRun = true
      if self.lastError == nil {
        self.lastError = message
      }
    }
  }

  @discardableResult
  mutating func beginNewRun(_ snapshot: WatchSpikeRunSnapshot) -> Bool {
    if let existing = savedRun, existing.runId != snapshot.runId {
      if let error = Self.write(existing, to: previousRunURL, action: "archive previous run") {
        lastError = error
        return false
      }
      previousRun = existing
      hasUnreadablePreviousRun = false
      savedRun = nil
    } else if hasUnreadableSavedRun, let currentURL = currentRunURL {
      if let error = Self.quarantineUnreadableFile(at: currentURL, savedAtWallMs: snapshot.savedAtWallMs) {
        lastError = error
        return false
      }
      hasUnreadableSavedRun = false
    }
    activeSessionRunId = snapshot.runId
    if let error = Self.write(snapshot, to: currentRunURL, action: "save run") {
      lastError = error
      return false
    }
    savedRun = snapshot
    lastError = nil
    return true
  }

  @discardableResult
  mutating func persistActiveOrFinishedRun(_ snapshot: WatchSpikeRunSnapshot) -> Bool {
    guard let activeId = activeSessionRunId, snapshot.runId == activeId else { return false }
    if let error = Self.write(snapshot, to: currentRunURL, action: "save run") {
      lastError = error
      return false
    }
    savedRun = snapshot
    lastError = nil
    return true
  }

  @discardableResult
  mutating func applyLateFileTransferFinished(
    id: String,
    errorMessage: String?,
    wallClockMs: Int64
  ) -> Bool {
    if let updated = savedRun?.applyingFileTransferFinished(
      id: id,
      errorMessage: errorMessage,
      wallClockMs: wallClockMs
    ) {
      savedRun = updated
      if let error = Self.write(updated, to: currentRunURL, action: "save file status") {
        lastError = error
      } else {
        lastError = nil
      }
      return true
    }
    if let updated = previousRun?.applyingFileTransferFinished(
      id: id,
      errorMessage: errorMessage,
      wallClockMs: wallClockMs
    ) {
      previousRun = updated
      if let error = Self.write(updated, to: previousRunURL, action: "save previous file status") {
        lastError = error
      } else {
        lastError = nil
      }
      return true
    }
    return false
  }

  @discardableResult
  mutating func applyLateFileAck(
    id: String,
    receivedBytes: Int,
    sizeMatched: Bool,
    errorMessage: String?,
    wallClockMs: Int64
  ) -> Bool {
    if let updated = savedRun?.applyingFileAck(
      id: id,
      receivedBytes: receivedBytes,
      sizeMatched: sizeMatched,
      errorMessage: errorMessage,
      wallClockMs: wallClockMs
    ) {
      savedRun = updated
      if let error = Self.write(updated, to: currentRunURL, action: "save file ack") {
        lastError = error
      } else {
        lastError = nil
      }
      return true
    }
    if let updated = previousRun?.applyingFileAck(
      id: id,
      receivedBytes: receivedBytes,
      sizeMatched: sizeMatched,
      errorMessage: errorMessage,
      wallClockMs: wallClockMs
    ) {
      previousRun = updated
      if let error = Self.write(updated, to: previousRunURL, action: "save previous file ack") {
        lastError = error
      } else {
        lastError = nil
      }
      return true
    }
    return false
  }

  func primaryExportTarget(currentSnapshot: WatchSpikeRunSnapshot) -> WatchSpikeExportSelection {
    if activeSessionRunId != nil {
      return WatchSpikeExportSelection(
        kind: currentSnapshot.isRunning ? .liveRun : .finishedRun,
        snapshot: currentSnapshot
      )
    }
    if let saved = savedRun {
      return WatchSpikeExportSelection(
        kind: saved.isRunning ? .recoveredRun : .lastSavedRun,
        snapshot: saved
      )
    }
    return WatchSpikeExportSelection(kind: .liveStatus, snapshot: currentSnapshot)
  }

  private var currentRunURL: URL? {
    directory?.appendingPathComponent(Self.currentFilename)
  }

  private var previousRunURL: URL? {
    directory?.appendingPathComponent(Self.previousFilename)
  }

  static func defaultDirectory() -> URL? {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
  }

  private static func load(from url: URL, label: String) -> LoadOutcome {
    let data: Data
    do {
      data = try Data(contentsOf: url)
    } catch {
      if isMissingFileError(error) {
        return .missing
      }
      let message = "Load \(label): \(error.localizedDescription)"
      log.error("[WatchSpike] \(message, privacy: .public)")
      return .failed(message)
    }
    do {
      let snapshot = try JSONDecoder().decode(WatchSpikeRunSnapshot.self, from: data)
      return .loaded(snapshot)
    } catch {
      let message = "Load \(label): \(error.localizedDescription)"
      log.error("[WatchSpike] \(message, privacy: .public)")
      return .failed(message)
    }
  }

  private static func write(
    _ snapshot: WatchSpikeRunSnapshot,
    to url: URL?,
    action: String
  ) -> String? {
    guard let url else {
      let message = "Save: \(action) failed: storage directory unavailable"
      log.error("[WatchSpike] \(message, privacy: .public)")
      return message
    }
    do {
      let dir = url.deletingLastPathComponent()
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      let data = try JSONEncoder().encode(snapshot)
      try data.write(to: url, options: .atomic)
      return nil
    } catch {
      let message = "Save: \(action) failed: \(error.localizedDescription)"
      log.error("[WatchSpike] \(message, privacy: .public)")
      return message
    }
  }

  private static func quarantineUnreadableFile(at url: URL, savedAtWallMs: Int64) -> String? {
    let dir = url.deletingLastPathComponent()
    let backupName = "watch-spike-unreadable-run-\(savedAtWallMs)-\(UUID().uuidString.prefix(8)).json"
    let backupURL = dir.appendingPathComponent(backupName)
    do {
      try FileManager.default.moveItem(at: url, to: backupURL)
      log.warning("[WatchSpike] moved unreadable saved run to \(backupName, privacy: .public)")
      return nil
    } catch {
      let message = "Save: preserve unreadable run failed: \(error.localizedDescription)"
      log.error("[WatchSpike] \(message, privacy: .public)")
      return message
    }
  }

  private static func isMissingFileError(_ error: Error) -> Bool {
    let nsError = error as NSError
    if let underlying = nsError.userInfo[NSUnderlyingErrorKey] as? NSError,
       underlying.domain == NSPOSIXErrorDomain
    {
      return underlying.code == Int(ENOENT)
    }
    if nsError.domain == NSPOSIXErrorDomain {
      return nsError.code == Int(ENOENT)
    }
    if nsError.domain == NSCocoaErrorDomain {
      return nsError.code == CocoaError.fileReadNoSuchFile.rawValue
        || nsError.code == CocoaError.fileNoSuchFile.rawValue
    }
    return false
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

  static func wallTime(ms: Int64) -> String {
    let date = Date(timeIntervalSince1970: Double(ms) / 1_000.0)
    let formatter = DateFormatter()
    formatter.dateFormat = "HH:mm:ss"
    return formatter.string(from: date)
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

  private(set) var runId: String?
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
  private(set) var bleForcedReconnectCount = 0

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
  private(set) var fileSentAtWallMs: Int64?
  private(set) var fileAckedSizeBytes: Int?
  private(set) var fileAckMs: Int64?
  var fileStatus = "idle"

  var workoutState = "not started"
  var lastError: String?
  var watchModel: String?
  var watchOsVersion: String?

  mutating func startRun(
    id: String = UUID().uuidString,
    nowMs: Int64,
    batteryPercent: Double?,
    bleAlreadyPolling: Bool
  ) {
    runId = id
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
    bleForcedReconnectCount = 0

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

    fileTransferId = nil
    fileSizeBytes = nil
    fileSentAtMs = nil
    fileSentAtWallMs = nil
    fileAckedSizeBytes = nil
    fileAckMs = nil
    fileStatus = "idle"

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

  mutating func recordBleForcedReconnect() {
    guard isRunning else { return }
    bleForcedReconnectCount += 1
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

  mutating func beginFileTransfer(
    id: String,
    sizeBytes: Int,
    nowMs: Int64,
    wallClockMs: Int64? = nil
  ) {
    fileTransferId = id
    fileSizeBytes = sizeBytes
    fileSentAtMs = nowMs
    fileSentAtWallMs = wallClockMs
    fileAckedSizeBytes = nil
    fileAckMs = nil
    fileStatus = "sending"
  }

  @discardableResult
  mutating func recordFileTransferFinished(id: String, errorMessage: String?) -> Bool {
    guard fileTransferId == id else { return false }
    if let errorMessage {
      fileStatus = "send err"
      lastError = "File: \(errorMessage)"
    } else if fileAckMs == nil {
      fileStatus = "sent, waiting ack"
    }
    return true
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
      runId: runId,
      savedAtWallMs: wallClockMs,
      isRunning: isRunning,
      elapsedMs: elapsedMs(nowMs: nowMs),
      wholeRunHz: wholeRunTelemetryHz(nowMs: nowMs),
      recentHz: recentTelemetryHz(nowMs: nowMs),
      telemetryCount: telemetryCount,
      telemetryTimeouts: telemetryTimeouts,
      longestBleGapMs: longestBleGapMs(nowMs: nowMs),
      bleDisconnectCount: bleDisconnectCount,
      bleForcedReconnectCount: bleForcedReconnectCount,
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
      fileTransferId: fileTransferId,
      fileSizeBytes: fileSizeBytes,
      fileSentAtWallMs: fileSentAtWallMs,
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
