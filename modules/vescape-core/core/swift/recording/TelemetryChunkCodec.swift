import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/TelemetryChunkCodec.kt `TelemetrySample`
public struct TelemetrySample: Equatable, Sendable {
  public var capturedAtMs: Int64
  public var elapsedRealtimeMs: Int64
  public var canId: Int32?
  public var flags: Int32
  public var values: [Int64?]

  public init(capturedAtMs: Int64, elapsedRealtimeMs: Int64, canId: Int32?, flags: Int32, values: [Int64?]) {
    self.capturedAtMs = capturedAtMs
    self.elapsedRealtimeMs = elapsedRealtimeMs
    self.canId = canId
    self.flags = flags
    self.values = values
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/TelemetryChunkCodec.kt `TELEMETRY_FLAG_KEYFRAME`
public let TELEMETRY_FLAG_KEYFRAME = 1

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/TelemetryChunkCodec.kt `TELEMETRY_CHUNK_VALUE_COLUMNS`
public let TELEMETRY_CHUNK_VALUE_COLUMNS = 17

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/TelemetryChunkCodec.kt `reconstructTelemetryValues`
public func reconstructTelemetryValues(_ values: inout [Int64?], flags: Int, changedMask1: Int, row: [Int64?]) {
  let keyframe = flags & TELEMETRY_FLAG_KEYFRAME != 0
  if keyframe { values = [Int64?](repeating: nil, count: values.count) }
  for i in values.indices where keyframe || changedMask1 & (1 << i) != 0 { values[i] = row[i] }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/TelemetryChunkCodec.kt `TelemetryChunkCodec`
public enum TelemetryChunkCodec {
  public static let version = 1
  private static let columns = 4 + TELEMETRY_CHUNK_VALUE_COLUMNS
  private static let longColumn = 14

  public static func encode(_ samples: [TelemetrySample]) throws -> Data {
    let base = samples.first?.capturedAtMs ?? 0
    return try MinuteChunkBlob.encode(version: version, count: samples.count, baseMs: base) { body in
      body.column(start: base, samples.map(\.capturedAtMs))
      body.column(start: 0, samples.map(\.elapsedRealtimeMs))
      body.column(start: 0, samples.map { Int64($0.flags) })
      body.nullableColumn(samples.map { $0.canId.map(Int64.init) })
      guard samples.allSatisfy({ $0.values.count == TELEMETRY_CHUNK_VALUE_COLUMNS }) else {
        throw ChunkFormatError(description: "sample needs \(TELEMETRY_CHUNK_VALUE_COLUMNS) values")
      }
      for column in 0..<TELEMETRY_CHUNK_VALUE_COLUMNS {
        let values = samples.map { $0.values[column] }
        if column == longColumn { body.nullableColumn(values) } else { try body.nullableIntColumn(values) }
      }
    }
  }

  public static func decode(_ blob: Data) throws -> [TelemetrySample] {
    try MinuteChunkBlob.decode(blob, version: version, columns: columns) { body, baseMs in
      let captured = try body.column(start: baseMs)
      let elapsed = try body.column(start: 0)
      let flags = try body.intColumn()
      let canIds = try body.nullableIntColumn()
      var values = [[Int64?]]()
      for column in 0..<TELEMETRY_CHUNK_VALUE_COLUMNS {
        values.append(column == longColumn ? try body.nullableColumn() : try body.nullableIntColumn())
      }
      return (0..<body.count).map { i in
        TelemetrySample(capturedAtMs: captured[i], elapsedRealtimeMs: elapsed[i], canId: canIds[i].map { Int32($0) },
          flags: Int32(flags[i]), values: values.map { $0[i] })
      }
    }
  }
}
