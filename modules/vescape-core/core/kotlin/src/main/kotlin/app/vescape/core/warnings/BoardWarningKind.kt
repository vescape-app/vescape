package app.vescape.core.warnings

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningKind.swift
 * @parity /modules/vescape-core/src/index.ts `BoardWarningKind`
 */
enum class BoardWarningKind(val wire: String) {
  CELL_SPREAD("cell-spread"),
  BATTERY_CONFIG_MISMATCH("battery-config-mismatch"),
  FOOTPAD_DISABLED("footpad-disabled"),
  LV_PUSHBACK_LOW("lv-pushback-low"),
  HV_PUSHBACK_HIGH("hv-pushback-high"),
  DUTY_PUSHBACK_HIGH("duty-pushback-high"),
  ;

  companion object {
    val RETIRED_WIRE = listOf("moving-fault-disabled")
  }
}

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningKind.swift `BoardWarningSeverity`
 * @parity /modules/vescape-core/src/index.ts `BoardWarningSeverity`
 */
enum class BoardWarningSeverity(val wire: String) {
  WARN("warn"),
  CRITICAL("critical");

  companion object {
    fun fromWire(value: String): BoardWarningSeverity =
      requireNotNull(entries.firstOrNull { it.wire == value }) { "Invalid Board Warning severity" }
  }
}

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningKind.swift `BoardWarningPayload`
 */
internal fun boardWarningRound4(value: Double): Double =
  Math.copySign(Math.round(Math.abs(value) * 10_000.0) / 10_000.0, value)

internal fun boardWarningPayload(vararg fields: Pair<String, Any>): String =
  fields.sortedBy { it.first }.joinToString(",", "{", "}") { (key, value) ->
    "${jsonString(key)}:${jsonValue(value)}"
  }

private fun jsonValue(value: Any): String = when (value) {
  is String -> jsonString(value)
  is Boolean, is Int, is Long -> value.toString()
  is Double -> {
    require(value.isFinite()) { "Board Warning payload number must be finite" }
    if (value == Math.rint(value) && Math.abs(value) < 1e15) value.toLong().toString() else value.toString()
  }
  else -> throw IllegalArgumentException("Unsupported Board Warning payload value")
}

private fun jsonString(value: String): String = buildString {
  append('"')
  for (c in value) {
    when {
      c == '"' -> append("\\\"")
      c == '\\' -> append("\\\\")
      c == '/' -> append("\\/")
      c < ' ' -> append("\\u%04x".format(c.code))
      else -> append(c)
    }
  }
  append('"')
}
