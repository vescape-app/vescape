package expo.modules.vescapecore.sync

import java.util.Base64

/**
 * @parity /modules/vescape-core/ios/sync/SyncJson.swift `SyncJsonWriter`
 */
internal class SyncJsonWriter(private val table: SyncTable) {
  private val buffer = StringBuilder("{")
  private var first = true

  fun string(name: String, value: String) {
    field(name)
    appendEscaped(value)
  }

  fun nullableString(name: String, value: String?) {
    field(name)
    if (value == null) buffer.append("null") else appendEscaped(value)
  }

  fun long(name: String, value: Long) {
    field(name)
    buffer.append(value)
  }

  fun nullableLong(name: String, value: Long?) {
    field(name)
    if (value == null) buffer.append("null") else buffer.append(value)
  }

  fun int(name: String, value: Int) {
    field(name)
    buffer.append(value)
  }

  fun nullableInt(name: String, value: Int?) {
    field(name)
    if (value == null) buffer.append("null") else buffer.append(value)
  }

  fun double(name: String, value: Double) {
    if (!value.isFinite()) throw SyncProtocolException(table, name, "non-finite number")
    field(name)
    appendNumber(value)
  }

  fun nullableDouble(name: String, value: Double?) {
    if (value != null && !value.isFinite()) throw SyncProtocolException(table, name, "non-finite number")
    field(name)
    if (value == null) buffer.append("null") else appendNumber(value)
  }

  fun bool(name: String, value: Boolean) {
    field(name)
    buffer.append(if (value) "true" else "false")
  }

  fun base64(name: String, value: ByteArray) {
    field(name)
    buffer.append('"').append(Base64.getEncoder().encodeToString(value)).append('"')
  }

  fun finish(): String {
    buffer.append('}')
    return buffer.toString()
  }

  private fun field(name: String) {
    if (!first) buffer.append(',')
    first = false
    buffer.append('"').append(name).append("\":")
  }

  private fun appendNumber(value: Double) {
    val normalized = if (value == 0.0) 0.0 else value
    val asLong = normalized.toLong()
    if (normalized == asLong.toDouble() && asLong in -MAX_SYNC_WIRE_MS..MAX_SYNC_WIRE_MS) {
      buffer.append(asLong)
    } else {
      buffer.append(normalized)
    }
  }

  private fun appendEscaped(value: String) {
    buffer.append('"')
    for (ch in value) {
      when (ch) {
        '"' -> buffer.append("\\\"")
        '\\' -> buffer.append("\\\\")
        '\b' -> buffer.append("\\b")
        '\u000C' -> buffer.append("\\f")
        '\n' -> buffer.append("\\n")
        '\r' -> buffer.append("\\r")
        '\t' -> buffer.append("\\t")
        else -> if (ch.code < 0x20) {
          buffer.append("\\u%04x".format(ch.code))
        } else {
          buffer.append(ch)
        }
      }
    }
    buffer.append('"')
  }
}
