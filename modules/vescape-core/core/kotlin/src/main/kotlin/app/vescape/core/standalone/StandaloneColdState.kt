package app.vescape.core.standalone

import app.vescape.core.alerts.AlertRule
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.LinkIdentity
import org.json.JSONArray
import org.json.JSONObject

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneUnits`
 */
data class StandaloneUnits(
  val distance: String = "km",
  val temperature: String = "celsius",
  val timeFormat: String = "24h",
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneSettings`
 */
data class StandaloneSettings(
  val units: StandaloneUnits = StandaloneUnits(),
  val pollRateHz: Int = 20,
  val autoRecording: Boolean = true,
  val socEstimateWindowSeconds: Int = 20,
  val movingSpeedThresholdKmh: Double = 3.0,
  val vescFaultCollectionEnabled: Boolean = true,
  val boardWarningsEnabled: Boolean = true,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneBatteryConfig`
 */
sealed interface StandaloneBatteryConfig {
  fun toEstimatorMap(): Map<String, Any?>

  data class Preset(
    val cellPresetId: String,
    val seriesCount: Int,
    val parallelCount: Int,
  ) : StandaloneBatteryConfig {
    override fun toEstimatorMap(): Map<String, Any?> = mapOf(
      "mode" to "preset",
      "cellPresetId" to cellPresetId,
      "seriesCount" to seriesCount,
      "parallelCount" to parallelCount,
    )
  }

  data class Manual(
    val minVoltage: Double,
    val maxVoltage: Double,
  ) : StandaloneBatteryConfig {
    override fun toEstimatorMap(): Map<String, Any?> = mapOf(
      "mode" to "manual",
      "minVoltage" to minVoltage,
      "maxVoltage" to maxVoltage,
    )
  }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneLastBattery`
 */
data class StandaloneLastBattery(
  val percent: Double,
  val voltage: Double? = null,
  val at: Long,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneLastOdometer`
 */
data class StandaloneLastOdometer(
  val meters: Double,
  val at: Long,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneAlertRule`
 */
data class StandaloneAlertRule(
  val id: String,
  val controlId: String,
  val threshold: Double,
  val thresholdMax: Double? = null,
  val spec: String,
  val repeatEverySeconds: Long? = null,
) {
  fun toAlertRule(boardId: String): AlertRule = AlertRule(
    boardId = boardId,
    id = id,
    controlId = controlId,
    threshold = threshold,
    thresholdMax = thresholdMax,
    thresholdKind = "fixed",
    enabled = true,
    spec = spec,
    createdAt = 0L,
    repeatEverySeconds = repeatEverySeconds,
  )

  companion object {
    fun fromFixed(rule: AlertRule): StandaloneAlertRule = StandaloneAlertRule(
      id = rule.id,
      controlId = rule.controlId,
      threshold = rule.threshold,
      thresholdMax = rule.thresholdMax,
      spec = rule.spec,
      repeatEverySeconds = rule.repeatEverySeconds,
    )
  }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneBoard`
 */
data class StandaloneBoard(
  val id: String,
  val name: String,
  val bleId: String? = null,
  val transport: BoardTransport,
  val linkIdentity: LinkIdentity,
  val batteryConfig: StandaloneBatteryConfig? = null,
  val lastBattery: StandaloneLastBattery? = null,
  val alertRules: List<StandaloneAlertRule> = emptyList(),
) {
  val controllerId: String?
    get() = linkIdentity.controllerId
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneColdState`
 */
data class StandaloneColdState(
  val schemaVersion: Int = STANDALONE_SCHEMA_VERSION,
  val minReaderVersion: Int = STANDALONE_READER_VERSION,
  val revision: Long,
  val generatedAtMs: Long,
  val selectedBoardId: String?,
  val settings: StandaloneSettings,
  val boards: List<StandaloneBoard>,
)

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneColdStateEncodeResult`
 */
data class StandaloneColdStateEncodeResult(
  val bytes: ByteArray,
  val state: StandaloneColdState,
  val droppedBoardIds: List<String>,
  val exceedsCap: Boolean,
) {
  override fun equals(other: Any?): Boolean {
    if (this === other) return true
    if (other !is StandaloneColdStateEncodeResult) return false
    return bytes.contentEquals(other.bytes) &&
      state == other.state &&
      droppedBoardIds == other.droppedBoardIds &&
      exceedsCap == other.exceedsCap
  }

  override fun hashCode(): Int {
    var result = bytes.contentHashCode()
    result = 31 * result + state.hashCode()
    result = 31 * result + droppedBoardIds.hashCode()
    result = 31 * result + exceedsCap.hashCode()
    return result
  }
}

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneColdState.swift `StandaloneColdStateCodec`
 */
object StandaloneColdStateCodec {
  fun encode(state: StandaloneColdState): ByteArray {
    val root = JSONObject().putVersion(state.schemaVersion, state.minReaderVersion)
    root.put("revision", state.revision)
    root.put("generatedAtMs", state.generatedAtMs)
    state.selectedBoardId?.let { root.put("selectedBoardId", it) }
    root.put("settings", encodeSettings(state.settings))
    val boardsArray = JSONArray()
    for (board in state.boards) {
      boardsArray.put(encodeBoard(board))
    }
    root.put("boards", boardsArray)
    return root.toUtf8Bytes()
  }

  fun encodeFittingCap(
    state: StandaloneColdState,
    maxBytes: Int = STANDALONE_COLD_STATE_SOFT_CAP_BYTES,
  ): StandaloneColdStateEncodeResult {
    var current = state
    var encoded = encode(current)
    if (encoded.size <= maxBytes) {
      return StandaloneColdStateEncodeResult(encoded, current, emptyList(), false)
    }
    val dropped = mutableListOf<String>()
    val remaining = current.boards.toMutableList()
    while (encoded.size > maxBytes) {
      val dropIndex = remaining.indexOfLast { it.id != current.selectedBoardId }
      if (dropIndex < 0) break
      dropped.add(remaining.removeAt(dropIndex).id)
      current = current.copy(boards = remaining.toList())
      encoded = encode(current)
    }
    return StandaloneColdStateEncodeResult(
      bytes = encoded,
      state = current,
      droppedBoardIds = dropped,
      exceedsCap = encoded.size > maxBytes,
    )
  }

  fun decode(bytes: ByteArray): StandaloneColdState {
    val root = parseRootJson(bytes)
    val (schemaVersion, minReaderVersion) = root.requireSupportedVersion()
    val revision = root.requireLong("revision")
    val generatedAtMs = root.requireLong("generatedAtMs")
    val selectedBoardId = root.optionalString("selectedBoardId")
    val settings = decodeSettings(root.requireObject("settings"))
    val boardsArray = root.optionalArray("boards") ?: JSONArray()
    val boards = ArrayList<StandaloneBoard>(boardsArray.length())
    for (i in 0 until boardsArray.length()) {
      val obj = boardsArray.optJSONObject(i)
        ?: throw StandaloneWireException("Expected board object at index $i")
      boards.add(decodeBoard(obj))
    }
    return StandaloneColdState(
      schemaVersion = schemaVersion,
      minReaderVersion = minReaderVersion,
      revision = revision,
      generatedAtMs = generatedAtMs,
      selectedBoardId = selectedBoardId,
      settings = settings,
      boards = boards,
    )
  }

  private fun encodeSettings(settings: StandaloneSettings): JSONObject = JSONObject().apply {
    put(
      "units",
      JSONObject().apply {
        put("distance", settings.units.distance)
        put("temperature", settings.units.temperature)
        put("timeFormat", settings.units.timeFormat)
      },
    )
    put("pollRateHz", settings.pollRateHz)
    put("autoRecording", settings.autoRecording)
    put("socEstimateWindowSeconds", settings.socEstimateWindowSeconds)
    putFiniteDouble("movingSpeedThresholdKmh", settings.movingSpeedThresholdKmh)
    put("vescFaultCollectionEnabled", settings.vescFaultCollectionEnabled)
    put("boardWarningsEnabled", settings.boardWarningsEnabled)
  }

  private fun decodeSettings(obj: JSONObject): StandaloneSettings {
    val unitsObj = obj.requireObject("units")
    val units = StandaloneUnits(
      distance = unitsObj.optionalString("distance") ?: "km",
      temperature = unitsObj.optionalString("temperature") ?: "celsius",
      timeFormat = unitsObj.optionalString("timeFormat") ?: "24h",
    )
    return StandaloneSettings(
      units = units,
      pollRateHz = obj.requireInt("pollRateHz"),
      autoRecording = obj.requireBoolean("autoRecording"),
      socEstimateWindowSeconds = obj.requireInt("socEstimateWindowSeconds"),
      movingSpeedThresholdKmh = obj.requireDouble("movingSpeedThresholdKmh"),
      vescFaultCollectionEnabled = obj.requireBoolean("vescFaultCollectionEnabled"),
      boardWarningsEnabled = obj.requireBoolean("boardWarningsEnabled"),
    )
  }

  private fun encodeBoard(board: StandaloneBoard): JSONObject = JSONObject().apply {
    put("id", board.id)
    put("name", board.name)
    board.bleId?.let { put("bleId", it) }
    put("transport", requireNotNull(BoardTransport.encode(board.transport)))
    put("linkIdentity", encodeLinkIdentity(board.linkIdentity))
    board.batteryConfig?.let { put("batteryConfig", encodeBatteryConfig(it)) }
    board.lastBattery?.let { put("lastBattery", encodeLastBatteryJson(it)) }
    val rules = JSONArray()
    for (rule in board.alertRules) {
      rules.put(encodeAlertRule(rule))
    }
    put("alertRules", rules)
  }

  private fun decodeBoard(obj: JSONObject): StandaloneBoard {
    val id = obj.requireString("id")
    val name = obj.requireString("name")
    val bleId = obj.optionalString("bleId")
    val rawTransport = obj.requireString("transport")
    val transport = BoardTransport.decode(rawTransport)
      ?: throw StandaloneWireException("Invalid transport: $rawTransport")
    val linkIdentity = decodeLinkIdentity(obj.requireObject("linkIdentity"))
    val batteryConfig = obj.optionalObject("batteryConfig")?.let(::decodeBatteryConfig)
    val lastBattery = obj.optionalObject("lastBattery")?.let(::decodeLastBatteryJson)
    val rulesArray = obj.optionalArray("alertRules") ?: JSONArray()
    val rules = ArrayList<StandaloneAlertRule>(rulesArray.length())
    for (i in 0 until rulesArray.length()) {
      val ruleObj = rulesArray.optJSONObject(i)
        ?: throw StandaloneWireException("Expected alertRule object at index $i")
      rules.add(decodeAlertRule(ruleObj))
    }
    return StandaloneBoard(
      id = id,
      name = name,
      bleId = bleId,
      transport = transport,
      linkIdentity = linkIdentity,
      batteryConfig = batteryConfig,
      lastBattery = lastBattery,
      alertRules = rules,
    )
  }

  private fun encodeLinkIdentity(identity: LinkIdentity): JSONObject = JSONObject().apply {
    identity.linkVersion?.let { put("linkVersion", it) }
    identity.hasBms?.let { put("hasBms", it) }
    identity.firmware?.let { put("firmware", it) }
    identity.refloatVersion?.let { put("refloatVersion", it) }
    identity.refloatBaseVersion?.let { put("refloatBaseVersion", it) }
    identity.controllerId?.let { put("controllerId", it) }
  }

  private fun decodeLinkIdentity(obj: JSONObject): LinkIdentity = LinkIdentity(
    linkVersion = obj.optionalInt("linkVersion"),
    hasBms = obj.optionalBoolean("hasBms"),
    firmware = obj.optionalString("firmware"),
    refloatVersion = obj.optionalString("refloatVersion"),
    refloatBaseVersion = obj.optionalString("refloatBaseVersion"),
    controllerId = obj.optionalString("controllerId"),
  )

  private fun encodeBatteryConfig(config: StandaloneBatteryConfig): JSONObject = JSONObject().apply {
    when (config) {
      is StandaloneBatteryConfig.Preset -> {
        put("mode", "preset")
        put("cellPresetId", config.cellPresetId)
        put("seriesCount", config.seriesCount)
        put("parallelCount", config.parallelCount)
      }
      is StandaloneBatteryConfig.Manual -> {
        put("mode", "manual")
        putFiniteDouble("minVoltage", config.minVoltage)
        putFiniteDouble("maxVoltage", config.maxVoltage)
      }
    }
  }

  private fun decodeBatteryConfig(obj: JSONObject): StandaloneBatteryConfig = when (val mode = obj.requireString("mode")) {
    "preset" -> {
      val cellPresetId = obj.requireString("cellPresetId")
      val seriesCount = obj.requireInt("seriesCount")
      val parallelCount = obj.requireInt("parallelCount")
      if (cellPresetId.isBlank() || seriesCount < 1 || parallelCount < 1) {
        throw StandaloneWireException("Invalid preset batteryConfig")
      }
      StandaloneBatteryConfig.Preset(cellPresetId, seriesCount, parallelCount)
    }
    "manual" -> {
      val minVoltage = obj.requireDouble("minVoltage")
      val maxVoltage = obj.requireDouble("maxVoltage")
      if (maxVoltage <= minVoltage) {
        throw StandaloneWireException("Invalid manual batteryConfig")
      }
      StandaloneBatteryConfig.Manual(minVoltage, maxVoltage)
    }
    else -> throw StandaloneWireException("Unknown batteryConfig mode: $mode")
  }

  private fun encodeAlertRule(rule: StandaloneAlertRule): JSONObject = JSONObject().apply {
    put("id", rule.id)
    put("controlId", rule.controlId)
    putFiniteDouble("threshold", rule.threshold)
    rule.thresholdMax?.let { putFiniteDouble("thresholdMax", it) }
    put("spec", rule.spec)
    rule.repeatEverySeconds?.let { put("repeatEverySeconds", it) }
  }

  private fun decodeAlertRule(obj: JSONObject): StandaloneAlertRule = StandaloneAlertRule(
    id = obj.requireString("id"),
    controlId = obj.requireString("controlId"),
    threshold = obj.requireDouble("threshold"),
    thresholdMax = obj.optionalDouble("thresholdMax"),
    spec = obj.requireString("spec"),
    repeatEverySeconds = obj.optionalLong("repeatEverySeconds"),
  )
}

internal fun encodeLastBatteryJson(battery: StandaloneLastBattery): JSONObject = JSONObject().apply {
  putFiniteDouble("percent", battery.percent)
  battery.voltage?.let { putFiniteDouble("voltage", it) }
  put("at", battery.at)
}

internal fun decodeLastBatteryJson(obj: JSONObject): StandaloneLastBattery = StandaloneLastBattery(
  percent = obj.requireDouble("percent"),
  voltage = obj.optionalDouble("voltage"),
  at = obj.requireLong("at"),
)

internal fun encodeLastOdometerJson(odometer: StandaloneLastOdometer): JSONObject = JSONObject().apply {
  putFiniteDouble("meters", odometer.meters)
  put("at", odometer.at)
}

internal fun decodeLastOdometerJson(obj: JSONObject): StandaloneLastOdometer = StandaloneLastOdometer(
  meters = obj.requireDouble("meters"),
  at = obj.requireLong("at"),
)
