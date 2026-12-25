import Compression
import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/MinuteChunkBlob.kt `ChunkFormatException`
public struct ChunkFormatError: Error, CustomStringConvertible {
  public let description: String

  public init(description: String) { self.description = description }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/MinuteChunkBlob.kt `MinuteChunkBlob`
/// @platform-diff Apple's raw-deflate encoder has a fixed level (5) instead of Android's 6; the
/// contract is decode equivalence, not identical bytes.
public enum MinuteChunkBlob {
  public static let maxSamples = 65_536
  private static let maxVarintBytes = 10

  public static func encode(version: Int, count: Int, baseMs: Int64, writeBody: (inout ChunkBodyWriter) throws -> Void) throws -> Data {
    guard count <= maxSamples else { throw ChunkFormatError(description: "too many samples: \(count)") }
    var body = ChunkBodyWriter()
    try writeBody(&body)
    var out: [UInt8] = [UInt8(version)]
    writeVarint(&out, UInt64(count))
    writeVarint(&out, zigzag(baseMs))
    out += try stream(COMPRESSION_STREAM_ENCODE, input: body.bytes, maxOutput: nil)
    return Data(out)
  }

  public static func decode<Sample>(
    _ blob: Data, version: Int, columns: Int, readBody: (inout ChunkBodyReader, Int64) throws -> [Sample]
  ) throws -> [Sample] {
    let bytes = [UInt8](blob)
    var header = ChunkReader(bytes: bytes)
    guard !header.atEnd else { throw ChunkFormatError(description: "empty blob") }
    let stored = Int(try header.byte())
    guard stored == version else { throw ChunkFormatError(description: "unknown version \(stored)") }
    let countRaw = try header.varint()
    guard countRaw <= UInt64(maxSamples) else { throw ChunkFormatError(description: "bad sample count \(countRaw)") }
    let count = Int(countRaw)
    let base = unzigzag(try header.varint())
    let body = try stream(COMPRESSION_STREAM_DECODE, input: Array(bytes[header.position...]),
      maxOutput: count * columns * (maxVarintBytes + 1) + columns)
    var reader = ChunkBodyReader(reader: ChunkReader(bytes: body), count: count)
    let samples = try readBody(&reader, base)
    guard reader.atEnd else { throw ChunkFormatError(description: "trailing body bytes") }
    return samples
  }

