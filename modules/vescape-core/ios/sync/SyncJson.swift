import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncJson.kt `SyncJsonWriter`
final class SyncJsonWriter {
  private let table: SyncTable
  private var buffer = "{"
  private var first = true

  init(table: SyncTable) {
    self.table = table
  }

  func string(_ name: String, _ value: String) {
    field(name)
    appendEscaped(value)
  }

  func nullableString(_ name: String, _ value: String?) {
    field(name)
    if let value { appendEscaped(value) } else { buffer.append("null") }
  }

  func int64(_ name: String, _ value: Int64) {
    field(name)
    buffer.append(String(value))
  }

  func nullableInt64(_ name: String, _ value: Int64?) {
    field(name)
    if let value { buffer.append(String(value)) } else { buffer.append("null") }
  }

  func int(_ name: String, _ value: Int) {
    field(name)
    buffer.append(String(value))
  }

  func nullableInt(_ name: String, _ value: Int?) {
    field(name)
    if let value { buffer.append(String(value)) } else { buffer.append("null") }
  }

  func double(_ name: String, _ value: Double) throws {
    guard value.isFinite else {
      throw SyncProtocolException(table: table, field: name, detail: "non-finite number")
    }
    field(name)
    appendNumber(value)
  }

  func nullableDouble(_ name: String, _ value: Double?) throws {
    if let value, !value.isFinite {
      throw SyncProtocolException(table: table, field: name, detail: "non-finite number")
    }
    field(name)
    if let value { appendNumber(value) } else { buffer.append("null") }
  }

  func bool(_ name: String, _ value: Bool) {
    field(name)
    buffer.append(value ? "true" : "false")
  }

  func base64(_ name: String, _ value: Data) {
    field(name)
    buffer.append("\"")
    buffer.append(value.base64EncodedString())
    buffer.append("\"")
  }

  func finish() -> String {
    buffer.append("}")
    return buffer
  }

  private func field(_ name: String) {
    if !first { buffer.append(",") }
    first = false
    buffer.append("\"")
    buffer.append(name)
    buffer.append("\":")
  }

  private func appendNumber(_ value: Double) {
    let normalized = value == 0.0 ? 0.0 : value
    if normalized.truncatingRemainder(dividingBy: 1.0) == 0.0,
       normalized >= Double(-MAX_SYNC_WIRE_MS),
       normalized <= Double(MAX_SYNC_WIRE_MS) {
      buffer.append(String(Int64(normalized)))
    } else {
      buffer.append(String(normalized))
    }
  }

  private func appendEscaped(_ value: String) {
    buffer.append("\"")
    for scalar in value.unicodeScalars {
      switch scalar.value {
      case 0x22: buffer.append("\\\"")
      case 0x5C: buffer.append("\\\\")
      case 0x08: buffer.append("\\b")
      case 0x0C: buffer.append("\\f")
      case 0x0A: buffer.append("\\n")
      case 0x0D: buffer.append("\\r")
      case 0x09: buffer.append("\\t")
      case 0x00..<0x20:
        buffer.append(String(format: "\\u%04x", scalar.value))
      default:
        buffer.unicodeScalars.append(scalar)
      }
    }
    buffer.append("\"")
  }
}
