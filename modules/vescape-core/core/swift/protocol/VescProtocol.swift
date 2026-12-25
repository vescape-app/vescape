import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt
private let REFLOAT_FAULT_MODE = 69
public let COMM_FW_VERSION = 0
public let COMM_FORWARD_CAN = 34
public let COMM_CUSTOM_APP_DATA = 36
public let COMM_GET_VALUES_SETUP_SELECTIVE = 51
public let COMM_BMS_GET_VALUES = 96
public let COMM_GET_MCCONF = 14
public let COMM_GET_CUSTOM_CONFIG_XML = 92
public let COMM_GET_CUSTOM_CONFIG = 93
public let COMM_SET_CUSTOM_CONFIG = 95
public let COMM_PING_CAN = 62
public let COMM_SET_CHUCK_DATA = 35

public let COMM_TERMINAL_CMD = 20

public let COMM_PRINT = 21
public let REFLOAT_MAGIC = 101
public let REFLOAT_GET_INFO = 0
public let REFLOAT_GET_ALLDATA = 10
public let REFLOAT_RC_MOVE = 7
public let REFLOAT_REMOTE = 15
public let REFLOAT_LIGHTS_CONTROL = 20

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `REFLOAT_LIGHTS_CONTROL_LEGACY`
public let REFLOAT_LIGHTS_CONTROL_LEGACY = 202
// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `REMOTE_TILT_CENTER`
// @parity /src/modules/board/lib/remoteTiltPresentation.ts `TILT_CENTER`
// @parity /modules/vescape-core/ios/watch/WatchTiltStick.swift `center`
public let REMOTE_TILT_CENTER = 128

