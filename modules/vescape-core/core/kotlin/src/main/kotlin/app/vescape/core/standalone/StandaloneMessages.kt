package app.vescape.core.standalone

import app.vescape.core.faults.VescFaultOccurrence
import org.json.JSONObject

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `BatchAckStatus`
 */
enum class BatchAckStatus(val wire: String) {
  STAGED("staged"),
  COMMITTED("committed"),
  BLOCKED("blocked"),
  REJECTED("rejected"),
  FENCED("fenced"),
  ;

  companion object {
    fun fromWire(value: String): BatchAckStatus =
      entries.firstOrNull { it.wire == value }
        ?: throw StandaloneWireException("Unknown BatchAckStatus: $value")
  }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `BatchAck`
 */
data class BatchAck(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val batchId: String,
  val status: BatchAckStatus,
  val reason: String? = null,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `WatchSessionState`
 */
enum class WatchSessionState(val wire: String) {
  CONNECTING("connecting"),
  CONNECTED("connected"),
  RECONNECTING("reconnecting"),
  YIELDING("yielding"),
  ENDED("ended"),
  ;

  companion object {
    fun fromWire(value: String): WatchSessionState =
      entries.firstOrNull { it.wire == value }
        ?: throw StandaloneWireException("Unknown WatchSessionState: $value")
  }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `WatchSessionStatus`
 */
data class WatchSessionStatus(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val sessionId: String,
  val boardId: String,
  val state: WatchSessionState,
  val recording: Boolean,
  val sinceMs: Long,
  val updatedAtMs: Long,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `StandaloneRecordingIntent`
 */
enum class StandaloneRecordingIntent(val wire: String) {
  CONTINUE("continue"),
  STOPPED("stopped"),
  DEFAULT("default"),
  ;

  companion object {
    fun fromWire(value: String): StandaloneRecordingIntent =
      entries.firstOrNull { it.wire == value }
        ?: throw StandaloneWireException("Unknown StandaloneRecordingIntent: $value")
  }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `YieldRequest`
 */
data class YieldRequest(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val requestId: String,
  val sessionId: String,
  val boardId: String,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `YieldedReply`
 */
data class YieldedReply(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val requestId: String,
  val recordingIntent: StandaloneRecordingIntent,
  val recordingStartedAtMs: Long? = null,
  val openFault: VescFaultOccurrence? = null,
  val lastBattery: StandaloneLastBattery? = null,
  val lastOdometer: StandaloneLastOdometer? = null,
  val watchClockMs: Long,
  val finalBatchId: String? = null,
  val clockOffsetMs: Long? = null,
) {
  fun onPhoneClock(phoneNowMs: Long): YieldedReply =
    (if (clockOffsetMs == null) copy(clockOffsetMs = phoneNowMs - watchClockMs) else this).normalizeClockOffset()

  fun normalizeClockOffset(): YieldedReply {
    val offset = clockOffsetMs ?: 0L
    if (offset == 0L) return if (clockOffsetMs == 0L) this else copy(clockOffsetMs = 0L)
    return copy(
      recordingStartedAtMs = recordingStartedAtMs?.let { it + offset },
      openFault = openFault?.copy(
        occurredAtMs = openFault.occurredAtMs + offset,
        lastObservedAtMs = openFault.lastObservedAtMs + offset,
        clearedAtMs = openFault.clearedAtMs?.let { it + offset },
      ),
      lastBattery = lastBattery?.copy(at = lastBattery.at + offset),
      lastOdometer = lastOdometer?.copy(at = lastOdometer.at + offset),
      clockOffsetMs = 0L,
    )
  }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `TakeoverComplete`
 */
data class TakeoverComplete(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val requestId: String,
  val sessionId: String,
  val boardId: String,
  val success: Boolean = true,
  val reason: String? = null,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `ClockPing`
 */
data class ClockPing(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val watchSentAtMs: Long,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `ClockPong`
 */
data class ClockPong(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val watchSentAtMs: Long,
  val phoneAtMs: Long,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneMessages.swift `StandaloneMessageCodec`
 */
object StandaloneMessageCodec {
  fun encodeBatchAck(ack: BatchAck): ByteArray = JSONObject()
    .putVersion(ack.schemaVersion, ack.minReaderVersion)
    .put("batchId", ack.batchId)
    .put("status", ack.status.wire)
    .apply { ack.reason?.let { put("reason", it) } }
    .toUtf8Bytes()

  fun decodeBatchAck(bytes: ByteArray): BatchAck {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    return BatchAck(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      batchId = root.requireString("batchId"),
      status = BatchAckStatus.fromWire(root.requireString("status")),
      reason = root.optionalString("reason"),
    )
  }

  fun encodeWatchSessionStatus(status: WatchSessionStatus): ByteArray = JSONObject()
    .putVersion(status.schemaVersion, status.minReaderVersion)
    .put("sessionId", status.sessionId)
    .put("boardId", status.boardId)
    .put("state", status.state.wire)
    .put("recording", status.recording)
    .put("sinceMs", status.sinceMs)
    .put("updatedAtMs", status.updatedAtMs)
    .toUtf8Bytes()

  fun decodeWatchSessionStatus(bytes: ByteArray): WatchSessionStatus {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    return WatchSessionStatus(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      sessionId = root.requireString("sessionId"),
      boardId = root.requireString("boardId"),
      state = WatchSessionState.fromWire(root.requireString("state")),
      recording = root.requireBoolean("recording"),
      sinceMs = root.requireLong("sinceMs"),
      updatedAtMs = root.requireLong("updatedAtMs"),
    )
  }

  fun encodeYieldRequest(request: YieldRequest): ByteArray = JSONObject()
    .putVersion(request.schemaVersion, request.minReaderVersion)
    .put("requestId", request.requestId)
    .put("sessionId", request.sessionId)
    .put("boardId", request.boardId)
    .toUtf8Bytes()

  fun decodeYieldRequest(bytes: ByteArray): YieldRequest {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    return YieldRequest(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      requestId = root.requireString("requestId"),
      sessionId = root.requireString("sessionId"),
      boardId = root.requireString("boardId"),
    )
  }

  fun encodeYieldedReply(reply: YieldedReply): ByteArray = JSONObject()
    .putVersion(reply.schemaVersion, reply.minReaderVersion)
    .put("requestId", reply.requestId)
    .put("recordingIntent", reply.recordingIntent.wire)
    .apply {
      reply.recordingStartedAtMs?.let { put("recordingStartedAtMs", it) }
      reply.openFault?.let { put("openFault", encodeFaultOccurrenceJson(it)) }
      reply.lastBattery?.let { put("lastBattery", encodeLastBatteryJson(it)) }
      reply.lastOdometer?.let { put("lastOdometer", encodeLastOdometerJson(it)) }
      put("watchClockMs", reply.watchClockMs)
      reply.finalBatchId?.let { put("finalBatchId", it) }
      reply.clockOffsetMs?.let { put("clockOffsetMs", it) }
    }
    .toUtf8Bytes()

  fun decodeYieldedReply(bytes: ByteArray): YieldedReply {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    return YieldedReply(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      requestId = root.requireString("requestId"),
      recordingIntent = StandaloneRecordingIntent.fromWire(root.requireString("recordingIntent")),
      recordingStartedAtMs = root.optionalLong("recordingStartedAtMs"),
      openFault = root.optionalObject("openFault")?.let(::decodeFaultOccurrenceJson),
      lastBattery = root.optionalObject("lastBattery")?.let(::decodeLastBatteryJson),
      lastOdometer = root.optionalObject("lastOdometer")?.let(::decodeLastOdometerJson),
      watchClockMs = root.requireLong("watchClockMs"),
      finalBatchId = root.optionalString("finalBatchId"),
      clockOffsetMs = root.optionalLong("clockOffsetMs"),
    )
  }

  fun encodeTakeoverComplete(message: TakeoverComplete): ByteArray = JSONObject()
    .putVersion(message.schemaVersion, message.minReaderVersion)
    .put("requestId", message.requestId)
    .put("sessionId", message.sessionId)
    .put("boardId", message.boardId)
    .put("success", message.success)
    .apply { message.reason?.let { put("reason", it) } }
    .toUtf8Bytes()

  fun decodeTakeoverComplete(bytes: ByteArray): TakeoverComplete {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    return TakeoverComplete(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      requestId = root.requireString("requestId"),
      sessionId = root.requireString("sessionId"),
      boardId = root.requireString("boardId"),
      success = root.optionalBoolean("success") ?: true,
      reason = root.optionalString("reason"),
    )
  }

  fun encodeClockPing(ping: ClockPing): ByteArray = JSONObject()
    .putVersion(ping.schemaVersion, ping.minReaderVersion)
    .put("watchSentAtMs", ping.watchSentAtMs)
    .toUtf8Bytes()

  fun decodeClockPing(bytes: ByteArray): ClockPing {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    return ClockPing(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      watchSentAtMs = root.requireLong("watchSentAtMs"),
    )
  }

  fun encodeClockPong(pong: ClockPong): ByteArray = JSONObject()
    .putVersion(pong.schemaVersion, pong.minReaderVersion)
    .put("watchSentAtMs", pong.watchSentAtMs)
    .put("phoneAtMs", pong.phoneAtMs)
    .toUtf8Bytes()

  fun decodeClockPong(bytes: ByteArray): ClockPong {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    return ClockPong(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      watchSentAtMs = root.requireLong("watchSentAtMs"),
      phoneAtMs = root.requireLong("phoneAtMs"),
    )
  }
}
