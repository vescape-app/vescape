import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultModels.kt `VescFaultOccurrence`
/// @parity /modules/vescape-core/src/index.ts `VescFaultOccurrence`
public struct VescFaultOccurrence: Equatable, Sendable {
  public let id: String
  public let boardId: String
  public let code: Int
  public let occurredAtMs: Int64
  public var lastObservedAtMs: Int64
  public var clearedAtMs: Int64?
  public var dismissed: Bool

  public init(
    id: String,
    boardId: String,
    code: Int,
    occurredAtMs: Int64,
    lastObservedAtMs: Int64,
    clearedAtMs: Int64?,
    dismissed: Bool
  ) {
    self.id = id
    self.boardId = boardId
    self.code = code
    self.occurredAtMs = occurredAtMs
    self.lastObservedAtMs = lastObservedAtMs
    self.clearedAtMs = clearedAtMs
    self.dismissed = dismissed
  }

  public func toMap() -> [String: Any?] {
    [
      "id": id,
      "boardId": boardId,
      "code": code,
      "occurredAtMs": occurredAtMs,
      "lastObservedAtMs": lastObservedAtMs,
      "clearedAtMs": clearedAtMs,
      "dismissed": dismissed,
    ]
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultModels.kt `VescFaultStore`
/// @platform-diff Swift uses synchronous throwing functions for GRDB compatibility and returns a
/// Bool from `upsert`; Kotlin uses suspend functions for Room DAO compatibility.
public protocol VescFaultStoring {
  func getForBoard(_ boardId: String) throws -> [VescFaultOccurrence]
  func getAll() throws -> [VescFaultOccurrence]
  func openLive(_ boardId: String) throws -> VescFaultOccurrence?
  @discardableResult func upsert(_ occurrence: VescFaultOccurrence) throws -> Bool
  @discardableResult func setDismissed(_ id: String, _ dismissed: Bool) throws -> Bool
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultModels.kt `VescFaultCaptureSample`
/// @parity /modules/vescape-core/src/index.ts `VescFaultCaptureSample`
public struct VescFaultCaptureSample: Equatable, Sendable {
  public let capturedAtMs: Int64
  public let speed: Double?
  public let dutyCycle: Double?
  public let erpm: Double?
  public let batteryVoltage: Double?
  public let batteryCurrent: Double?
  public let motorCurrent: Double?
  public let tempMosfet: Double?
  public let tempMotor: Double?
  public let pitch: Double?
  public let roll: Double?
  public let balancePitch: Double?
  public let adc1: Double?
  public let adc2: Double?
  public let state: Int?

  public init(
    capturedAtMs: Int64,
    speed: Double?,
    dutyCycle: Double?,
    erpm: Double?,
    batteryVoltage: Double?,
    batteryCurrent: Double?,
    motorCurrent: Double?,
    tempMosfet: Double?,
    tempMotor: Double?,
    pitch: Double?,
    roll: Double?,
    balancePitch: Double?,
    adc1: Double?,
    adc2: Double?,
    state: Int?
  ) {
    self.capturedAtMs = capturedAtMs
    self.speed = speed
    self.dutyCycle = dutyCycle
    self.erpm = erpm
    self.batteryVoltage = batteryVoltage
    self.batteryCurrent = batteryCurrent
    self.motorCurrent = motorCurrent
    self.tempMosfet = tempMosfet
    self.tempMotor = tempMotor
    self.pitch = pitch
    self.roll = roll
    self.balancePitch = balancePitch
    self.adc1 = adc1
    self.adc2 = adc2
    self.state = state
  }

  public func toMap() -> [String: Any?] {
    [
      "capturedAtMs": capturedAtMs,
      "speed": speed,
      "dutyCycle": dutyCycle,
      "erpm": erpm,
      "batteryVoltage": batteryVoltage,
      "batteryCurrent": batteryCurrent,
      "motorCurrent": motorCurrent,
      "tempMosfet": tempMosfet,
      "tempMotor": tempMotor,
      "pitch": pitch,
      "roll": roll,
      "balancePitch": balancePitch,
      "adc1": adc1,
      "adc2": adc2,
      "state": state,
    ]
  }

  public static func fromTelemetry(_ telemetry: RefloatTelemetry) -> VescFaultCaptureSample {
    VescFaultCaptureSample(
      capturedAtMs: telemetry.lastPacketAt,
      speed: telemetry.speed,
      dutyCycle: telemetry.dutyCycle,
      erpm: Double(telemetry.erpm),
      batteryVoltage: telemetry.batteryVoltage,
      batteryCurrent: telemetry.batteryCurrent,
      motorCurrent: telemetry.motorCurrent,
      tempMosfet: telemetry.tempMosfet,
      tempMotor: telemetry.tempMotor,
      pitch: telemetry.pitch,
      roll: telemetry.roll,
      balancePitch: telemetry.balancePitch,
      adc1: telemetry.adc1,
      adc2: telemetry.adc2,
      state: telemetry.state
    )
  }

  public static func fromLiveSample(_ map: [String: Any?]) -> VescFaultCaptureSample? {
    func num(_ key: String) -> Double? {
      guard let raw = map[key] ?? nil else { return nil }
      if let d = raw as? Double { return d }
      if let i = raw as? Int { return Double(i) }
      if let i = raw as? Int64 { return Double(i) }
      if let n = raw as? NSNumber { return n.doubleValue }
      return nil
    }
    guard let capturedAt = num("lastPacketAt").map({ Int64($0) }) else { return nil }
    return VescFaultCaptureSample(
      capturedAtMs: capturedAt,
      speed: num("speed"),
      dutyCycle: num("dutyCycle"),
      erpm: num("erpm"),
      batteryVoltage: num("batteryVoltage"),
      batteryCurrent: num("batteryCurrent"),
      motorCurrent: num("motorCurrent"),
      tempMosfet: num("tempMosfet"),
      tempMotor: num("tempMotor"),
      pitch: num("pitch"),
      roll: num("roll"),
      balancePitch: num("balancePitch"),
      adc1: num("adc1"),
      adc2: num("adc2"),
      state: num("state").map { Int($0) }
    )
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultModels.kt `VescFaultCapture`
/// @parity /modules/vescape-core/src/index.ts `VescFaultCapture`
public struct VescFaultCapture: Equatable, Sendable {
  public let occurrenceId: String
  public let boardId: String
  public let startedAtMs: Int64
  public let openedAtMs: Int64
  public let sampleCount: Int

  public init(
    occurrenceId: String,
    boardId: String,
    startedAtMs: Int64,
    openedAtMs: Int64,
    sampleCount: Int
  ) {
    self.occurrenceId = occurrenceId
    self.boardId = boardId
    self.startedAtMs = startedAtMs
    self.openedAtMs = openedAtMs
    self.sampleCount = sampleCount
  }

  public func toMap() -> [String: Any?] {
    [
      "occurrenceId": occurrenceId,
      "boardId": boardId,
      "startedAtMs": startedAtMs,
      "openedAtMs": openedAtMs,
      "sampleCount": sampleCount,
    ]
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/faults/VescFaultModels.kt `VescFaultCaptureStore`
/// @platform-diff Swift uses synchronous throwing functions for GRDB compatibility; Kotlin uses
/// suspend functions for Room DAO compatibility.
public protocol VescFaultCaptureStoring {
  func saveCapture(_ capture: VescFaultCapture, samples: [VescFaultCaptureSample]) throws
  func getCapture(_ occurrenceId: String) throws -> VescFaultCapture?
  func getSamples(_ occurrenceId: String) throws -> [VescFaultCaptureSample]
}