  private static func stream(_ operation: compression_stream_operation, input: [UInt8], maxOutput: Int?) throws -> [UInt8] {
    let streamPointer = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
    defer { streamPointer.deallocate() }
    guard compression_stream_init(streamPointer, operation, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
      throw ChunkFormatError(description: "compression init failed")
    }
    defer { compression_stream_destroy(streamPointer) }
    let bufferSize = 8192
    let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: bufferSize)
    defer { buffer.deallocate() }
    var out = [UInt8]()
    return try input.withUnsafeBufferPointer { source -> [UInt8] in
      streamPointer.pointee.src_ptr = source.baseAddress ?? UnsafePointer(buffer)
      streamPointer.pointee.src_size = source.count
      while true {
        streamPointer.pointee.dst_ptr = buffer
        streamPointer.pointee.dst_size = bufferSize
        let status = compression_stream_process(streamPointer, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
        out.append(contentsOf: UnsafeBufferPointer(start: buffer, count: bufferSize - streamPointer.pointee.dst_size))
        if let maxOutput, out.count > maxOutput { throw ChunkFormatError(description: "body exceeds bound") }
        switch status {
        case COMPRESSION_STATUS_OK:
          if streamPointer.pointee.src_size == 0, streamPointer.pointee.dst_size == bufferSize {
            throw ChunkFormatError(description: "truncated deflate stream")
          }
        case COMPRESSION_STATUS_END:
          return out
        default:
          throw ChunkFormatError(description: "corrupt deflate stream")
        }
      }
    }
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/MinuteChunkBlob.kt `ChunkBodyWriter`
public struct ChunkBodyWriter {
  fileprivate(set) var bytes = [UInt8]()

  public mutating func column(start: Int64, _ values: [Int64]) {
    var previous = start
    for v in values { writeVarint(&bytes, zigzag(v &- previous)); previous = v }
  }

  public mutating func intColumn(_ values: [Int64]) throws {
    for v in values { _ = try narrow(v) }
    column(start: 0, values)
  }

  public mutating func nullableColumn(_ values: [Int64?]) {
    var bitmap = [UInt8](repeating: 0, count: (values.count + 7) / 8)
    for (i, v) in values.enumerated() where v != nil { bitmap[i / 8] |= 1 << (i % 8) }
    bytes += bitmap
    column(start: 0, values.compactMap { $0 })
  }

  public mutating func nullableIntColumn(_ values: [Int64?]) throws {
    for case let v? in values { _ = try narrow(v) }
    nullableColumn(values)
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/recording/MinuteChunkBlob.kt `ChunkBodyReader`
public struct ChunkBodyReader {
  private var reader: ChunkReader
  public let count: Int
  var atEnd: Bool { reader.atEnd }

  init(reader: ChunkReader, count: Int) {
    self.reader = reader
    self.count = count
  }

  public mutating func column(start: Int64) throws -> [Int64] {
    var previous = start, values = [Int64]()
    values.reserveCapacity(count)
    for _ in 0..<count { previous = previous &+ unzigzag(try reader.varint()); values.append(previous) }
    return values
  }

  public mutating func intColumn() throws -> [Int64] { try column(start: 0).map(narrow) }

  public mutating func nullableColumn() throws -> [Int64?] {
    let bitmapStart = reader.position
    try reader.skip((count + 7) / 8)
    var previous: Int64 = 0, values = [Int64?]()
    values.reserveCapacity(count)
    for i in 0..<count {
      if reader.bytes[bitmapStart + i / 8] & (1 << (i % 8)) == 0 { values.append(nil); continue }
      previous = previous &+ unzigzag(try reader.varint())
      values.append(previous)
    }
    return values
  }

  public mutating func nullableIntColumn() throws -> [Int64?] { try nullableColumn().map { try $0.map(narrow) } }
}

struct ChunkReader {
  let bytes: [UInt8]
  private(set) var position = 0
  var atEnd: Bool { position >= bytes.count }

  init(bytes: [UInt8]) { self.bytes = bytes }

  mutating func byte() throws -> UInt8 {
    guard position < bytes.count else { throw ChunkFormatError(description: "truncated") }
    defer { position += 1 }
    return bytes[position]
  }
  mutating func skip(_ n: Int) throws {
    guard bytes.count - position >= n else { throw ChunkFormatError(description: "truncated") }
    position += n
  }
  mutating func varint() throws -> UInt64 {
    var result: UInt64 = 0
    for i in 0..<10 {
      let b = try byte()
      if i == 9 && b > 1 { throw ChunkFormatError(description: "varint overflow") }
      result |= UInt64(b & 0x7F) << (7 * UInt64(i))
      if b & 0x80 == 0 { return result }
    }
    throw ChunkFormatError(description: "varint overflow")
  }
}

private func narrow(_ value: Int64) throws -> Int64 {
  guard Int32(exactly: value) != nil else { throw ChunkFormatError(description: "value overflows 32 bits") }
  return value
}

private func zigzag(_ v: Int64) -> UInt64 { UInt64(bitPattern: (v << 1) ^ (v >> 63)) }
private func unzigzag(_ v: UInt64) -> Int64 { Int64(bitPattern: (v >> 1) ^ (0 &- (v & 1))) }

private func writeVarint(_ out: inout [UInt8], _ value: UInt64) {
  var v = value
  while v >= 0x80 { out.append(UInt8(v & 0x7F) | 0x80); v >>= 7 }
  out.append(UInt8(v))
}
