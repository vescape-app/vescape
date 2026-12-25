import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneUnits`
public struct StandaloneUnits: Equatable, Sendable {
  public let distance: String
  public let temperature: String
  public let timeFormat: String

  public init(
    distance: String = "km",
    temperature: String = "celsius",
    timeFormat: String = "24h"
  ) {
    self.distance = distance
    self.temperature = temperature
    self.timeFormat = timeFormat
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneSettings`
public struct StandaloneSettings: Equatable, Sendable {
  public let units: StandaloneUnits
  public let pollRateHz: Int
  public let autoRecording: Bool
  public let socEstimateWindowSeconds: Int
  public let movingSpeedThresholdKmh: Double
  public let vescFaultCollectionEnabled: Bool
  public let boardWarningsEnabled: Bool

  public init(
    units: StandaloneUnits = StandaloneUnits(),
    pollRateHz: Int = 20,
    autoRecording: Bool = true,
    socEstimateWindowSeconds: Int = 20,
    movingSpeedThresholdKmh: Double = 3.0,
    vescFaultCollectionEnabled: Bool = true,
    boardWarningsEnabled: Bool = true
  ) {
    self.units = units
    self.pollRateHz = pollRateHz
    self.autoRecording = autoRecording
    self.socEstimateWindowSeconds = socEstimateWindowSeconds
    self.movingSpeedThresholdKmh = movingSpeedThresholdKmh
    self.vescFaultCollectionEnabled = vescFaultCollectionEnabled
    self.boardWarningsEnabled = boardWarningsEnabled
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneBatteryConfig`
public enum StandaloneBatteryConfig: Equatable, Sendable {
  case preset(cellPresetId: String, seriesCount: Int, parallelCount: Int)
  case manual(minVoltage: Double, maxVoltage: Double)

  public func toEstimatorMap() -> [String: Any?] {
    switch self {
    case .preset(let cellPresetId, let seriesCount, let parallelCount):
      return [
        "mode": "preset",
        "cellPresetId": cellPresetId,
        "seriesCount": seriesCount,
        "parallelCount": parallelCount,
      ]
    case .manual(let minVoltage, let maxVoltage):
      return [
        "mode": "manual",
        "minVoltage": minVoltage,
        "maxVoltage": maxVoltage,
      ]
    }
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneLastBattery`
public struct StandaloneLastBattery: Equatable, Sendable {
  public let percent: Double
  public let voltage: Double?
  public let at: Int64

  public init(percent: Double, voltage: Double? = nil, at: Int64) {
    self.percent = percent
    self.voltage = voltage
    self.at = at
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneLastOdometer`
public struct StandaloneLastOdometer: Equatable, Sendable {
  public let meters: Double
  public let at: Int64

  public init(meters: Double, at: Int64) {
    self.meters = meters
    self.at = at
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneAlertRule`
public struct StandaloneAlertRule: Equatable, Sendable {
  public let id: String
  public let controlId: String
  public let threshold: Double
  public let thresholdMax: Double?
  public let spec: String
  public let repeatEverySeconds: Int64?

  public init(
    id: String,
    controlId: String,
    threshold: Double,
    thresholdMax: Double? = nil,
    spec: String,
    repeatEverySeconds: Int64? = nil
  ) {
    self.id = id
    self.controlId = controlId
    self.threshold = threshold
    self.thresholdMax = thresholdMax
    self.spec = spec
    self.repeatEverySeconds = repeatEverySeconds
  }

  public func toAlertRule(boardId: String) -> AlertRule {
    AlertRule(
      boardId: boardId,
      id: id,
      controlId: controlId,
      threshold: threshold,
      thresholdMax: thresholdMax,
      thresholdKind: "fixed",
      enabled: true,
      spec: spec,
      createdAt: 0,
      repeatEverySeconds: repeatEverySeconds
    )
  }

  public static func fromFixed(_ rule: AlertRule) -> StandaloneAlertRule {
    StandaloneAlertRule(
      id: rule.id,
      controlId: rule.controlId,
      threshold: rule.threshold,
      thresholdMax: rule.thresholdMax,
      spec: rule.spec,
      repeatEverySeconds: rule.repeatEverySeconds
    )
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneBoard`
public struct StandaloneBoard: Equatable, Sendable {
  public let id: String
  public let name: String
  public let bleId: String?
  public let transport: BoardTransport
  public let linkIdentity: LinkIdentity
  public let batteryConfig: StandaloneBatteryConfig?
  public let lastBattery: StandaloneLastBattery?
  public let alertRules: [StandaloneAlertRule]

  public var controllerId: String? { linkIdentity.controllerId }

  public init(
    id: String,
    name: String,
    bleId: String? = nil,
    transport: BoardTransport,
    linkIdentity: LinkIdentity,
    batteryConfig: StandaloneBatteryConfig? = nil,
    lastBattery: StandaloneLastBattery? = nil,
    alertRules: [StandaloneAlertRule] = []
  ) {
    self.id = id
    self.name = name
    self.bleId = bleId
    self.transport = transport
    self.linkIdentity = linkIdentity
    self.batteryConfig = batteryConfig
    self.lastBattery = lastBattery
    self.alertRules = alertRules
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneColdState`
public struct StandaloneColdState: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let revision: Int64
  public let generatedAtMs: Int64
  public let selectedBoardId: String?
  public let settings: StandaloneSettings
  public let boards: [StandaloneBoard]

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    revision: Int64,
    generatedAtMs: Int64,
    selectedBoardId: String?,
    settings: StandaloneSettings,
    boards: [StandaloneBoard]
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.revision = revision
    self.generatedAtMs = generatedAtMs
    self.selectedBoardId = selectedBoardId
    self.settings = settings
    self.boards = boards
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneColdStateEncodeResult`
public struct StandaloneColdStateEncodeResult: Equatable, Sendable {
  public let bytes: Data
  public let state: StandaloneColdState
  public let droppedBoardIds: [String]
  public let exceedsCap: Bool

  public init(
    bytes: Data,
    state: StandaloneColdState,
    droppedBoardIds: [String],
    exceedsCap: Bool
  ) {
    self.bytes = bytes
    self.state = state
    self.droppedBoardIds = droppedBoardIds
    self.exceedsCap = exceedsCap
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneColdState.kt `StandaloneColdStateCodec`
public enum StandaloneColdStateCodec {
  public static func encode(_ state: StandaloneColdState) throws -> Data {
    try encodeStandaloneJSON(WireColdState(state))
  }

  public static func encodeFittingCap(
    _ state: StandaloneColdState,
    maxBytes: Int = standaloneColdStateSoftCapBytes
  ) throws -> StandaloneColdStateEncodeResult {
    var current = state
    var encoded = try encode(current)
    if encoded.count <= maxBytes {
      return StandaloneColdStateEncodeResult(
        bytes: encoded,
        state: current,
        droppedBoardIds: [],
        exceedsCap: false
      )
    }
    var dropped: [String] = []
    var remaining = current.boards
    while encoded.count > maxBytes {
      guard let dropIndex = remaining.lastIndex(where: { $0.id != current.selectedBoardId }) else { break }
      dropped.append(remaining.remove(at: dropIndex).id)
      current = StandaloneColdState(
        schemaVersion: current.schemaVersion,
        minReaderVersion: current.minReaderVersion,
        revision: current.revision,
        generatedAtMs: current.generatedAtMs,
        selectedBoardId: current.selectedBoardId,
        settings: current.settings,
        boards: remaining
      )
      encoded = try encode(current)
    }
    return StandaloneColdStateEncodeResult(
      bytes: encoded,
      state: current,
      droppedBoardIds: dropped,
      exceedsCap: encoded.count > maxBytes
    )
  }

  public static func decode(_ data: Data) throws -> StandaloneColdState {
    try decodeStandaloneJSON(WireColdState.self, from: data).toDomain()
  }
}

struct WireLastBattery: Codable {
  let percent: Double
  let voltage: Double?
  let at: Int64

  init(_ value: StandaloneLastBattery) throws {
    percent = try requireFiniteDouble(value.percent, field: "percent")
    voltage = try value.voltage.map { try requireFiniteDouble($0, field: "voltage") }
    at = value.at
  }

  func toDomain() throws -> StandaloneLastBattery {
    StandaloneLastBattery(
      percent: try requireFiniteDouble(percent, field: "percent"),
      voltage: try voltage.map { try requireFiniteDouble($0, field: "voltage") },
      at: at
    )
  }
}

struct WireLastOdometer: Codable {
  let meters: Double
  let at: Int64

  init(_ value: StandaloneLastOdometer) throws {
    meters = try requireFiniteDouble(value.meters, field: "meters")
    at = value.at
  }

  func toDomain() throws -> StandaloneLastOdometer {
    StandaloneLastOdometer(
      meters: try requireFiniteDouble(meters, field: "meters"),
      at: at
    )
  }
}

private struct WireUnits: Codable {
  let distance: String?
  let temperature: String?
  let timeFormat: String?

  init(_ value: StandaloneUnits) {
    distance = value.distance
    temperature = value.temperature
    timeFormat = value.timeFormat
  }

  func toDomain() -> StandaloneUnits {
    StandaloneUnits(
      distance: distance ?? "km",
      temperature: temperature ?? "celsius",
      timeFormat: timeFormat ?? "24h"
    )
  }
}

private struct WireSettings: Codable {
  let units: WireUnits
  let pollRateHz: Int
  let autoRecording: Bool
  let socEstimateWindowSeconds: Int
  let movingSpeedThresholdKmh: Double
  let vescFaultCollectionEnabled: Bool
  let boardWarningsEnabled: Bool

  init(_ value: StandaloneSettings) throws {
    units = WireUnits(value.units)
    pollRateHz = value.pollRateHz
    autoRecording = value.autoRecording
    socEstimateWindowSeconds = value.socEstimateWindowSeconds
    movingSpeedThresholdKmh = try requireFiniteDouble(value.movingSpeedThresholdKmh, field: "movingSpeedThresholdKmh")
    vescFaultCollectionEnabled = value.vescFaultCollectionEnabled
    boardWarningsEnabled = value.boardWarningsEnabled
  }

  func toDomain() throws -> StandaloneSettings {
    StandaloneSettings(
      units: units.toDomain(),
      pollRateHz: pollRateHz,
      autoRecording: autoRecording,
      socEstimateWindowSeconds: socEstimateWindowSeconds,
      movingSpeedThresholdKmh: try requireFiniteDouble(movingSpeedThresholdKmh, field: "movingSpeedThresholdKmh"),
      vescFaultCollectionEnabled: vescFaultCollectionEnabled,
      boardWarningsEnabled: boardWarningsEnabled
    )
  }
}

private struct WireLinkIdentity: Codable {
  let linkVersion: Int?
  let hasBms: Bool?
  let firmware: String?
  let refloatVersion: String?
  let refloatBaseVersion: String?
  let controllerId: String?

  init(_ value: LinkIdentity) {
    linkVersion = value.linkVersion
    hasBms = value.hasBms
    firmware = value.firmware
    refloatVersion = value.refloatVersion
    refloatBaseVersion = value.refloatBaseVersion
    controllerId = value.controllerId
  }

  func toDomain() -> LinkIdentity {
    LinkIdentity(
      linkVersion: linkVersion,
      hasBms: hasBms,
      firmware: firmware,
      refloatVersion: refloatVersion,
      refloatBaseVersion: refloatBaseVersion,
      controllerId: controllerId
    )
  }
}

private struct WireBatteryConfig: Codable {
  let mode: String
  let cellPresetId: String?
  let seriesCount: Int?
  let parallelCount: Int?
  let minVoltage: Double?
  let maxVoltage: Double?

  init(_ value: StandaloneBatteryConfig) throws {
    switch value {
    case .preset(let cellPresetId, let seriesCount, let parallelCount):
      mode = "preset"
      self.cellPresetId = cellPresetId
      self.seriesCount = seriesCount
      self.parallelCount = parallelCount
      minVoltage = nil
      maxVoltage = nil
    case .manual(let minVoltage, let maxVoltage):
      mode = "manual"
      cellPresetId = nil
      seriesCount = nil
      parallelCount = nil
      self.minVoltage = try requireFiniteDouble(minVoltage, field: "minVoltage")
      self.maxVoltage = try requireFiniteDouble(maxVoltage, field: "maxVoltage")
    }
  }

  func toDomain() throws -> StandaloneBatteryConfig {
    switch mode {
    case "preset":
      guard
        let cellPresetId, !cellPresetId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
        let seriesCount, seriesCount >= 1,
        let parallelCount, parallelCount >= 1
      else {
        throw StandaloneWireError.malformed("Invalid preset batteryConfig")
      }
      return .preset(cellPresetId: cellPresetId, seriesCount: seriesCount, parallelCount: parallelCount)
    case "manual":
      guard let minVoltage, let maxVoltage else {
        throw StandaloneWireError.malformed("Invalid manual batteryConfig")
      }
      let minV = try requireFiniteDouble(minVoltage, field: "minVoltage")
      let maxV = try requireFiniteDouble(maxVoltage, field: "maxVoltage")
      guard maxV > minV else {
        throw StandaloneWireError.malformed("Invalid manual batteryConfig")
      }
      return .manual(minVoltage: minV, maxVoltage: maxV)
    default:
      throw StandaloneWireError.malformed("Unknown batteryConfig mode: \(mode)")
    }
  }
}

private struct WireAlertRule: Codable {
  let id: String
  let controlId: String
  let threshold: Double
  let thresholdMax: Double?
  let spec: String
  let repeatEverySeconds: Int64?

  init(_ value: StandaloneAlertRule) throws {
    id = value.id
    controlId = value.controlId
    threshold = try requireFiniteDouble(value.threshold, field: "threshold")
    thresholdMax = try value.thresholdMax.map { try requireFiniteDouble($0, field: "thresholdMax") }
    spec = value.spec
    repeatEverySeconds = value.repeatEverySeconds
  }

  func toDomain() throws -> StandaloneAlertRule {
    StandaloneAlertRule(
      id: id,
      controlId: controlId,
      threshold: try requireFiniteDouble(threshold, field: "threshold"),
      thresholdMax: try thresholdMax.map { try requireFiniteDouble($0, field: "thresholdMax") },
      spec: spec,
      repeatEverySeconds: repeatEverySeconds
    )
  }
}

private struct WireBoard: Codable {
  let id: String
  let name: String
  let bleId: String?
  let transport: String
  let linkIdentity: WireLinkIdentity
  let batteryConfig: WireBatteryConfig?
  let lastBattery: WireLastBattery?
  let alertRules: [WireAlertRule]?

  init(_ value: StandaloneBoard) throws {
    guard let encodedTransport = BoardTransport.encode(value.transport) else {
      throw StandaloneWireError.malformed("Invalid transport")
    }
    id = value.id
    name = value.name
    bleId = value.bleId
    transport = encodedTransport
    linkIdentity = WireLinkIdentity(value.linkIdentity)
    batteryConfig = try value.batteryConfig.map(WireBatteryConfig.init)
    lastBattery = try value.lastBattery.map(WireLastBattery.init)
    alertRules = try value.alertRules.map(WireAlertRule.init)
  }

  func toDomain() throws -> StandaloneBoard {
    guard let decodedTransport = BoardTransport.decode(transport) else {
      throw StandaloneWireError.malformed("Invalid transport: \(transport)")
    }
    return StandaloneBoard(
      id: id,
      name: name,
      bleId: bleId,
      transport: decodedTransport,
      linkIdentity: linkIdentity.toDomain(),
      batteryConfig: try batteryConfig?.toDomain(),
      lastBattery: try lastBattery?.toDomain(),
      alertRules: try (alertRules ?? []).map { try $0.toDomain() }
    )
  }
}

private struct WireColdState: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let revision: Int64
  let generatedAtMs: Int64
  let selectedBoardId: String?
  let settings: WireSettings
  let boards: [WireBoard]?

  init(_ value: StandaloneColdState) throws {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    revision = value.revision
    generatedAtMs = value.generatedAtMs
    selectedBoardId = value.selectedBoardId
    settings = try WireSettings(value.settings)
    boards = try value.boards.map(WireBoard.init)
  }

  func toDomain() throws -> StandaloneColdState {
    StandaloneColdState(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      revision: revision,
      generatedAtMs: generatedAtMs,
      selectedBoardId: selectedBoardId,
      settings: try settings.toDomain(),
      boards: try (boards ?? []).map { try $0.toDomain() }
    )
  }
}