private let vescFaultsTerminalCommand = "faults"
private let setupSelectiveOdometerMask: UInt32 = 1 << 20

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `buildOdometerSetupSelectiveCommand`
public func buildOdometerSetupSelectiveCommand(transport: BoardTransport) -> [UInt8] {
  transport.frame([
    UInt8(COMM_GET_VALUES_SETUP_SELECTIVE),
    UInt8((setupSelectiveOdometerMask >> 24) & 0xff),
    UInt8((setupSelectiveOdometerMask >> 16) & 0xff),
    UInt8((setupSelectiveOdometerMask >> 8) & 0xff),
    UInt8(setupSelectiveOdometerMask & 0xff),
  ])
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `parseSetupSelectiveOdometer`
public func parseSetupSelectiveOdometer(_ payload: [UInt8]) -> Double? {
  let start: Int
  if payload.count >= 9 && Int(payload[0]) == COMM_GET_VALUES_SETUP_SELECTIVE {
    start = 0
  } else if payload.count >= 11 &&
    Int(payload[0]) == COMM_FORWARD_CAN &&
    Int(payload[2]) == COMM_GET_VALUES_SETUP_SELECTIVE
  {
    start = 2
  } else {
    return nil
  }
  guard uint32(payload, start + 1) == setupSelectiveOdometerMask else { return nil }
  return Double(uint32(payload, start + 5))
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `buildFaultsTerminalCommand`
public func buildFaultsTerminalCommand(_ transport: BoardTransport) -> [UInt8] {
  transport.frame([UInt8(COMM_TERMINAL_CMD)] + Array(vescFaultsTerminalCommand.utf8))
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `LIGHTS_CONTROL_MASK`
private let LIGHTS_CONTROL_MASK = 0x3

public struct BoardLightsState: Equatable {
  public let enabled: Bool
  public let headlightsEnabled: Bool

  public init(
    enabled: Bool,
    headlightsEnabled: Bool
  ) {
    self.enabled = enabled
    self.headlightsEnabled = headlightsEnabled
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `BoardLightsGeneration`
public enum BoardLightsGeneration {
  case legacy

  case current

  public static func forBaseVersion(_ baseVersion: String?) -> BoardLightsGeneration {
    refloatVersionAtLeast(baseVersion, 1, 2, 0) == false ? .legacy : .current
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `lightsCommandChangesBoardConfig`
public func lightsCommandChangesBoardConfig(_ baseVersion: String?) -> Bool {
  refloatVersionAtLeast(baseVersion, 1, 2, 2) == false
}

private func refloatVersionAtLeast(_ baseVersion: String?, _ major: Int, _ minor: Int, _ patch: Int) -> Bool? {
  let parts = baseVersion?.split(separator: ".") ?? []
  guard let actualMajor = parts.first.flatMap({ Int($0) }) else { return nil }
  let actual = [
    actualMajor,
    parts.count > 1 ? Int(parts[1]) ?? 0 : 0,
    parts.count > 2 ? Int(parts[2]) ?? 0 : 0,
  ]
  guard let diff = zip(actual, [major, minor, patch]).first(where: { $0 != $1 }) else { return true }
  return diff.0 > diff.1
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `buildLightsControlCommand`
public func buildLightsControlCommand(
  transport: BoardTransport,
  generation: BoardLightsGeneration,
  enabled: Bool,
  headlightsEnabled: Bool
) -> [UInt8] {
  let value = (enabled ? 0x1 : 0) | (headlightsEnabled ? 0x2 : 0)
  let payload: [UInt8]
  switch generation {
  case .current:
    payload = [
      UInt8(COMM_CUSTOM_APP_DATA),
      UInt8(REFLOAT_MAGIC),
      UInt8(REFLOAT_LIGHTS_CONTROL),
      0,
      0,
      0,
      UInt8(LIGHTS_CONTROL_MASK),
      UInt8(value),
    ]
  case .legacy:
    payload = [
      UInt8(COMM_CUSTOM_APP_DATA),
      UInt8(REFLOAT_MAGIC),
      UInt8(REFLOAT_LIGHTS_CONTROL_LEGACY),
      UInt8(LIGHTS_CONTROL_MASK),
      UInt8(value),
    ]
  }
  return transport.frame(payload)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `parseLightsControlResponse`
public func parseLightsControlResponse(
  _ payload: [UInt8],
  transport: BoardTransport? = nil
) -> BoardLightsState? {
  let body: [UInt8]
  if payload.count >= 4, Int(payload[0]) == COMM_CUSTOM_APP_DATA {
    body = payload
  } else if payload.count >= 6, Int(payload[0]) == COMM_FORWARD_CAN {
    if case .direct = transport { return nil }
    if case .can(let canId) = transport, Int(payload[1]) != canId { return nil }
    body = Array(payload[2...])
  } else {
    return nil
  }
  guard body.count >= 4,
    Int(body[1]) == REFLOAT_MAGIC,
    Int(body[2]) == REFLOAT_LIGHTS_CONTROL || Int(body[2]) == REFLOAT_LIGHTS_CONTROL_LEGACY
  else { return nil }
  return BoardLightsState(enabled: body[3] & 0x1 != 0, headlightsEnabled: body[3] & 0x2 != 0)
}

public let BOARD_MOVE_INPUT_MAX = 127

private let RC_MOVE_CURRENT_MAX_DECIAMPS = 60

private let RC_MOVE_TIME_STEPS = 8

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `BoardMoveGeneration`
/// @parity /modules/vescape-core/src/index.ts `startBoardMove`
public enum BoardMoveGeneration {
  case rcMove

  case remote

  public static func forBaseVersion(_ baseVersion: String?) -> BoardMoveGeneration {
    let parts = baseVersion?.split(separator: ".") ?? []
    guard let major = parts.first.flatMap({ Int($0) }) else { return .remote }
    let minor = parts.count > 1 ? Int(parts[1]) ?? 0 : 0
    return (major > 1 || (major == 1 && minor >= 3)) ? .remote : .rcMove
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `buildBoardMoveCommand`
public func buildBoardMoveCommand(
  transport: BoardTransport,
  generation: BoardMoveGeneration,
  input: Int
) -> [UInt8] {
  precondition(
    (-BOARD_MOVE_INPUT_MAX...BOARD_MOVE_INPUT_MAX).contains(input),
    "Board move input must be between -\(BOARD_MOVE_INPUT_MAX) and \(BOARD_MOVE_INPUT_MAX)"
  )
  let payload: [UInt8]
  switch generation {
  case .remote:
    payload = [
      UInt8(COMM_CUSTOM_APP_DATA),
      UInt8(REFLOAT_MAGIC),
      UInt8(REFLOAT_REMOTE),
      UInt8(bitPattern: Int8(input)),
    ]
  case .rcMove:
    let direction: UInt8 = input >= 0 ? 1 : 0
    let current = abs(input) * RC_MOVE_CURRENT_MAX_DECIAMPS / BOARD_MOVE_INPUT_MAX
    let time = current == 0 ? 1 : RC_MOVE_TIME_STEPS
    payload = [
      UInt8(COMM_CUSTOM_APP_DATA),
      UInt8(REFLOAT_MAGIC),
      UInt8(REFLOAT_RC_MOVE),
      direction,
      UInt8(current),
      UInt8(time),
      UInt8(current + time),
    ]
  }
  return transport.frame(payload)
}

public enum VescUartUUIDs {
  public static let service = UUID(uuidString: "6e400001-b5a3-f393-e0a9-e50e24dcca9e")!
  public static let tx = UUID(uuidString: "6e400002-b5a3-f393-e0a9-e50e24dcca9e")!
  public static let rx = UUID(uuidString: "6e400003-b5a3-f393-e0a9-e50e24dcca9e")!
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/BoardTransport.kt
public enum BoardTransport: Equatable, Sendable {
  case direct
  case can(Int)

  public func frame(_ command: [UInt8]) -> [UInt8] {
    switch self {
    case .direct:
      return command
    case .can(let canId):
      precondition((0...255).contains(canId), "CAN id must be between 0 and 255")
      return [UInt8(COMM_FORWARD_CAN), UInt8(canId)] + command
    }
  }

  public var bridgeValue: Any {
    switch self {
    case .direct: return "direct"
    case .can(let canId): return canId
    }
  }

  public var canId: Int? {
    switch self {
    case .direct: return nil
    case .can(let canId): return canId
    }
  }

  public static func fromBridge(_ value: Any?) -> BoardTransport? {
    switch value {
    case let text as String where text == "direct":
      return .direct
    case let number as NSNumber:
      let canId = number.intValue
      return (0...255).contains(canId) ? .can(canId) : nil
    default:
      return nil
    }
  }

  public static func decode(_ stored: String?) -> BoardTransport? {
    switch stored {
    case nil:
      return nil
    case "direct":
      return .direct
    case let text?:
      guard let canId = Int(text), (0...255).contains(canId) else { return nil }
      return .can(canId)
    }
  }

  public static func encode(_ transport: BoardTransport?) -> String? {
    switch transport {
    case nil: return nil
    case .direct: return "direct"
    case .can(let canId): return String(canId)
    }
  }
}

public func buildRemoteTiltCommand(transport: BoardTransport, value: Int) -> [UInt8] {
  precondition((0...255).contains(value), "Remote tilt value must be between 0 and 255")
  return transport.frame([
    UInt8(COMM_SET_CHUCK_DATA),
    0,
    UInt8(255 - value),
  ])
}

public func parseFwVersion(payload: [UInt8]) -> String? {
  guard payload.count >= 3 else { return nil }
  let major = Int(payload[1])
  let minor = Int(payload[2])
  var hardwareNameEnd = 3
  while hardwareNameEnd < payload.count && payload[hardwareNameEnd] != 0 {
    hardwareNameEnd += 1
  }

  let hardwareName: String?
  if hardwareNameEnd > 3 {
    hardwareName = String(bytes: payload[3..<hardwareNameEnd], encoding: .utf8)
  } else {
    hardwareName = nil
  }

  var offset = hardwareNameEnd + 1 + 15
  var customConfigs: [String] = []
  if offset < payload.count {
    let count = Int(payload[offset])
    offset += 1
    for _ in 0..<count {
      let start = offset
      while offset < payload.count && payload[offset] != 0 {
        offset += 1
      }
      if offset > start, let config = String(bytes: payload[start..<offset], encoding: .utf8) {
        customConfigs.append(config)
      }
      offset += 1
    }
  }

  var parts = ["FW \(major).\(String(format: "%02d", minor))"]
  if let hardwareName {
    parts.append(hardwareName)
  }
  if !customConfigs.isEmpty {
    parts.append(customConfigs.joined(separator: ", "))
  }
  return parts.joined(separator: " · ")
}

private let controllerUuidBytes = 12
private let hexDigits: [Character] = Array("0123456789abcdef")

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt `parseFwControllerId`
public func parseFwControllerId(payload: [UInt8]) -> String? {
  let start: Int
  if payload.count >= 3 && Int(payload[0]) == COMM_FW_VERSION {
    start = 0
  } else if payload.count >= 5 && Int(payload[0]) == COMM_FORWARD_CAN && Int(payload[2]) == COMM_FW_VERSION {
    start = 2
  } else {
    return nil
  }
  var hardwareNameEnd = start + 3
  while hardwareNameEnd < payload.count && payload[hardwareNameEnd] != 0 {
    hardwareNameEnd += 1
  }
  let uuidStart = hardwareNameEnd + 1
  guard uuidStart + controllerUuidBytes <= payload.count else { return nil }
  var nonZero = false
  for i in 0..<controllerUuidBytes {
    if payload[uuidStart + i] != 0 {
      nonZero = true
      break
    }
  }
  guard nonZero else { return nil }
  var chars: [Character] = []
  chars.reserveCapacity(controllerUuidBytes * 2)
  for i in 0..<controllerUuidBytes {
    let value = Int(payload[uuidStart + i])
    chars.append(hexDigits[value >> 4])
    chars.append(hexDigits[value & 0x0f])
  }
  return String(chars)
}

public enum VescPacketCodec {
  public static func buildPacket(_ payload: [UInt8]) -> [UInt8] {
    let short = payload.count <= 255
    var frame: [UInt8] = []
    frame.reserveCapacity((short ? 2 : 3) + payload.count + 3)

    if short {
      frame.append(0x02)
      frame.append(UInt8(payload.count))
    } else {
      frame.append(0x03)
      frame.append(UInt8((payload.count >> 8) & 0xff))
      frame.append(UInt8(payload.count & 0xff))
    }

    frame.append(contentsOf: payload)
    let crc = crc16(payload)
    frame.append(UInt8((crc >> 8) & 0xff))
    frame.append(UInt8(crc & 0xff))
    frame.append(0x03)
    return frame
  }

  public static func encode(_ payload: [UInt8]) -> [UInt8] {
    buildPacket(payload)
  }

  public static func parsePacket(_ frame: [UInt8]) -> [UInt8]? {
    guard let packet = VescPacketReassembler().feed(frame).first else {
      return nil
    }
    return packet
  }

  public static func crc16(_ data: [UInt8]) -> UInt16 {
    var crc = 0
    for byte in data {
      crc ^= Int(byte) << 8
      for _ in 0..<8 {
        if (crc & 0x8000) != 0 {
          crc = ((crc << 1) ^ 0x1021) & 0xffff
        } else {
          crc = (crc << 1) & 0xffff
        }
      }
    }
    return UInt16(crc & 0xffff)
  }
}

private let VESC_MAX_PAYLOAD_BYTES = 512

public final class VescPacketReassembler {
  public init() {}

  private var buffer: [UInt8] = []

  public func reset() {
    buffer.removeAll()
  }

  public func feed(_ chunk: [UInt8]) -> [[UInt8]] {
    buffer.append(contentsOf: chunk)
    var packets: [[UInt8]] = []

    while !buffer.isEmpty {
      let start = buffer[0]
      if start != 0x02 && start != 0x03 {
        buffer.removeFirst()
        continue
      }

      let headerLength = start == 0x02 ? 2 : 3
      guard buffer.count >= headerLength else { break }

      let length: Int
      if start == 0x02 {
        length = Int(buffer[1])
      } else {
        length = (Int(buffer[1]) << 8) | Int(buffer[2])
      }

      if length == 0 || length > VESC_MAX_PAYLOAD_BYTES {
        buffer.removeFirst()
        continue
      }

      let total = headerLength + length + 3
      guard buffer.count >= total else { break }

      guard buffer[total - 1] == 0x03 else {
        buffer.removeFirst()
        continue
      }

      let payload = Array(buffer[headerLength..<(headerLength + length)])
      let actualCrc = (UInt16(buffer[headerLength + length]) << 8) | UInt16(buffer[headerLength + length + 1])
      if VescPacketCodec.crc16(payload) == actualCrc {
        packets.append(payload)
        buffer.removeFirst(total)
      } else {
        buffer.removeFirst()
      }
    }

    return packets
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescTelemetryModels.kt `RefloatTelemetry`
public struct RefloatTelemetry {
  public let hasFault: Bool
  public let faultCode: Int
  public let pitch: Double
  public let roll: Double
  public let balancePitch: Double
  public let balanceCurrent: Double
  public let speed: Double
  public let batteryVoltage: Double
  public let motorCurrent: Double
  public let batteryCurrent: Double
  public let erpm: Int
  public let dutyCycle: Double
  public let state: Int
  public let switchState: Int
  public let adc1: Double
  public let adc2: Double
  public let odometer: Double?
  public let totalOdometer: Double?
  public let tempMosfet: Double?
  public let tempMotor: Double?
  public let avgLatency: Int?
  public let pullRateHz: Double?
  public let lastPacketAt: Int64

  public init(
    hasFault: Bool,
    faultCode: Int,
    pitch: Double,
    roll: Double,
    balancePitch: Double,
    balanceCurrent: Double,
    speed: Double,
    batteryVoltage: Double,
    motorCurrent: Double,
    batteryCurrent: Double,
    erpm: Int,
    dutyCycle: Double,
    state: Int,
    switchState: Int,
    adc1: Double,
    adc2: Double,
    odometer: Double?,
    totalOdometer: Double?,
    tempMosfet: Double?,
    tempMotor: Double?,
    avgLatency: Int?,
    pullRateHz: Double?,
    lastPacketAt: Int64
  ) {
    self.hasFault = hasFault
    self.faultCode = faultCode
    self.pitch = pitch
    self.roll = roll
    self.balancePitch = balancePitch
    self.balanceCurrent = balanceCurrent
    self.speed = speed
    self.batteryVoltage = batteryVoltage
    self.motorCurrent = motorCurrent
    self.batteryCurrent = batteryCurrent
    self.erpm = erpm
    self.dutyCycle = dutyCycle
    self.state = state
    self.switchState = switchState
    self.adc1 = adc1
    self.adc2 = adc2
    self.odometer = odometer
    self.totalOdometer = totalOdometer
    self.tempMosfet = tempMosfet
    self.tempMotor = tempMotor
    self.avgLatency = avgLatency
    self.pullRateHz = pullRateHz
    self.lastPacketAt = lastPacketAt
  }

  public func toMap() -> [String: Any?] {
    [
      "pitch": pitch,
      "roll": roll,
      "balancePitch": balancePitch,
      "balanceCurrent": balanceCurrent,
      "speed": speed,
      "batteryVoltage": batteryVoltage,
      "motorCurrent": motorCurrent,
      "batteryCurrent": batteryCurrent,
      "erpm": erpm,
      "dutyCycle": dutyCycle,
      "state": state,
      "stateName": stateName(state),
      "switchState": switchState,
      "adc1": adc1,
      "adc2": adc2,
      "odometer": odometer,
      "totalOdometer": totalOdometer,
      "tempMosfet": tempMosfet,
      "tempMotor": tempMotor,
      "avgLatency": avgLatency,
      "pullRateHz": pullRateHz,
      "lastPacketAt": lastPacketAt,
    ]
  }
}

public func parseRefloatGetAllData(
  payload: [UInt8],
  avgLatency: Int?,
  packetAt: Int64,
  pullRateHz: Double?
) -> RefloatTelemetry? {
  if payload.count < 5 { return nil }
  if Int(payload[0]) != COMM_CUSTOM_APP_DATA { return nil }
  if Int(payload[1]) != REFLOAT_MAGIC { return nil }
  if Int(payload[2]) != REFLOAT_GET_ALLDATA { return nil }

  let mode = Int(payload[3])
  if mode == REFLOAT_FAULT_MODE {
    return RefloatTelemetry(
      hasFault: true,
      faultCode: payload.count > 4 ? Int(payload[4]) : 0,
      pitch: 0.0,
      roll: 0.0,
      balancePitch: 0.0,
      balanceCurrent: 0.0,
      speed: 0.0,
      batteryVoltage: 0.0,
      motorCurrent: 0.0,
      batteryCurrent: 0.0,
      erpm: 0,
      dutyCycle: 0.0,
      state: 0,
      switchState: 0,
      adc1: 0.0,
      adc2: 0.0,
      odometer: nil,
      totalOdometer: nil,
      tempMosfet: nil,
      tempMotor: nil,
      avgLatency: avgLatency,
      pullRateHz: pullRateHz,
      lastPacketAt: packetAt
    )
  }
  if payload.count < 34 { return nil }

  let hasExtended = mode >= 2 && payload.count >= 42
  let hasEnergy = mode >= 3 && payload.count >= 46
  let dutyRaw = Int(payload[33]) - 128
  let dutyCycle = abs(dutyRaw) <= 1 ? 0.0 : Double(dutyRaw) / 100.0
  return RefloatTelemetry(
    hasFault: false,
    faultCode: 0,
    pitch: Double(int16(payload, 20)) / 10.0,
    roll: Double(int16(payload, 8)) / 10.0,
    balancePitch: Double(int16(payload, 6)) / 10.0,
    balanceCurrent: Double(int16(payload, 4)) / 10.0,
    speed: (Double(int16(payload, 27)) / 10.0) * 3.6,
    batteryVoltage: Double(int16(payload, 23)) / 10.0,
    motorCurrent: Double(int16(payload, 29)) / 10.0,
    batteryCurrent: Double(int16(payload, 31)) / 10.0,
    erpm: int16(payload, 25),
    dutyCycle: dutyCycle,
    state: Int(payload[10]),
    switchState: Int(payload[11]),
    adc1: Double(payload[12]) / 50.0,
    adc2: Double(payload[13]) / 50.0,
    odometer: hasExtended ? float32Auto(payload, 35) : nil,
    totalOdometer: hasEnergy ? Double(uint32(payload, 42)) : nil,
    tempMosfet: hasExtended ? Double(payload[39]) / 2.0 : nil,
    tempMotor: hasExtended ? Double(payload[40]) / 2.0 : nil,
    avgLatency: avgLatency,
    pullRateHz: pullRateHz,
    lastPacketAt: packetAt
  )
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescTelemetryModels.kt `BmsTelemetry`
public struct BmsTelemetry {
  public let capturedAt: Int64
  public let voltageTotal: Double
  public let vCharge: Double
  public let current: Double
  public let currentIc: Double
  public let ampHours: Double
  public let wattHours: Double
  public let soc: Double?
  public let soh: Double?
  public let cellVoltages: [Double]
  public let balancing: [Bool]
  public let temps: [Double]
  public let tempIc: Double?
  public let tempHum: Double?
  public let humidity: Double?
  public let tempMaxCell: Double?
  public let canId: Int?

  public init(
    capturedAt: Int64,
    voltageTotal: Double,
    vCharge: Double,
    current: Double,
    currentIc: Double,
    ampHours: Double,
    wattHours: Double,
    soc: Double?,
    soh: Double?,
    cellVoltages: [Double],
    balancing: [Bool],
    temps: [Double],
    tempIc: Double?,
    tempHum: Double?,
    humidity: Double?,
    tempMaxCell: Double?,
    canId: Int?
  ) {
    self.capturedAt = capturedAt
    self.voltageTotal = voltageTotal
    self.vCharge = vCharge
    self.current = current
    self.currentIc = currentIc
    self.ampHours = ampHours
    self.wattHours = wattHours
    self.soc = soc
    self.soh = soh
    self.cellVoltages = cellVoltages
    self.balancing = balancing
    self.temps = temps
    self.tempIc = tempIc
    self.tempHum = tempHum
    self.humidity = humidity
    self.tempMaxCell = tempMaxCell
    self.canId = canId
  }

  public func toMap() -> [String: Any?] {
    [
      "capturedAt": capturedAt,
      "voltageTotal": voltageTotal,
      "vCharge": vCharge,
      "current": current,
      "currentIc": currentIc,
      "ampHours": ampHours,
      "wattHours": wattHours,
      "soc": soc,
      "soh": soh,
      "cellVoltages": cellVoltages,
      "balancing": balancing,
      "temps": temps,
      "tempIc": tempIc,
      "tempHum": tempHum,
      "hum": humidity,
      "tempMaxCell": tempMaxCell,
      "canId": canId,
    ]
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescProtocol.kt (parseBmsValues)
public func parseBmsValues(_ payload: [UInt8], packetAt: Int64) -> BmsTelemetry? {
  guard !payload.isEmpty else { return nil }
  guard Int(payload[0]) == COMM_BMS_GET_VALUES else { return nil }
  guard payload.count >= 26 else { return nil }

  var ind = 1
  let voltageTotal = Double(int32(payload, ind)) / 1e6; ind += 4
  let vCharge = Double(int32(payload, ind)) / 1e6; ind += 4
  let current = Double(int32(payload, ind)) / 1e6; ind += 4
  let currentIc = Double(int32(payload, ind)) / 1e6; ind += 4
  let ampHours = Double(int32(payload, ind)) / 1e3; ind += 4
  let wattHours = Double(int32(payload, ind)) / 1e3; ind += 4

  let cellNum = Int(payload[ind]); ind += 1
  guard cellNum > 0, cellNum <= 60 else { return nil }
  guard payload.count >= ind + cellNum * 2 else { return nil }

  var cellVoltages = [Double](repeating: 0, count: cellNum)
  for i in 0..<cellNum {
    cellVoltages[i] = Double(int16(payload, ind)) / 1e3
    ind += 2
  }

  var balancing = [Bool](repeating: false, count: cellNum)
  if payload.count >= ind + cellNum {
    for i in 0..<cellNum {
      balancing[i] = payload[ind] != 0
      ind += 1
    }
  }

  var temps: [Double] = []
  var tempIc: Double?
  var tempHum: Double?
  var humidity: Double?
  var tempMaxCell: Double?
  var soc: Double?
  var soh: Double?
  var canId: Int?

  if payload.count > ind {
    let tempAdcNum = Int(payload[ind]); ind += 1
    if tempAdcNum >= 0, tempAdcNum <= 30, payload.count >= ind + tempAdcNum * 2 {
      for _ in 0..<tempAdcNum {
        temps.append(Double(int16(payload, ind)) / 1e2)
        ind += 2
      }
      if payload.count >= ind + 8 {
        tempIc = Double(int16(payload, ind)) / 1e2; ind += 2
        tempHum = Double(int16(payload, ind)) / 1e2; ind += 2
        humidity = Double(int16(payload, ind)) / 1e2; ind += 2
        tempMaxCell = Double(int16(payload, ind)) / 1e2; ind += 2
      }
      if payload.count > ind { soc = Double(payload[ind]) / 255.0; ind += 1 }
      if payload.count > ind { soh = Double(payload[ind]) / 255.0; ind += 1 }
      if payload.count > ind { canId = Int(payload[ind]); ind += 1 }
    }
  }

  return BmsTelemetry(
    capturedAt: packetAt,
    voltageTotal: voltageTotal,
    vCharge: vCharge,
    current: current,
    currentIc: currentIc,
    ampHours: ampHours,
    wattHours: wattHours,
    soc: soc,
    soh: soh,
    cellVoltages: cellVoltages,
    balancing: balancing,
    temps: temps,
    tempIc: tempIc,
    tempHum: tempHum,
    humidity: humidity,
    tempMaxCell: tempMaxCell,
    canId: canId
  )
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/protocol/VescTelemetryModels.kt `stateName`
public func stateName(_ state: Int) -> String {
  switch state & 0x0f {
  case 0: return "STARTUP"
  case 1: return "RUNNING"
  case 2: return "TILTBACK"
  case 3: return "WHEELSLIP"
  case 4: return "UPSIDEDOWN"
  case 5: return "FLYWHEEL"
  case 6: return "FAULT_PITCH"
  case 7: return "FAULT_ROLL"
  case 8: return "FAULT_SW_HALF"
  case 9: return "FAULT_SW_FULL"
  case 11: return "FAULT_STARTUP"
  case 12: return "FAULT_REVERSE"
  case 13: return "FAULT_QUICKSTOP"
  case 14: return "CHARGING"
  case 15: return "DISABLED"
  default: return "UNKNOWN"
  }
}

private func int16(_ bytes: [UInt8], _ offset: Int) -> Int {
  let raw = (Int(bytes[offset]) << 8) | Int(bytes[offset + 1])
  return raw >= 0x8000 ? raw - 0x10000 : raw
}

private func int32(_ bytes: [UInt8], _ offset: Int) -> Int {
  return Int(Int32(bitPattern: uint32(bytes, offset)))
}

private func uint32(_ bytes: [UInt8], _ offset: Int) -> UInt32 {
  return (UInt32(bytes[offset]) << 24) | (UInt32(bytes[offset + 1]) << 16)
    | (UInt32(bytes[offset + 2]) << 8) | UInt32(bytes[offset + 3])
}

private func float32Auto(_ bytes: [UInt8], _ offset: Int) -> Double {
  let raw = (UInt32(bytes[offset]) << 24) | (UInt32(bytes[offset + 1]) << 16)
    | (UInt32(bytes[offset + 2]) << 8) | UInt32(bytes[offset + 3])
  let eRaw = Int((raw >> 23) & 0xff)
  let sigI = Int(raw & 0x7fffff)
  let negative = (raw >> 31) != 0
  if eRaw == 0 && sigI == 0 { return 0.0 }
  let significand = Double(sigI) / (8388608.0 * 2.0) + 0.5
  let result = significand * pow(2.0, Double(eRaw - 126))
  return negative ? -result : result
}
