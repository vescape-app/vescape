import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchStandaloneConfig.kt `STANDALONE_COLD_STATE_SETTING_KEYS`
let standaloneColdStateSettingKeys: Set<String> = [
  "selectedBoardId",
  "distanceUnit",
  "temperatureUnit",
  "timeFormat",
  "telemetryPollRateHz",
  "autoRecording",
  "socEstimateWindowSeconds",
  "movingSpeedThresholdKmh",
  "vescFaultCollectionEnabled",
  "boardWarningsEnabled",
  "legalPolicy",
]

private struct StandaloneColdStateContent: Equatable {
  let selectedBoardId: String?
  let settings: StandaloneSettings
  let boards: [StandaloneBoard]
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchStandaloneConfig.kt `buildStandaloneColdState`
/// @platform-diff iOS omits `bleId` because CoreBluetooth peripheral UUIDs are per-device and
/// watchOS matches Boards via `controllerId` (ADR 0066); Android populates `bleId`.
func buildStandaloneColdState(
  settings: [String: Any?],
  boards: [[String: Any?]],
  legalSpeeds: (String) -> LegalPolicySpeeds?,
  enabledAlertRules: (String) throws -> [AlertRule],
  refloatConfigValues: (String) throws -> [String: Any],
  motorConfigValues: (String) throws -> [String: Any],
  revision: Int64,
  generatedAtMs: Int64,
  onConfigReadError: (String, Error) -> Void = { RecordingStorageFailure.reportRead(operation: $0, error: $1) }
) throws -> StandaloneColdState {
  let distance = (settings["distanceUnit"] ?? nil) as? String == "mi" ? "mi" : "km"
  let temperature = (settings["temperatureUnit"] ?? nil) as? String == "fahrenheit" ? "fahrenheit" : "celsius"
  let timeFormat = (settings["timeFormat"] ?? nil) as? String == "12h" ? "12h" : "24h"
  let pollRateHz = intSetting(settings["telemetryPollRateHz"] ?? nil) ?? 20
  let autoRecording = (settings["autoRecording"] ?? nil) as? Bool ?? true
  let socWindow = intSetting(settings["socEstimateWindowSeconds"] ?? nil) ?? 20
  let movingSpeed = doubleSetting(settings["movingSpeedThresholdKmh"] ?? nil) ?? 3.0
  let faultsEnabled = (settings["vescFaultCollectionEnabled"] ?? nil) as? Bool ?? true
  let warningsEnabled = (settings["boardWarningsEnabled"] ?? nil) as? Bool ?? true

  let standaloneSettings = StandaloneSettings(
    units: StandaloneUnits(distance: distance, temperature: temperature, timeFormat: timeFormat),
    pollRateHz: pollRateHz,
    autoRecording: autoRecording,
    socEstimateWindowSeconds: socWindow,
    movingSpeedThresholdKmh: movingSpeed,
    vescFaultCollectionEnabled: faultsEnabled,
    boardWarningsEnabled: warningsEnabled
  )

  let rawSelectedBoardId = (settings["selectedBoardId"] ?? nil) as? String
  let jurisdictionCode = ((settings["legalPolicy"] ?? nil) as? [String: Any])?["jurisdictionCode"] as? String
  let policySpeeds = jurisdictionCode.flatMap(legalSpeeds)

  let activeLinked = boards.filter { board in
    guard (board["deletedAt"] ?? nil) == nil else { return false }
    guard let id = (board["id"] ?? nil) as? String, !id.isEmpty else { return false }
    guard let link = (board["link"] ?? nil) as? [String: Any?] else { return false }
    guard let bleId = (link["bleId"] ?? nil) as? String, !bleId.isEmpty else { return false }
    return BoardTransport.fromBridge(link["transport"] ?? nil) != nil
  }

  let ordered = activeLinked.sorted { lhs, rhs in
    let lhsSelected = ((lhs["id"] ?? nil) as? String) == rawSelectedBoardId
    let rhsSelected = ((rhs["id"] ?? nil) as? String) == rawSelectedBoardId
    if lhsSelected != rhsSelected { return lhsSelected }
    return false
  }

  var standaloneBoards: [StandaloneBoard] = []
  standaloneBoards.reserveCapacity(ordered.count)
  for board in ordered {
    guard
      let boardId = (board["id"] ?? nil) as? String, !boardId.isEmpty,
      let link = (board["link"] ?? nil) as? [String: Any?],
      let transport = BoardTransport.fromBridge(link["transport"] ?? nil)
    else { continue }
    let name = ((board["name"] ?? nil) as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "Board"
    let linkIdentity = LinkIdentity(
      linkVersion: intSetting(link["linkVersion"] ?? nil),
      hasBms: (link["hasBms"] ?? nil) as? Bool,
      firmware: (link["vescFirmwareVersion"] ?? nil) as? String,
      refloatVersion: (link["refloatVersion"] ?? nil) as? String,
      refloatBaseVersion: (link["refloatBaseVersion"] ?? nil) as? String,
      controllerId: (link["controllerId"] ?? nil) as? String
    )
    let legalModeEnabled = ((board["legalMode"] ?? nil) as? [String: Any])?["enabled"] as? Bool ?? false
    let withLegal = withLegalModeOverlay(
      try enabledAlertRules(boardId),
      boardId: boardId,
      enabled: legalModeEnabled,
      warningSpeedKmh: policySpeeds?.warningSpeedKmh,
      limitSpeedKmh: policySpeeds?.limitSpeedKmh
    )
    let refloatValues: [String: Any]
    do {
      refloatValues = try refloatConfigValues(boardId)
    } catch {
      onConfigReadError("standalone_cold_state_refloat_config_read", error)
      refloatValues = [:]
    }
    let motorValues: [String: Any]
    do {
      motorValues = try motorConfigValues(boardId)
    } catch {
      onConfigReadError("standalone_cold_state_motor_config_read", error)
      motorValues = [:]
    }
    let fixedRules = resolveFixedAlertRules(
      withLegal,
      refloatConfigValues: refloatValues,
      motorConfigValues: motorValues
    ).map(StandaloneAlertRule.fromFixed)

    standaloneBoards.append(StandaloneBoard(
      id: boardId,
      name: name,
      bleId: nil,
      transport: transport,
      linkIdentity: linkIdentity,
      batteryConfig: toStandaloneBatteryConfig(board["batteryConfig"] ?? nil),
      lastBattery: toStandaloneLastBattery(board["lastBattery"] ?? nil),
      alertRules: fixedRules
    ))
  }

  let effectiveSelectedBoardId = rawSelectedBoardId.flatMap { selected in
    standaloneBoards.contains(where: { $0.id == selected }) ? selected : nil
  }

  return StandaloneColdState(
    revision: revision,
    generatedAtMs: generatedAtMs,
    selectedBoardId: effectiveSelectedBoardId,
    settings: standaloneSettings,
    boards: standaloneBoards
  )
}

private func intSetting(_ raw: Any?) -> Int? {
  switch raw {
  case let value as Int: return value
  case let value as NSNumber where !(value is Bool): return value.intValue
  default: return nil
  }
}

private func doubleSetting(_ raw: Any?) -> Double? {
  let value: Double?
  switch raw {
  case let d as Double: value = d
  case let n as NSNumber where !(n is Bool): value = n.doubleValue
  default: value = nil
  }
  return value.flatMap { $0.isFinite ? $0 : nil }
}

private func longSetting(_ raw: Any?) -> Int64? {
  switch raw {
  case let value as Int64: return value
  case let value as Int: return Int64(value)
  case let value as NSNumber where !(value is Bool): return value.int64Value
  default: return nil
  }
}

private func toStandaloneBatteryConfig(_ raw: Any?) -> StandaloneBatteryConfig? {
  guard let map = raw as? [String: Any?], let mode = (map["mode"] ?? nil) as? String else { return nil }
  switch mode {
  case "preset":
    guard
      let cellPresetId = (map["cellPresetId"] ?? nil) as? String, !cellPresetId.isEmpty,
      let seriesCount = intSetting(map["seriesCount"] ?? nil), seriesCount >= 1,
      let parallelCount = intSetting(map["parallelCount"] ?? nil), parallelCount >= 1
    else { return nil }
    return .preset(cellPresetId: cellPresetId, seriesCount: seriesCount, parallelCount: parallelCount)
  case "manual":
    guard
      let minVoltage = doubleSetting(map["minVoltage"] ?? nil),
      let maxVoltage = doubleSetting(map["maxVoltage"] ?? nil),
      maxVoltage > minVoltage
    else { return nil }
    return .manual(minVoltage: minVoltage, maxVoltage: maxVoltage)
  default:
    return nil
  }
}

private func toStandaloneLastBattery(_ raw: Any?) -> StandaloneLastBattery? {
  guard
    let map = raw as? [String: Any?],
    let percent = doubleSetting(map["percent"] ?? nil),
    let at = longSetting(map["at"] ?? nil)
  else { return nil }
  let voltage = doubleSetting(map["voltage"] ?? nil)
  return StandaloneLastBattery(percent: percent, voltage: voltage, at: at)
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchStandaloneListenerService.kt `handleStandaloneClockPing`
func handleStandaloneClockPing(
  _ data: Data,
  nowMs: () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
) -> Data? {
  // intentional-suppression: a malformed watch ping gets no pong, the caller sends an empty reply or none
  guard let ping = try? StandaloneMessageCodec.decodeClockPing(data) else { return nil }
  // intentional-suppression: an unencodable pong is not sent, the caller sends an empty reply or none
  return try? StandaloneMessageCodec.encodeClockPong(
    ClockPong(watchSentAtMs: ping.watchSentAtMs, phoneAtMs: nowMs())
  )
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchStandaloneConfig.kt `WatchStandaloneConfigPusher`
final class WatchStandaloneColdStatePusher {
  private let canPush: () -> Bool
  private let load: (Int64, Int64) throws -> StandaloneColdState?
  private let write: (Data) -> Void
  private let record: (String, [String: Any?]) -> Void
  private let nowMs: () -> Int64
  private let maxBytes: Int
  private let schedule: (@escaping () -> Void) -> Void

  private let stateLock = NSLock()
  private var pending = false
  private var running = false
  private var lastPushedContent: StandaloneColdStateContent?
  private var lastRevision: Int64 = 0

  init(
    canPush: @escaping () -> Bool = { true },
    load: @escaping (Int64, Int64) throws -> StandaloneColdState?,
    write: @escaping (Data) -> Void,
    record: @escaping (String, [String: Any?]) -> Void,
    nowMs: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) },
    maxBytes: Int = standaloneColdStateSoftCapBytes,
    schedule: @escaping (@escaping () -> Void) -> Void = { $0() }
  ) {
    self.canPush = canPush
    self.load = load
    self.write = write
    self.record = record
    self.nowMs = nowMs
    self.maxBytes = maxBytes
    self.schedule = schedule
  }

  func push() {
    guard canPush() else { return }
    stateLock.lock()
    pending = true
    if running {
      stateLock.unlock()
      return
    }
    running = true
    stateLock.unlock()
    schedule { [weak self] in
      self?.drain()
    }
  }

  private func drain() {
    while true {
      stateLock.lock()
      guard pending else {
        running = false
        stateLock.unlock()
        return
      }
      pending = false
      stateLock.unlock()
      runOnce()
    }
  }

  private func runOnce() {
    guard canPush() else { return }
    let now = nowMs()
    let nextRevision = max(lastRevision + 1, now)
    let state: StandaloneColdState
    do {
      guard let loaded = try load(nextRevision, now) else { return }
      state = loaded
    } catch {
      RecordingStorageFailure.reportRead(operation: "standalone_cold_state_read", error: error)
      return
    }
    let content = StandaloneColdStateContent(
      selectedBoardId: state.selectedBoardId,
      settings: state.settings,
      boards: state.boards
    )
    if content == lastPushedContent { return }
    let encoded: StandaloneColdStateEncodeResult
    do {
      encoded = try StandaloneColdStateCodec.encodeFittingCap(state, maxBytes: maxBytes)
    } catch {
      record("standalone_cold_state_encode_failed", ["error": error.localizedDescription])
      return
    }
    if !encoded.droppedBoardIds.isEmpty || encoded.exceedsCap {
      record(
        "standalone_cold_state_cap",
        [
          "bytes": encoded.bytes.count,
          "maxBytes": maxBytes,
          "droppedBoardIds": encoded.droppedBoardIds.joined(separator: ","),
          "exceedsCap": encoded.exceedsCap,
        ]
      )
    }
    write(encoded.bytes)
    lastPushedContent = content
    lastRevision = nextRevision
  }
}
