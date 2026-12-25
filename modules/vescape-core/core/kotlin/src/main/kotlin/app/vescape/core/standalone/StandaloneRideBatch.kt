package app.vescape.core.standalone

import app.vescape.core.faults.VescFaultCapture
import app.vescape.core.faults.VescFaultCaptureSample
import app.vescape.core.faults.VescFaultOccurrence
import app.vescape.core.recording.ChunkFormatException
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.warnings.BoardWarningSeverity
import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneRideBatch.swift `StandaloneMinuteChunk`
 */
data class StandaloneMinuteChunk(
  val minuteStartMs: Long,
  val codecVersion: Int,
  val payload: ByteArray,
) {
  override fun equals(other: Any?): Boolean {
    if (this === other) return true
    if (other !is StandaloneMinuteChunk) return false
    return minuteStartMs == other.minuteStartMs &&
      codecVersion == other.codecVersion &&
      payload.contentEquals(other.payload)
  }

  override fun hashCode(): Int {
    var result = minuteStartMs.hashCode()
    result = 31 * result + codecVersion
    result = 31 * result + payload.contentHashCode()
    return result
  }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneRideBatch.swift `StandaloneRideMarker`
 */
data class StandaloneRideMarker(
  val occurredAtMs: Long,
  val elapsedRealtimeMs: Long,
  val type: String,
  val message: String? = null,
  val gapMs: Long? = null,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneRideBatch.swift `StandaloneFaultCapture`
 */
data class StandaloneFaultCapture(
  val capture: VescFaultCapture,
  val samples: List<VescFaultCaptureSample>,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneRideBatch.swift `StandaloneBoardWarning`
 */
data class StandaloneBoardWarning(
  val kind: String,
  val severity: BoardWarningSeverity,
  val firstDetectedAtMs: Long,
  val lastDetectedAtMs: Long,
  val payloadJson: String,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneRideBatch.swift `StandaloneRideBatch`
 */
data class StandaloneRideBatch(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val batchId: String,
  val boardId: String,
  val controllerId: String? = null,
  val clockOffsetMs: Long = DEFAULT_CLOCK_OFFSET_MS,
  val telemetryChunks: List<StandaloneMinuteChunk> = emptyList(),
  val rideTrackChunks: List<StandaloneMinuteChunk> = emptyList(),
  val markers: List<StandaloneRideMarker> = emptyList(),
  val faultOccurrences: List<VescFaultOccurrence> = emptyList(),
  val faultCaptures: List<StandaloneFaultCapture> = emptyList(),
  val boardWarnings: List<StandaloneBoardWarning> = emptyList(),
  val lastBattery: StandaloneLastBattery? = null,
  val lastOdometer: StandaloneLastOdometer? = null,
) {
  fun normalizeClockOffset(): StandaloneRideBatch {
    val offset = clockOffsetMs
    if (offset == 0L) return this
    return copy(
      clockOffsetMs = 0L,
      telemetryChunks = shiftAndRegroupTelemetryChunks(telemetryChunks, offset),
      rideTrackChunks = shiftAndRegroupRideTrackChunks(rideTrackChunks, offset),
      markers = markers.map { it.copy(occurredAtMs = it.occurredAtMs + offset) },
      faultOccurrences = faultOccurrences.map {
        it.copy(
          occurredAtMs = it.occurredAtMs + offset,
          lastObservedAtMs = it.lastObservedAtMs + offset,
          clearedAtMs = it.clearedAtMs?.let { cleared -> cleared + offset },
        )
      },
      faultCaptures = faultCaptures.map { item ->
        item.copy(
          capture = item.capture.copy(
            startedAtMs = item.capture.startedAtMs + offset,
            openedAtMs = item.capture.openedAtMs + offset,
          ),
          samples = item.samples.map { sample ->
            sample.copy(capturedAtMs = sample.capturedAtMs + offset)
          },
        )
      },
      boardWarnings = boardWarnings.map {
        it.copy(
          firstDetectedAtMs = it.firstDetectedAtMs + offset,
          lastDetectedAtMs = it.lastDetectedAtMs + offset,
        )
      },
      lastBattery = lastBattery?.copy(at = lastBattery.at + offset),
      lastOdometer = lastOdometer?.copy(at = lastOdometer.at + offset),
    )
  }
}

private fun shiftAndRegroupTelemetryChunks(
  chunks: List<StandaloneMinuteChunk>,
  offsetMs: Long,
): List<StandaloneMinuteChunk> {
  if (chunks.isEmpty()) return emptyList()
  val grouped = LinkedHashMap<Long, MutableList<TelemetrySample>>()
  for (chunk in chunks) {
    if (chunk.codecVersion != TelemetryChunkCodec.VERSION) {
      throw StandaloneWireException("Unknown telemetry chunk codecVersion ${chunk.codecVersion}")
    }
    val decoded = try {
      TelemetryChunkCodec.decode(chunk.payload)
    } catch (error: ChunkFormatException) {
      throw StandaloneWireException("Invalid telemetry chunk payload", cause = error)
    }
    for (sample in decoded) {
      val shifted = sample.copy(capturedAtMs = sample.capturedAtMs + offsetMs)
      val minute = floorMinuteStartMs(shifted.capturedAtMs)
      grouped.getOrPut(minute) { mutableListOf() }.add(shifted)
    }
  }
  return grouped.entries
    .sortedBy { it.key }
    .map { (minute, samples) ->
      val sorted = samples.sortedBy { it.capturedAtMs }
      StandaloneMinuteChunk(
        minuteStartMs = minute,
        codecVersion = TelemetryChunkCodec.VERSION,
        payload = TelemetryChunkCodec.encode(sorted),
      )
    }
}

private fun shiftAndRegroupRideTrackChunks(
  chunks: List<StandaloneMinuteChunk>,
  offsetMs: Long,
): List<StandaloneMinuteChunk> {
  if (chunks.isEmpty()) return emptyList()
  val grouped = LinkedHashMap<Long, MutableList<RideTrackFix>>()
  for (chunk in chunks) {
    if (chunk.codecVersion != RideTrackChunkCodec.VERSION) {
      throw StandaloneWireException("Unknown ride track chunk codecVersion ${chunk.codecVersion}")
    }
    val decoded = try {
      RideTrackChunkCodec.decode(chunk.payload)
    } catch (error: ChunkFormatException) {
      throw StandaloneWireException("Invalid ride track chunk payload", cause = error)
    }
    for (fix in decoded) {
      val shifted = fix.copy(fixAtMs = fix.fixAtMs + offsetMs)
      val minute = floorMinuteStartMs(shifted.fixAtMs)
      grouped.getOrPut(minute) { mutableListOf() }.add(shifted)
    }
  }
  return grouped.entries
    .sortedBy { it.key }
    .map { (minute, fixes) ->
      val sorted = fixes.sortedBy { it.fixAtMs }
      StandaloneMinuteChunk(
        minuteStartMs = minute,
        codecVersion = RideTrackChunkCodec.VERSION,
        payload = RideTrackChunkCodec.encode(sorted),
      )
    }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneRideBatch.swift `StandaloneRideBatchCodec`
 */
object StandaloneRideBatchCodec {
  fun encode(batch: StandaloneRideBatch): ByteArray {
    val root = JSONObject().putVersion(batch.schemaVersion, batch.minReaderVersion)
    root.put("batchId", batch.batchId)
    root.put("boardId", batch.boardId)
    batch.controllerId?.let { root.put("controllerId", it) }
    root.put("clockOffsetMs", batch.clockOffsetMs)
    if (batch.telemetryChunks.isNotEmpty()) {
      root.put("telemetryChunks", JSONArray().apply { batch.telemetryChunks.forEach { put(encodeChunk(it)) } })
    }
    if (batch.rideTrackChunks.isNotEmpty()) {
      root.put("rideTrackChunks", JSONArray().apply { batch.rideTrackChunks.forEach { put(encodeChunk(it)) } })
    }
    if (batch.markers.isNotEmpty()) {
      root.put("markers", JSONArray().apply { batch.markers.forEach { put(encodeMarker(it)) } })
    }
    if (batch.faultOccurrences.isNotEmpty()) {
      root.put("faultOccurrences", JSONArray().apply { batch.faultOccurrences.forEach { put(encodeFaultOccurrenceJson(it)) } })
    }
    if (batch.faultCaptures.isNotEmpty()) {
      root.put("faultCaptures", JSONArray().apply { batch.faultCaptures.forEach { put(encodeFaultCapture(it)) } })
    }
    if (batch.boardWarnings.isNotEmpty()) {
      root.put("boardWarnings", JSONArray().apply { batch.boardWarnings.forEach { put(encodeBoardWarning(it)) } })
    }
    batch.lastBattery?.let { root.put("lastBattery", encodeLastBatteryJson(it)) }
    batch.lastOdometer?.let { root.put("lastOdometer", encodeLastOdometerJson(it)) }
    return root.toUtf8Bytes()
  }

  fun decode(bytes: ByteArray): StandaloneRideBatch {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    return StandaloneRideBatch(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      batchId = root.requireString("batchId"),
      boardId = root.requireString("boardId"),
      controllerId = root.optionalString("controllerId"),
      clockOffsetMs = root.optionalLong("clockOffsetMs") ?: DEFAULT_CLOCK_OFFSET_MS,
      telemetryChunks = decodeArray(root.optionalArray("telemetryChunks"), ::decodeChunk),
      rideTrackChunks = decodeArray(root.optionalArray("rideTrackChunks"), ::decodeChunk),
      markers = decodeArray(root.optionalArray("markers"), ::decodeMarker),
      faultOccurrences = decodeArray(root.optionalArray("faultOccurrences"), ::decodeFaultOccurrenceJson),
      faultCaptures = decodeArray(root.optionalArray("faultCaptures"), ::decodeFaultCapture),
      boardWarnings = decodeArray(root.optionalArray("boardWarnings"), ::decodeBoardWarning),
      lastBattery = root.optionalObject("lastBattery")?.let(::decodeLastBatteryJson),
      lastOdometer = root.optionalObject("lastOdometer")?.let(::decodeLastOdometerJson),
    )
  }

  private fun <T> decodeArray(array: JSONArray?, decodeItem: (JSONObject) -> T): List<T> {
    if (array == null || array.length() == 0) return emptyList()
    val items = ArrayList<T>(array.length())
    for (i in 0 until array.length()) {
      val obj = array.optJSONObject(i) ?: throw StandaloneWireException("Expected object at index $i")
      items.add(decodeItem(obj))
    }
    return items
  }

  private fun encodeChunk(chunk: StandaloneMinuteChunk): JSONObject = JSONObject().apply {
    put("minuteStartMs", chunk.minuteStartMs)
    put("codecVersion", chunk.codecVersion)
    put("payloadBase64", Base64.getEncoder().encodeToString(chunk.payload))
  }

  private fun decodeChunk(obj: JSONObject): StandaloneMinuteChunk {
    val encoded = obj.requireString("payloadBase64")
    val payload = try {
      Base64.getDecoder().decode(encoded)
    } catch (error: IllegalArgumentException) {
      throw StandaloneWireException("Invalid base64 chunk payload", cause = error)
    }
    return StandaloneMinuteChunk(
      minuteStartMs = obj.requireLong("minuteStartMs"),
      codecVersion = obj.requireInt("codecVersion"),
      payload = payload,
    )
  }

  private fun encodeMarker(marker: StandaloneRideMarker): JSONObject = JSONObject().apply {
    put("occurredAtMs", marker.occurredAtMs)
    put("elapsedRealtimeMs", marker.elapsedRealtimeMs)
    put("type", marker.type)
    marker.message?.let { put("message", it) }
    marker.gapMs?.let { put("gapMs", it) }
  }

  private fun decodeMarker(obj: JSONObject): StandaloneRideMarker = StandaloneRideMarker(
    occurredAtMs = obj.requireLong("occurredAtMs"),
    elapsedRealtimeMs = obj.requireLong("elapsedRealtimeMs"),
    type = obj.requireString("type"),
    message = obj.optionalString("message"),
    gapMs = obj.optionalLong("gapMs"),
  )

  private fun encodeFaultCapture(item: StandaloneFaultCapture): JSONObject = JSONObject().apply {
    put("occurrenceId", item.capture.occurrenceId)
    put("boardId", item.capture.boardId)
    put("startedAtMs", item.capture.startedAtMs)
    put("openedAtMs", item.capture.openedAtMs)
    put("sampleCount", item.capture.sampleCount)
    put("samples", JSONArray().apply { item.samples.forEach { put(encodeFaultCaptureSample(it)) } })
  }

  private fun decodeFaultCapture(obj: JSONObject): StandaloneFaultCapture {
    val samples = decodeArray(obj.optionalArray("samples"), ::decodeFaultCaptureSample)
    val capture = VescFaultCapture(
      occurrenceId = obj.requireString("occurrenceId"),
      boardId = obj.requireString("boardId"),
      startedAtMs = obj.requireLong("startedAtMs"),
      openedAtMs = obj.requireLong("openedAtMs"),
      sampleCount = obj.optionalInt("sampleCount") ?: samples.size,
    )
    return StandaloneFaultCapture(capture = capture, samples = samples)
  }

  private fun encodeFaultCaptureSample(sample: VescFaultCaptureSample): JSONObject = JSONObject().apply {
    put("capturedAtMs", sample.capturedAtMs)
    sample.speed?.let { putFiniteDouble("speed", it) }
    sample.dutyCycle?.let { putFiniteDouble("dutyCycle", it) }
    sample.erpm?.let { putFiniteDouble("erpm", it) }
    sample.batteryVoltage?.let { putFiniteDouble("batteryVoltage", it) }
    sample.batteryCurrent?.let { putFiniteDouble("batteryCurrent", it) }
    sample.motorCurrent?.let { putFiniteDouble("motorCurrent", it) }
    sample.tempMosfet?.let { putFiniteDouble("tempMosfet", it) }
    sample.tempMotor?.let { putFiniteDouble("tempMotor", it) }
    sample.pitch?.let { putFiniteDouble("pitch", it) }
    sample.roll?.let { putFiniteDouble("roll", it) }
    sample.balancePitch?.let { putFiniteDouble("balancePitch", it) }
    sample.adc1?.let { putFiniteDouble("adc1", it) }
    sample.adc2?.let { putFiniteDouble("adc2", it) }
    sample.state?.let { put("state", it) }
  }

  private fun decodeFaultCaptureSample(obj: JSONObject): VescFaultCaptureSample = VescFaultCaptureSample(
    capturedAtMs = obj.requireLong("capturedAtMs"),
    speed = obj.optionalDouble("speed"),
    dutyCycle = obj.optionalDouble("dutyCycle"),
    erpm = obj.optionalDouble("erpm"),
    batteryVoltage = obj.optionalDouble("batteryVoltage"),
    batteryCurrent = obj.optionalDouble("batteryCurrent"),
    motorCurrent = obj.optionalDouble("motorCurrent"),
    tempMosfet = obj.optionalDouble("tempMosfet"),
    tempMotor = obj.optionalDouble("tempMotor"),
    pitch = obj.optionalDouble("pitch"),
    roll = obj.optionalDouble("roll"),
    balancePitch = obj.optionalDouble("balancePitch"),
    adc1 = obj.optionalDouble("adc1"),
    adc2 = obj.optionalDouble("adc2"),
    state = obj.optionalInt("state"),
  )

  private fun encodeBoardWarning(warning: StandaloneBoardWarning): JSONObject = JSONObject().apply {
    put("kind", warning.kind)
    put("severity", warning.severity.wire)
    put("firstDetectedAtMs", warning.firstDetectedAtMs)
    put("lastDetectedAtMs", warning.lastDetectedAtMs)
    put("payloadJson", warning.payloadJson)
  }

  private fun decodeBoardWarning(obj: JSONObject): StandaloneBoardWarning {
    val rawSeverity = obj.requireString("severity")
    val severity = try {
      BoardWarningSeverity.fromWire(rawSeverity)
    } catch (error: IllegalArgumentException) {
      throw StandaloneWireException("Invalid BoardWarningSeverity: $rawSeverity", cause = error)
    }
    return StandaloneBoardWarning(
      kind = obj.requireString("kind"),
      severity = severity,
      firstDetectedAtMs = obj.requireLong("firstDetectedAtMs"),
      lastDetectedAtMs = obj.requireLong("lastDetectedAtMs"),
      payloadJson = obj.requireString("payloadJson"),
    )
  }
}
