import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `STANDALONE_SCHEMA_VERSION`
public let standaloneSchemaVersion = 1

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `STANDALONE_READER_VERSION`
public let standaloneReaderVersion = 1

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `STANDALONE_COLD_STATE_SOFT_CAP_BYTES`
public let standaloneColdStateSoftCapBytes = 48 * 1024

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `DEFAULT_CLOCK_OFFSET_MS`
public let defaultClockOffsetMs: Int64 = 0

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `STANDALONE_MINUTE_BUCKET_MS`
public let standaloneMinuteBucketMs: Int64 = 60_000

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `StandaloneWirePaths`
public enum StandaloneWireChannel {
  public static let configPath = "/standalone/config"
  public static let configChannel = "standaloneConfig"
  public static let configDataKey = "payload"
  public static let clockPath = "/standalone/clock"
  public static let clockPongPath = "/standalone/clock-pong"
  public static let clockMessageKey = "standaloneClock"
  public static let sessionPath = "/standalone/session"
  public static let sessionMessageKey = "standaloneSession"
  public static let batchPath = "/standalone/batch"
  public static let batchAckPath = "/standalone/batch-ack"
  public static let batchAckMessageKey = "standaloneBatchAck"
  public static let yieldPath = "/standalone/yield"
  public static let yieldMessageKey = "standaloneYield"
  public static let yieldedPath = "/standalone/yielded"
  public static let takeoverCompletePath = "/standalone/takeover-complete"
  public static let takeoverCompleteMessageKey = "standaloneTakeoverComplete"
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `StandaloneWireException`
public enum StandaloneWireError: Error, Equatable, Sendable {
  case malformed(String)
  case unsupportedVersion(minReaderVersion: Int, supportedVersion: Int)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `computeClockOffsetMs`
public func computeClockOffsetMs(
  watchSentAtMs: Int64,
  watchReceivedAtMs: Int64,
  phoneAtMs: Int64
) -> Int64 {
  let midpoint = watchSentAtMs + (watchReceivedAtMs - watchSentAtMs) / 2
  return phoneAtMs - midpoint
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `floorMinuteStartMs`
public func floorMinuteStartMs(_ timestampMs: Int64) -> Int64 {
  let bucket = standaloneMinuteBucketMs
  let remainder = timestampMs % bucket
  if remainder == 0 { return timestampMs }
  return timestampMs >= 0 ? timestampMs - remainder : timestampMs - remainder - bucket
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/standalone/StandaloneWire.kt `phoneMinuteStartMs`
public func phoneMinuteStartMs(watchMs: Int64, clockOffsetMs: Int64) -> Int64 {
  floorMinuteStartMs(watchMs + clockOffsetMs)
}

struct StandaloneVersionHeader: Decodable {
  let schemaVersion: Int
  let minReaderVersion: Int
}

func makeStandaloneEncoder() -> JSONEncoder {
  let encoder = JSONEncoder()
  encoder.dataEncodingStrategy = .base64
  return encoder
}

func makeStandaloneDecoder() -> JSONDecoder {
  let decoder = JSONDecoder()
  decoder.dataDecodingStrategy = .base64
  return decoder
}

func encodeStandaloneJSON<T: Encodable>(_ value: T) throws -> Data {
  do {
    return try makeStandaloneEncoder().encode(value)
  } catch let error as StandaloneWireError {
    throw error
  } catch {
    throw StandaloneWireError.malformed(error.localizedDescription)
  }
}

func decodeStandaloneJSON<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
  let decoder = makeStandaloneDecoder()
  let header: StandaloneVersionHeader
  do {
    header = try decoder.decode(StandaloneVersionHeader.self, from: data)
  } catch {
    throw StandaloneWireError.malformed("Invalid or missing version header: \(error.localizedDescription)")
  }
  guard header.schemaVersion >= 1, header.minReaderVersion >= 1 else {
    throw StandaloneWireError.malformed(
      "Invalid version header: schema=\(header.schemaVersion) minReader=\(header.minReaderVersion)"
    )
  }
  guard header.minReaderVersion <= standaloneReaderVersion else {
    throw StandaloneWireError.unsupportedVersion(
      minReaderVersion: header.minReaderVersion,
      supportedVersion: standaloneReaderVersion
    )
  }
  do {
    return try decoder.decode(type, from: data)
  } catch let error as StandaloneWireError {
    throw error
  } catch {
    throw StandaloneWireError.malformed(error.localizedDescription)
  }
}

func requireFiniteDouble(_ value: Double, field: String) throws -> Double {
  guard value.isFinite else {
    throw StandaloneWireError.malformed("Non-finite double for \(field)")
  }
  return value
}

struct WireFaultOccurrence: Codable {
  let id: String
  let boardId: String
  let code: Int
  let occurredAtMs: Int64
  let lastObservedAtMs: Int64
  let clearedAtMs: Int64?
  let dismissed: Bool

  init(_ occurrence: VescFaultOccurrence) {
    id = occurrence.id
    boardId = occurrence.boardId
    code = occurrence.code
    occurredAtMs = occurrence.occurredAtMs
    lastObservedAtMs = occurrence.lastObservedAtMs
    clearedAtMs = occurrence.clearedAtMs
    dismissed = occurrence.dismissed
  }

  func toDomain() -> VescFaultOccurrence {
    VescFaultOccurrence(
      id: id,
      boardId: boardId,
      code: code,
      occurredAtMs: occurredAtMs,
      lastObservedAtMs: lastObservedAtMs,
      clearedAtMs: clearedAtMs,
      dismissed: dismissed
    )
  }
}
