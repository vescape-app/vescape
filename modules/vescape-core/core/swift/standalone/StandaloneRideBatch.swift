import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneRideBatch.kt `StandaloneMinuteChunk`
public struct StandaloneMinuteChunk: Equatable, Sendable {
  public let minuteStartMs: Int64
  public let codecVersion: Int
  public let payload: Data

  public init(minuteStartMs: Int64, codecVersion: Int, payload: Data) {
    self.minuteStartMs = minuteStartMs
    self.codecVersion = codecVersion
    self.payload = payload
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneRideBatch.kt `StandaloneRideMarker`
public struct StandaloneRideMarker: Equatable, Sendable {
  public let occurredAtMs: Int64
  public let elapsedRealtimeMs: Int64
  public let type: String
  public let message: String?
  public let gapMs: Int64?

  public init(
    occurredAtMs: Int64,
    elapsedRealtimeMs: Int64,
    type: String,
    message: String? = nil,
    gapMs: Int64? = nil
  ) {
    self.occurredAtMs = occurredAtMs
    self.elapsedRealtimeMs = elapsedRealtimeMs
    self.type = type
    self.message = message
    self.gapMs = gapMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneRideBatch.kt `StandaloneFaultCapture`
public struct StandaloneFaultCapture: Equatable, Sendable {
  public let capture: VescFaultCapture
  public let samples: [VescFaultCaptureSample]

  public init(capture: VescFaultCapture, samples: [VescFaultCaptureSample]) {
    self.capture = capture
    self.samples = samples
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneRideBatch.kt `StandaloneBoardWarning`
public struct StandaloneBoardWarning: Equatable, Sendable {
  public let kind: String
  public let severity: BoardWarningSeverity
  public let firstDetectedAtMs: Int64
  public let lastDetectedAtMs: Int64
  public let payloadJson: String

  public init(
    kind: String,
    severity: BoardWarningSeverity,
    firstDetectedAtMs: Int64,
    lastDetectedAtMs: Int64,
    payloadJson: String
  ) {
    self.kind = kind
    self.severity = severity
    self.firstDetectedAtMs = firstDetectedAtMs
    self.lastDetectedAtMs = lastDetectedAtMs
    self.payloadJson = payloadJson
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneRideBatch.kt `StandaloneRideBatch`
public struct StandaloneRideBatch: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let batchId: String
  public let boardId: String
  public let controllerId: String?
  public let clockOffsetMs: Int64
  public let telemetryChunks: [StandaloneMinuteChunk]
  public let rideTrackChunks: [StandaloneMinuteChunk]
  public let markers: [StandaloneRideMarker]
  public let faultOccurrences: [VescFaultOccurrence]
  public let faultCaptures: [StandaloneFaultCapture]
  public let boardWarnings: [StandaloneBoardWarning]
  public let lastBattery: StandaloneLastBattery?
  public let lastOdometer: StandaloneLastOdometer?

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    batchId: String,
    boardId: String,
    controllerId: String? = nil,
    clockOffsetMs: Int64 = defaultClockOffsetMs,
    telemetryChunks: [StandaloneMinuteChunk] = [],
    rideTrackChunks: [StandaloneMinuteChunk] = [],
    markers: [StandaloneRideMarker] = [],
    faultOccurrences: [VescFaultOccurrence] = [],
    faultCaptures: [StandaloneFaultCapture] = [],
    boardWarnings: [StandaloneBoardWarning] = [],
    lastBattery: StandaloneLastBattery? = nil,
    lastOdometer: StandaloneLastOdometer? = nil
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.batchId = batchId
    self.boardId = boardId
    self.controllerId = controllerId
    self.clockOffsetMs = clockOffsetMs
    self.telemetryChunks = telemetryChunks
    self.rideTrackChunks = rideTrackChunks
    self.markers = markers
    self.faultOccurrences = faultOccurrences
    self.faultCaptures = faultCaptures
    self.boardWarnings = boardWarnings
    self.lastBattery = lastBattery
    self.lastOdometer = lastOdometer
  }

  public func normalizeClockOffset() throws -> StandaloneRideBatch {
    let offset = clockOffsetMs
    if offset == 0 { return self }
    return StandaloneRideBatch(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      batchId: batchId,
      boardId: boardId,
      controllerId: controllerId,
      clockOffsetMs: 0,
      telemetryChunks: try shiftAndRegroupTelemetryChunks(telemetryChunks, offsetMs: offset),
      rideTrackChunks: try shiftAndRegroupRideTrackChunks(rideTrackChunks, offsetMs: offset),
      markers: markers.map {
        StandaloneRideMarker(
          occurredAtMs: $0.occurredAtMs + offset,
          elapsedRealtimeMs: $0.elapsedRealtimeMs,
          type: $0.type,
          message: $0.message,
          gapMs: $0.gapMs
        )
      },
      faultOccurrences: faultOccurrences.map {
        VescFaultOccurrence(
          id: $0.id,
          boardId: $0.boardId,
          code: $0.code,
          occurredAtMs: $0.occurredAtMs + offset,
          lastObservedAtMs: $0.lastObservedAtMs + offset,
          clearedAtMs: $0.clearedAtMs.map { $0 + offset },
          dismissed: $0.dismissed
        )
      },
      faultCaptures: faultCaptures.map { item in
        StandaloneFaultCapture(
          capture: VescFaultCapture(
            occurrenceId: item.capture.occurrenceId,
            boardId: item.capture.boardId,
            startedAtMs: item.capture.startedAtMs + offset,
            openedAtMs: item.capture.openedAtMs + offset,
            sampleCount: item.capture.sampleCount
          ),
          samples: item.samples.map { sample in
            VescFaultCaptureSample(
              capturedAtMs: sample.capturedAtMs + offset,
              speed: sample.speed,
              dutyCycle: sample.dutyCycle,
              erpm: sample.erpm,
              batteryVoltage: sample.batteryVoltage,
              batteryCurrent: sample.batteryCurrent,
              motorCurrent: sample.motorCurrent,
              tempMosfet: sample.tempMosfet,
              tempMotor: sample.tempMotor,
              pitch: sample.pitch,
              roll: sample.roll,
              balancePitch: sample.balancePitch,
              adc1: sample.adc1,
              adc2: sample.adc2,
              state: sample.state
            )
          }
        )
      },
      boardWarnings: boardWarnings.map {
        StandaloneBoardWarning(
          kind: $0.kind,
          severity: $0.severity,
          firstDetectedAtMs: $0.firstDetectedAtMs + offset,
          lastDetectedAtMs: $0.lastDetectedAtMs + offset,
          payloadJson: $0.payloadJson
        )
      },
      lastBattery: lastBattery.map {
        StandaloneLastBattery(percent: $0.percent, voltage: $0.voltage, at: $0.at + offset)
      },
      lastOdometer: lastOdometer.map {
        StandaloneLastOdometer(meters: $0.meters, at: $0.at + offset)
      }
    )
  }
}

private func shiftAndRegroupTelemetryChunks(
  _ chunks: [StandaloneMinuteChunk],
  offsetMs: Int64
) throws -> [StandaloneMinuteChunk] {
  if chunks.isEmpty { return [] }
  var grouped: [Int64: [TelemetrySample]] = [:]
  for chunk in chunks {
    guard chunk.codecVersion == TelemetryChunkCodec.version else {
      throw StandaloneWireError.malformed("Unknown telemetry chunk codecVersion \(chunk.codecVersion)")
    }
    let decoded: [TelemetrySample]
    do {
      decoded = try TelemetryChunkCodec.decode(chunk.payload)
    } catch {
      throw StandaloneWireError.malformed("Invalid telemetry chunk payload: \(error.localizedDescription)")
    }
    for sample in decoded {
      let shifted = TelemetrySample(
        capturedAtMs: sample.capturedAtMs + offsetMs,
        elapsedRealtimeMs: sample.elapsedRealtimeMs,
        canId: sample.canId,
        flags: sample.flags,
        values: sample.values
      )
      grouped[floorMinuteStartMs(shifted.capturedAtMs), default: []].append(shifted)
    }
  }
  return try grouped.keys.sorted().map { minute in
    let sorted = (grouped[minute] ?? []).sorted { $0.capturedAtMs < $1.capturedAtMs }
    let encoded: Data
    do {
      encoded = try TelemetryChunkCodec.encode(sorted)
    } catch {
      throw StandaloneWireError.malformed("Failed to re-encode telemetry chunk: \(error.localizedDescription)")
    }
    return StandaloneMinuteChunk(
      minuteStartMs: minute,
      codecVersion: TelemetryChunkCodec.version,
      payload: encoded
    )
  }
}

private func shiftAndRegroupRideTrackChunks(
  _ chunks: [StandaloneMinuteChunk],
  offsetMs: Int64
) throws -> [StandaloneMinuteChunk] {
  if chunks.isEmpty { return [] }
  var grouped: [Int64: [RideTrackFix]] = [:]
  for chunk in chunks {
    guard chunk.codecVersion == RideTrackChunkCodec.version else {
      throw StandaloneWireError.malformed("Unknown ride track chunk codecVersion \(chunk.codecVersion)")
    }
    let decoded: [RideTrackFix]
    do {
      decoded = try RideTrackChunkCodec.decode(chunk.payload)
    } catch {
      throw StandaloneWireError.malformed("Invalid ride track chunk payload: \(error.localizedDescription)")
    }
    for fix in decoded {
      let shifted = RideTrackFix(
        fixAtMs: fix.fixAtMs + offsetMs,
        latitudeE7: fix.latitudeE7,
        longitudeE7: fix.longitudeE7,
        accuracyCm: fix.accuracyCm,
        gpsSpeedCentiMps: fix.gpsSpeedCentiMps,
        bearingCentiDeg: fix.bearingCentiDeg,
        altitudeCm: fix.altitudeCm
      )
      grouped[floorMinuteStartMs(shifted.fixAtMs), default: []].append(shifted)
    }
  }
  return try grouped.keys.sorted().map { minute in
    let sorted = (grouped[minute] ?? []).sorted { $0.fixAtMs < $1.fixAtMs }
    let encoded: Data
    do {
      encoded = try RideTrackChunkCodec.encode(sorted)
    } catch {
      throw StandaloneWireError.malformed("Failed to re-encode ride track chunk: \(error.localizedDescription)")
    }
    return StandaloneMinuteChunk(
      minuteStartMs: minute,
      codecVersion: RideTrackChunkCodec.version,
      payload: encoded
    )
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneRideBatch.kt `StandaloneRideBatchCodec`
public enum StandaloneRideBatchCodec {
  public static func encode(_ batch: StandaloneRideBatch) throws -> Data {
    try encodeStandaloneJSON(WireRideBatch(batch))
  }

  public static func decode(_ data: Data) throws -> StandaloneRideBatch {
    try decodeStandaloneJSON(WireRideBatch.self, from: data).toDomain()
  }
}

private struct WireMinuteChunk: Codable {
  let minuteStartMs: Int64
  let codecVersion: Int
  let payloadBase64: Data

  init(_ value: StandaloneMinuteChunk) {
    minuteStartMs = value.minuteStartMs
    codecVersion = value.codecVersion
    payloadBase64 = value.payload
  }

  func toDomain() -> StandaloneMinuteChunk {
    StandaloneMinuteChunk(minuteStartMs: minuteStartMs, codecVersion: codecVersion, payload: payloadBase64)
  }
}

private struct WireRideMarker: Codable {
  let occurredAtMs: Int64
  let elapsedRealtimeMs: Int64
  let type: String
  let message: String?
  let gapMs: Int64?

  init(_ value: StandaloneRideMarker) {
    occurredAtMs = value.occurredAtMs
    elapsedRealtimeMs = value.elapsedRealtimeMs
    type = value.type
    message = value.message
    gapMs = value.gapMs
  }

  func toDomain() -> StandaloneRideMarker {
    StandaloneRideMarker(
      occurredAtMs: occurredAtMs,
      elapsedRealtimeMs: elapsedRealtimeMs,
      type: type,
      message: message,
      gapMs: gapMs
    )
  }
}

private struct WireFaultCaptureSample: Codable {
  let capturedAtMs: Int64
  let speed: Double?
  let dutyCycle: Double?
  let erpm: Double?
  let batteryVoltage: Double?
  let batteryCurrent: Double?
  let motorCurrent: Double?
  let tempMosfet: Double?
  let tempMotor: Double?
  let pitch: Double?
  let roll: Double?
  let balancePitch: Double?
  let adc1: Double?
  let adc2: Double?
  let state: Int?

  init(_ value: VescFaultCaptureSample) {
    capturedAtMs = value.capturedAtMs
    speed = value.speed
    dutyCycle = value.dutyCycle
    erpm = value.erpm
    batteryVoltage = value.batteryVoltage
    batteryCurrent = value.batteryCurrent
    motorCurrent = value.motorCurrent
    tempMosfet = value.tempMosfet
    tempMotor = value.tempMotor
    pitch = value.pitch
    roll = value.roll
    balancePitch = value.balancePitch
    adc1 = value.adc1
    adc2 = value.adc2
    state = value.state
  }

  func toDomain() -> VescFaultCaptureSample {
    VescFaultCaptureSample(
      capturedAtMs: capturedAtMs,
      speed: speed,
      dutyCycle: dutyCycle,
      erpm: erpm,
      batteryVoltage: batteryVoltage,
      batteryCurrent: batteryCurrent,
      motorCurrent: motorCurrent,
      tempMosfet: tempMosfet,
      tempMotor: tempMotor,
      pitch: pitch,
      roll: roll,
      balancePitch: balancePitch,
      adc1: adc1,
      adc2: adc2,
      state: state
    )
  }
}

private struct WireFaultCapture: Codable {
  let occurrenceId: String
  let boardId: String
  let startedAtMs: Int64
  let openedAtMs: Int64
  let sampleCount: Int?
  let samples: [WireFaultCaptureSample]?

  init(_ value: StandaloneFaultCapture) {
    occurrenceId = value.capture.occurrenceId
    boardId = value.capture.boardId
    startedAtMs = value.capture.startedAtMs
    openedAtMs = value.capture.openedAtMs
    sampleCount = value.capture.sampleCount
    samples = value.samples.map(WireFaultCaptureSample.init)
  }

  func toDomain() -> StandaloneFaultCapture {
    let decodedSamples = (samples ?? []).map { $0.toDomain() }
    let capture = VescFaultCapture(
      occurrenceId: occurrenceId,
      boardId: boardId,
      startedAtMs: startedAtMs,
      openedAtMs: openedAtMs,
      sampleCount: sampleCount ?? decodedSamples.count
    )
    return StandaloneFaultCapture(capture: capture, samples: decodedSamples)
  }
}

private struct WireBoardWarning: Codable {
  let kind: String
  let severity: String
  let firstDetectedAtMs: Int64
  let lastDetectedAtMs: Int64
  let payloadJson: String

  init(_ value: StandaloneBoardWarning) {
    kind = value.kind
    severity = value.severity.rawValue
    firstDetectedAtMs = value.firstDetectedAtMs
    lastDetectedAtMs = value.lastDetectedAtMs
    payloadJson = value.payloadJson
  }

  func toDomain() throws -> StandaloneBoardWarning {
    let parsedSeverity: BoardWarningSeverity
    do {
      parsedSeverity = try BoardWarningSeverity.fromWire(severity)
    } catch {
      throw StandaloneWireError.malformed("Invalid BoardWarningSeverity: \(severity)")
    }
    return StandaloneBoardWarning(
      kind: kind,
      severity: parsedSeverity,
      firstDetectedAtMs: firstDetectedAtMs,
      lastDetectedAtMs: lastDetectedAtMs,
      payloadJson: payloadJson
    )
  }
}

private struct WireRideBatch: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let batchId: String
  let boardId: String
  let controllerId: String?
  let clockOffsetMs: Int64?
  let telemetryChunks: [WireMinuteChunk]?
  let rideTrackChunks: [WireMinuteChunk]?
  let markers: [WireRideMarker]?
  let faultOccurrences: [WireFaultOccurrence]?
  let faultCaptures: [WireFaultCapture]?
  let boardWarnings: [WireBoardWarning]?
  let lastBattery: WireLastBattery?
  let lastOdometer: WireLastOdometer?

  init(_ value: StandaloneRideBatch) throws {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    batchId = value.batchId
    boardId = value.boardId
    controllerId = value.controllerId
    clockOffsetMs = value.clockOffsetMs
    telemetryChunks = value.telemetryChunks.isEmpty ? nil : value.telemetryChunks.map(WireMinuteChunk.init)
    rideTrackChunks = value.rideTrackChunks.isEmpty ? nil : value.rideTrackChunks.map(WireMinuteChunk.init)
    markers = value.markers.isEmpty ? nil : value.markers.map(WireRideMarker.init)
    faultOccurrences = value.faultOccurrences.isEmpty ? nil : value.faultOccurrences.map(WireFaultOccurrence.init)
    faultCaptures = value.faultCaptures.isEmpty ? nil : value.faultCaptures.map(WireFaultCapture.init)
    boardWarnings = value.boardWarnings.isEmpty ? nil : value.boardWarnings.map(WireBoardWarning.init)
    lastBattery = try value.lastBattery.map(WireLastBattery.init)
    lastOdometer = try value.lastOdometer.map(WireLastOdometer.init)
  }

  func toDomain() throws -> StandaloneRideBatch {
    StandaloneRideBatch(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      batchId: batchId,
      boardId: boardId,
      controllerId: controllerId,
      clockOffsetMs: clockOffsetMs ?? defaultClockOffsetMs,
      telemetryChunks: (telemetryChunks ?? []).map { $0.toDomain() },
      rideTrackChunks: (rideTrackChunks ?? []).map { $0.toDomain() },
      markers: (markers ?? []).map { $0.toDomain() },
      faultOccurrences: (faultOccurrences ?? []).map { $0.toDomain() },
      faultCaptures: (faultCaptures ?? []).map { $0.toDomain() },
      boardWarnings: try (boardWarnings ?? []).map { try $0.toDomain() },
      lastBattery: try lastBattery?.toDomain(),
      lastOdometer: try lastOdometer?.toDomain()
    )
  }
}
