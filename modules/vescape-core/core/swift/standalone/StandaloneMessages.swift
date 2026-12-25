import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `BatchAckStatus`
public enum BatchAckStatus: String, CaseIterable, Equatable, Sendable {
  case staged
  case committed
  case blocked
  case rejected
  case fenced

  public static func fromWire(_ value: String) throws -> BatchAckStatus {
    guard let status = BatchAckStatus(rawValue: value) else {
      throw StandaloneWireError.malformed("Unknown BatchAckStatus: \(value)")
    }
    return status
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `BatchAck`
public struct BatchAck: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let batchId: String
  public let status: BatchAckStatus
  public let reason: String?

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    batchId: String,
    status: BatchAckStatus,
    reason: String? = nil
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.batchId = batchId
    self.status = status
    self.reason = reason
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `WatchSessionState`
public enum WatchSessionState: String, CaseIterable, Equatable, Sendable {
  case connecting
  case connected
  case reconnecting
  case yielding
  case ended

  public static func fromWire(_ value: String) throws -> WatchSessionState {
    guard let state = WatchSessionState(rawValue: value) else {
      throw StandaloneWireError.malformed("Unknown WatchSessionState: \(value)")
    }
    return state
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `WatchSessionStatus`
public struct WatchSessionStatus: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let sessionId: String
  public let boardId: String
  public let state: WatchSessionState
  public let recording: Bool
  public let sinceMs: Int64
  public let updatedAtMs: Int64

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    sessionId: String,
    boardId: String,
    state: WatchSessionState,
    recording: Bool,
    sinceMs: Int64,
    updatedAtMs: Int64
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.sessionId = sessionId
    self.boardId = boardId
    self.state = state
    self.recording = recording
    self.sinceMs = sinceMs
    self.updatedAtMs = updatedAtMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `StandaloneRecordingIntent`
public enum StandaloneRecordingIntent: String, CaseIterable, Equatable, Sendable {
  case `continue` = "continue"
  case stopped = "stopped"
  case `default` = "default"

  public static func fromWire(_ value: String) throws -> StandaloneRecordingIntent {
    guard let intent = StandaloneRecordingIntent(rawValue: value) else {
      throw StandaloneWireError.malformed("Unknown StandaloneRecordingIntent: \(value)")
    }
    return intent
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `YieldRequest`
public struct YieldRequest: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let requestId: String
  public let sessionId: String
  public let boardId: String

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    requestId: String,
    sessionId: String,
    boardId: String
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.requestId = requestId
    self.sessionId = sessionId
    self.boardId = boardId
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `YieldedReply`
public struct YieldedReply: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let requestId: String
  public let recordingIntent: StandaloneRecordingIntent
  public let recordingStartedAtMs: Int64?
  public let openFault: VescFaultOccurrence?
  public let lastBattery: StandaloneLastBattery?
  public let lastOdometer: StandaloneLastOdometer?
  public let watchClockMs: Int64
  public let finalBatchId: String?
  public let clockOffsetMs: Int64?

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    requestId: String,
    recordingIntent: StandaloneRecordingIntent,
    recordingStartedAtMs: Int64? = nil,
    openFault: VescFaultOccurrence? = nil,
    lastBattery: StandaloneLastBattery? = nil,
    lastOdometer: StandaloneLastOdometer? = nil,
    watchClockMs: Int64,
    finalBatchId: String? = nil,
    clockOffsetMs: Int64? = nil
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.requestId = requestId
    self.recordingIntent = recordingIntent
    self.recordingStartedAtMs = recordingStartedAtMs
    self.openFault = openFault
    self.lastBattery = lastBattery
    self.lastOdometer = lastOdometer
    self.watchClockMs = watchClockMs
    self.finalBatchId = finalBatchId
    self.clockOffsetMs = clockOffsetMs
  }

  public func onPhoneClock(phoneNowMs: Int64) -> YieldedReply {
    guard clockOffsetMs == nil else { return normalizeClockOffset() }
    return YieldedReply(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      requestId: requestId,
      recordingIntent: recordingIntent,
      recordingStartedAtMs: recordingStartedAtMs,
      openFault: openFault,
      lastBattery: lastBattery,
      lastOdometer: lastOdometer,
      watchClockMs: watchClockMs,
      finalBatchId: finalBatchId,
      clockOffsetMs: phoneNowMs - watchClockMs
    ).normalizeClockOffset()
  }

  public func normalizeClockOffset() -> YieldedReply {
    let offset = clockOffsetMs ?? 0
    if offset == 0 && clockOffsetMs == 0 { return self }
    return YieldedReply(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      requestId: requestId,
      recordingIntent: recordingIntent,
      recordingStartedAtMs: recordingStartedAtMs.map { $0 + offset },
      openFault: openFault.map {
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
      lastBattery: lastBattery.map {
        StandaloneLastBattery(percent: $0.percent, voltage: $0.voltage, at: $0.at + offset)
      },
      lastOdometer: lastOdometer.map {
        StandaloneLastOdometer(meters: $0.meters, at: $0.at + offset)
      },
      watchClockMs: watchClockMs,
      finalBatchId: finalBatchId,
      clockOffsetMs: 0
    )
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `TakeoverComplete`
public struct TakeoverComplete: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let requestId: String
  public let sessionId: String
  public let boardId: String
  public let success: Bool
  public let reason: String?

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    requestId: String,
    sessionId: String,
    boardId: String,
    success: Bool = true,
    reason: String? = nil
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.requestId = requestId
    self.sessionId = sessionId
    self.boardId = boardId
    self.success = success
    self.reason = reason
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `ClockPing`
public struct ClockPing: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let watchSentAtMs: Int64

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    watchSentAtMs: Int64
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.watchSentAtMs = watchSentAtMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `ClockPong`
public struct ClockPong: Equatable, Sendable {
  public let schemaVersion: Int
  public let minReaderVersion: Int
  public let watchSentAtMs: Int64
  public let phoneAtMs: Int64

  public init(
    schemaVersion: Int = standaloneSchemaVersion,
    minReaderVersion: Int = standaloneReaderVersion,
    watchSentAtMs: Int64,
    phoneAtMs: Int64
  ) {
    self.schemaVersion = schemaVersion
    self.minReaderVersion = minReaderVersion
    self.watchSentAtMs = watchSentAtMs
    self.phoneAtMs = phoneAtMs
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneMessages.kt `StandaloneMessageCodec`
public enum StandaloneMessageCodec {
  public static func encodeBatchAck(_ ack: BatchAck) throws -> Data {
    try encodeStandaloneJSON(WireBatchAck(ack))
  }

  public static func decodeBatchAck(_ data: Data) throws -> BatchAck {
    try decodeStandaloneJSON(WireBatchAck.self, from: data).toDomain()
  }

  public static func encodeWatchSessionStatus(_ status: WatchSessionStatus) throws -> Data {
    try encodeStandaloneJSON(WireWatchSessionStatus(status))
  }

  public static func decodeWatchSessionStatus(_ data: Data) throws -> WatchSessionStatus {
    try decodeStandaloneJSON(WireWatchSessionStatus.self, from: data).toDomain()
  }

  public static func encodeYieldRequest(_ request: YieldRequest) throws -> Data {
    try encodeStandaloneJSON(WireYieldRequest(request))
  }

  public static func decodeYieldRequest(_ data: Data) throws -> YieldRequest {
    try decodeStandaloneJSON(WireYieldRequest.self, from: data).toDomain()
  }

  public static func encodeYieldedReply(_ reply: YieldedReply) throws -> Data {
    try encodeStandaloneJSON(WireYieldedReply(reply))
  }

  public static func decodeYieldedReply(_ data: Data) throws -> YieldedReply {
    try decodeStandaloneJSON(WireYieldedReply.self, from: data).toDomain()
  }

  public static func encodeTakeoverComplete(_ message: TakeoverComplete) throws -> Data {
    try encodeStandaloneJSON(WireTakeoverComplete(message))
  }

  public static func decodeTakeoverComplete(_ data: Data) throws -> TakeoverComplete {
    try decodeStandaloneJSON(WireTakeoverComplete.self, from: data).toDomain()
  }

  public static func encodeClockPing(_ ping: ClockPing) throws -> Data {
    try encodeStandaloneJSON(WireClockPing(ping))
  }

  public static func decodeClockPing(_ data: Data) throws -> ClockPing {
    try decodeStandaloneJSON(WireClockPing.self, from: data).toDomain()
  }

  public static func encodeClockPong(_ pong: ClockPong) throws -> Data {
    try encodeStandaloneJSON(WireClockPong(pong))
  }

  public static func decodeClockPong(_ data: Data) throws -> ClockPong {
    try decodeStandaloneJSON(WireClockPong.self, from: data).toDomain()
  }
}

private struct WireBatchAck: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let batchId: String
  let status: String
  let reason: String?

  init(_ value: BatchAck) {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    batchId = value.batchId
    status = value.status.rawValue
    reason = value.reason
  }

  func toDomain() throws -> BatchAck {
    BatchAck(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      batchId: batchId,
      status: try BatchAckStatus.fromWire(status),
      reason: reason
    )
  }
}

private struct WireWatchSessionStatus: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let sessionId: String
  let boardId: String
  let state: String
  let recording: Bool
  let sinceMs: Int64
  let updatedAtMs: Int64

  init(_ value: WatchSessionStatus) {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    sessionId = value.sessionId
    boardId = value.boardId
    state = value.state.rawValue
    recording = value.recording
    sinceMs = value.sinceMs
    updatedAtMs = value.updatedAtMs
  }

  func toDomain() throws -> WatchSessionStatus {
    WatchSessionStatus(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      sessionId: sessionId,
      boardId: boardId,
      state: try WatchSessionState.fromWire(state),
      recording: recording,
      sinceMs: sinceMs,
      updatedAtMs: updatedAtMs
    )
  }
}

private struct WireYieldRequest: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let requestId: String
  let sessionId: String
  let boardId: String

  init(_ value: YieldRequest) {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    requestId = value.requestId
    sessionId = value.sessionId
    boardId = value.boardId
  }

  func toDomain() -> YieldRequest {
    YieldRequest(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      requestId: requestId,
      sessionId: sessionId,
      boardId: boardId
    )
  }
}

private struct WireYieldedReply: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let requestId: String
  let recordingIntent: String
  let recordingStartedAtMs: Int64?
  let openFault: WireFaultOccurrence?
  let lastBattery: WireLastBattery?
  let lastOdometer: WireLastOdometer?
  let watchClockMs: Int64
  let finalBatchId: String?
  let clockOffsetMs: Int64?

  init(_ value: YieldedReply) throws {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    requestId = value.requestId
    recordingIntent = value.recordingIntent.rawValue
    recordingStartedAtMs = value.recordingStartedAtMs
    openFault = value.openFault.map(WireFaultOccurrence.init)
    lastBattery = try value.lastBattery.map(WireLastBattery.init)
    lastOdometer = try value.lastOdometer.map(WireLastOdometer.init)
    watchClockMs = value.watchClockMs
    finalBatchId = value.finalBatchId
    clockOffsetMs = value.clockOffsetMs
  }

  func toDomain() throws -> YieldedReply {
    YieldedReply(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      requestId: requestId,
      recordingIntent: try StandaloneRecordingIntent.fromWire(recordingIntent),
      recordingStartedAtMs: recordingStartedAtMs,
      openFault: openFault?.toDomain(),
      lastBattery: try lastBattery?.toDomain(),
      lastOdometer: try lastOdometer?.toDomain(),
      watchClockMs: watchClockMs,
      finalBatchId: finalBatchId,
      clockOffsetMs: clockOffsetMs
    )
  }
}

private struct WireTakeoverComplete: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let requestId: String
  let sessionId: String
  let boardId: String
  let success: Bool?
  let reason: String?

  init(_ value: TakeoverComplete) {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    requestId = value.requestId
    sessionId = value.sessionId
    boardId = value.boardId
    success = value.success
    reason = value.reason
  }

  func toDomain() -> TakeoverComplete {
    TakeoverComplete(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      requestId: requestId,
      sessionId: sessionId,
      boardId: boardId,
      success: success ?? true,
      reason: reason
    )
  }
}

private struct WireClockPing: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let watchSentAtMs: Int64

  init(_ value: ClockPing) {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    watchSentAtMs = value.watchSentAtMs
  }

  func toDomain() -> ClockPing {
    ClockPing(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      watchSentAtMs: watchSentAtMs
    )
  }
}

private struct WireClockPong: Codable {
  let schemaVersion: Int
  let minReaderVersion: Int
  let watchSentAtMs: Int64
  let phoneAtMs: Int64

  init(_ value: ClockPong) {
    schemaVersion = value.schemaVersion
    minReaderVersion = value.minReaderVersion
    watchSentAtMs = value.watchSentAtMs
    phoneAtMs = value.phoneAtMs
  }

  func toDomain() -> ClockPong {
    ClockPong(
      schemaVersion: schemaVersion,
      minReaderVersion: minReaderVersion,
      watchSentAtMs: watchSentAtMs,
      phoneAtMs: phoneAtMs
    )
  }
}
