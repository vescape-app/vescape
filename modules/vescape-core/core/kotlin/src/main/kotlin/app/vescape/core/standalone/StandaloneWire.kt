package app.vescape.core.standalone

import app.vescape.core.faults.VescFaultOccurrence
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `standaloneSchemaVersion`
 */
const val STANDALONE_SCHEMA_VERSION = 1

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `standaloneReaderVersion`
 */
const val STANDALONE_READER_VERSION = 1

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `standaloneColdStateSoftCapBytes`
 */
const val STANDALONE_COLD_STATE_SOFT_CAP_BYTES = 48 * 1024

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `defaultClockOffsetMs`
 */
const val DEFAULT_CLOCK_OFFSET_MS = 0L

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `standaloneMinuteBucketMs`
 */
const val STANDALONE_MINUTE_BUCKET_MS = 60_000L

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `StandaloneWireChannel`
 */
object StandaloneWirePaths {
  const val CONFIG_PATH = "/standalone/config"
  const val CONFIG_CHANNEL = "standaloneConfig"
  const val CONFIG_DATA_KEY = "payload"
  const val CLOCK_PATH = "/standalone/clock"
  const val CLOCK_PONG_PATH = "/standalone/clock-pong"
  const val CLOCK_MESSAGE_KEY = "standaloneClock"
  const val SESSION_PATH = "/standalone/session"
  const val SESSION_MESSAGE_KEY = "standaloneSession"
  const val BATCH_PATH = "/standalone/batch"
  const val BATCH_ACK_PATH = "/standalone/batch-ack"
  const val BATCH_ACK_MESSAGE_KEY = "standaloneBatchAck"
  const val YIELD_PATH = "/standalone/yield"
  const val YIELD_MESSAGE_KEY = "standaloneYield"
  const val YIELDED_PATH = "/standalone/yielded"
  const val TAKEOVER_COMPLETE_PATH = "/standalone/takeover-complete"
  const val TAKEOVER_COMPLETE_MESSAGE_KEY = "standaloneTakeoverComplete"
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `StandaloneWireError`
 */
class StandaloneWireException(
  message: String,
  val unsupportedMinReaderVersion: Int? = null,
  cause: Throwable? = null,
) : RuntimeException(message, cause)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `computeClockOffsetMs`
 */
fun computeClockOffsetMs(
  watchSentAtMs: Long,
  watchReceivedAtMs: Long,
  phoneAtMs: Long,
): Long {
  val midpoint = watchSentAtMs + (watchReceivedAtMs - watchSentAtMs) / 2L
  return phoneAtMs - midpoint
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `floorMinuteStartMs`
 */
fun floorMinuteStartMs(timestampMs: Long): Long =
  Math.floorDiv(timestampMs, STANDALONE_MINUTE_BUCKET_MS) * STANDALONE_MINUTE_BUCKET_MS

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneWire.swift `phoneMinuteStartMs`
 */
fun phoneMinuteStartMs(watchMs: Long, clockOffsetMs: Long): Long =
  floorMinuteStartMs(watchMs + clockOffsetMs)

internal fun parseRootJson(bytes: ByteArray): JSONObject {
  val raw = String(bytes, StandardCharsets.UTF_8)
  return try {
    JSONObject(raw)
  } catch (error: Exception) {
    throw StandaloneWireException("Invalid JSON payload", cause = error)
  }
}

internal fun JSONObject.toUtf8Bytes(): ByteArray = toString().toByteArray(StandardCharsets.UTF_8)

internal fun JSONObject.putVersion(schemaVersion: Int, minReaderVersion: Int): JSONObject {
  put("schemaVersion", schemaVersion)
  put("minReaderVersion", minReaderVersion)
  return this
}

internal fun JSONObject.requireSupportedVersion(): Pair<Int, Int> {
  val schemaVersion = requireInt("schemaVersion")
  val minReaderVersion = requireInt("minReaderVersion")
  if (schemaVersion < 1 || minReaderVersion < 1) {
    throw StandaloneWireException("Invalid version header: schema=$schemaVersion minReader=$minReaderVersion")
  }
  if (minReaderVersion > STANDALONE_READER_VERSION) {
    throw StandaloneWireException(
      "Unsupported minReaderVersion $minReaderVersion (supported <= $STANDALONE_READER_VERSION)",
      unsupportedMinReaderVersion = minReaderVersion,
    )
  }
  return schemaVersion to minReaderVersion
}

internal fun JSONObject.requireString(key: String): String {
  if (!has(key) || isNull(key)) throw StandaloneWireException("Missing string field: $key")
  val value = opt(key)
  if (value !is String) throw StandaloneWireException("Expected string field: $key")
  return value
}

internal fun JSONObject.optionalString(key: String): String? {
  if (!has(key) || isNull(key)) return null
  val value = opt(key)
  if (value !is String) throw StandaloneWireException("Expected string field: $key")
  return value
}

internal fun JSONObject.requireInt(key: String): Int {
  val value = requireNumber(key)
  val asLong = value.toLong()
  if (value.toDouble() != asLong.toDouble() || asLong < Int.MIN_VALUE || asLong > Int.MAX_VALUE) {
    throw StandaloneWireException("Expected int field: $key")
  }
  return asLong.toInt()
}

internal fun JSONObject.optionalInt(key: String): Int? {
  if (!has(key) || isNull(key)) return null
  return requireInt(key)
}

internal fun JSONObject.requireLong(key: String): Long {
  val value = requireNumber(key)
  if (value is Long || value is Int || value is Short || value is Byte) return value.toLong()
  val d = value.toDouble()
  if (!d.isFinite() || d != Math.rint(d)) throw StandaloneWireException("Expected long field: $key")
  return d.toLong()
}

internal fun JSONObject.optionalLong(key: String): Long? {
  if (!has(key) || isNull(key)) return null
  return requireLong(key)
}

internal fun JSONObject.requireDouble(key: String): Double {
  val d = requireNumber(key).toDouble()
  if (!d.isFinite()) throw StandaloneWireException("Non-finite double field: $key")
  return d
}

internal fun JSONObject.optionalDouble(key: String): Double? {
  if (!has(key) || isNull(key)) return null
  return requireDouble(key)
}

internal fun JSONObject.requireBoolean(key: String): Boolean {
  if (!has(key) || isNull(key)) throw StandaloneWireException("Missing boolean field: $key")
  val value = opt(key)
  if (value !is Boolean) throw StandaloneWireException("Expected boolean field: $key")
  return value
}

internal fun JSONObject.optionalBoolean(key: String): Boolean? {
  if (!has(key) || isNull(key)) return null
  return requireBoolean(key)
}

internal fun JSONObject.requireObject(key: String): JSONObject {
  if (!has(key) || isNull(key)) throw StandaloneWireException("Missing object field: $key")
  return optJSONObject(key) ?: throw StandaloneWireException("Expected object field: $key")
}

internal fun JSONObject.optionalObject(key: String): JSONObject? {
  if (!has(key) || isNull(key)) return null
  return optJSONObject(key) ?: throw StandaloneWireException("Expected object field: $key")
}

internal fun JSONObject.optionalArray(key: String): JSONArray? {
  if (!has(key) || isNull(key)) return null
  return optJSONArray(key) ?: throw StandaloneWireException("Expected array field: $key")
}

internal fun JSONObject.putFiniteDouble(key: String, value: Double) {
  if (!value.isFinite()) throw StandaloneWireException("Non-finite double for $key")
  put(key, value)
}

private fun JSONObject.requireNumber(key: String): Number {
  if (!has(key) || isNull(key)) throw StandaloneWireException("Missing number field: $key")
  val value = opt(key)
  if (value !is Number) throw StandaloneWireException("Expected number field: $key")
  return value
}

internal fun encodeFaultOccurrenceJson(occurrence: VescFaultOccurrence): JSONObject = JSONObject().apply {
  put("id", occurrence.id)
  put("boardId", occurrence.boardId)
  put("code", occurrence.code)
  put("occurredAtMs", occurrence.occurredAtMs)
  put("lastObservedAtMs", occurrence.lastObservedAtMs)
  occurrence.clearedAtMs?.let { put("clearedAtMs", it) }
  put("dismissed", occurrence.dismissed)
}

internal fun decodeFaultOccurrenceJson(obj: JSONObject): VescFaultOccurrence = VescFaultOccurrence(
  id = obj.requireString("id"),
  boardId = obj.requireString("boardId"),
  code = obj.requireInt("code"),
  occurredAtMs = obj.requireLong("occurredAtMs"),
  lastObservedAtMs = obj.requireLong("lastObservedAtMs"),
  clearedAtMs = obj.optionalLong("clearedAtMs"),
  dismissed = obj.requireBoolean("dismissed"),
)
