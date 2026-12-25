package expo.modules.vescapecore.watch

import android.content.Context
import android.util.Log
import app.vescape.core.alerts.AlertRule
import app.vescape.core.alerts.resolveFixedAlertRules
import app.vescape.core.alerts.withLegalModeOverlay
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.standalone.STANDALONE_COLD_STATE_SOFT_CAP_BYTES
import app.vescape.core.standalone.StandaloneAlertRule
import app.vescape.core.standalone.StandaloneBatteryConfig
import app.vescape.core.standalone.StandaloneBoard
import app.vescape.core.standalone.StandaloneColdState
import app.vescape.core.standalone.StandaloneColdStateCodec
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneSettings
import app.vescape.core.standalone.StandaloneUnits
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.location.LegalPolicyCatalog
import expo.modules.vescapecore.location.LegalPolicySpeeds
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import expo.modules.vescapecore.telemetry.AppDataRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.atomic.AtomicBoolean

/**
 * @parity /modules/vescape-core/ios/watch/WatchStandaloneColdState.swift `standaloneColdStateSettingKeys`
 */
internal val STANDALONE_COLD_STATE_SETTING_KEYS = setOf(
  "selectedBoardId",
  "distanceUnit",
  "temperatureUnit",
  "timeFormat",
  "telemetryPollRateHz",
  "autoRecording",
  "socEstimateWindowSeconds",
  "movingSpeedThresholdKmh",
  "vescFaultCollectionEnabled",
  "boardWarningsEnabled",
  "legalPolicy",
)

private data class StandaloneColdStateContent(
  val selectedBoardId: String?,
  val settings: StandaloneSettings,
  val boards: List<StandaloneBoard>,
)

/**
 * @parity /modules/vescape-core/ios/watch/WatchStandaloneColdState.swift `buildStandaloneColdState`
 * @platform-diff Android populates `bleId` from the saved Board Link so Wear OS can reconnect directly;
 * iOS omits `bleId` because CoreBluetooth peripheral UUIDs are per-device (ADR 0066).
 */
internal suspend fun buildStandaloneColdState(
  settings: AppSettings,
  boards: List<Map<String, Any?>>,
  legalSpeeds: (String) -> LegalPolicySpeeds?,
  enabledAlertRules: suspend (String) -> List<AlertRule>,
  refloatConfigValues: suspend (String) -> Map<String, Any>,
  motorConfigValues: suspend (String) -> Map<String, Any>,
  revision: Long,
  generatedAtMs: Long,
  onConfigReadError: (String, Throwable) -> Unit = RecordingStorageFailure::reportRead,
): StandaloneColdState {
  val standaloneSettings = StandaloneSettings(
    units = StandaloneUnits(
      distance = if (settings.distanceUnit == "mi") "mi" else "km",
      temperature = if (settings.temperatureUnit == "fahrenheit") "fahrenheit" else "celsius",
      timeFormat = if (settings.timeFormat == "12h") "12h" else "24h",
    ),
    pollRateHz = settings.telemetryPollRateHz,
    autoRecording = settings.autoRecording,
    socEstimateWindowSeconds = settings.socEstimateWindowSeconds,
    movingSpeedThresholdKmh = settings.movingSpeedThresholdKmh,
    vescFaultCollectionEnabled = settings.vescFaultCollectionEnabled,
    boardWarningsEnabled = settings.boardWarningsEnabled,
  )
  val policySpeeds = settings.legalPolicy?.get("jurisdictionCode")?.let(legalSpeeds)
  val activeLinked = boards.filter { board ->
    if (board["deletedAt"] != null) return@filter false
    val id = (board["id"] as? String)?.takeIf { it.isNotBlank() } ?: return@filter false
    val link = board["link"] as? Map<*, *> ?: return@filter false
    val bleId = (link["bleId"] as? String)?.takeIf { it.isNotBlank() } ?: return@filter false
    val transport = BoardTransport.fromBridge(link["transport"]) ?: return@filter false
    id.isNotEmpty() && bleId.isNotEmpty() && transport != null
  }
  val ordered = activeLinked.sortedBy { if (it["id"] == settings.selectedBoardId) 0 else 1 }
  val standaloneBoards = ordered.mapNotNull { board ->
    val boardId = (board["id"] as? String)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
    val link = board["link"] as? Map<*, *> ?: return@mapNotNull null
    val bleId = (link["bleId"] as? String)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
    val transport = BoardTransport.fromBridge(link["transport"]) ?: return@mapNotNull null
    val name = (board["name"] as? String)?.takeIf { it.isNotBlank() } ?: "Board"
    val linkIdentity = LinkIdentity(
      linkVersion = (link["linkVersion"] as? Number)?.toInt(),
      hasBms = link["hasBms"] as? Boolean,
      firmware = link["vescFirmwareVersion"] as? String,
      refloatVersion = link["refloatVersion"] as? String,
      refloatBaseVersion = link["refloatBaseVersion"] as? String,
      controllerId = link["controllerId"] as? String,
    )
    val legalModeEnabled = ((board["legalMode"] as? Map<*, *>)?.get("enabled") as? Boolean) == true
    val withLegal = withLegalModeOverlay(
      rules = enabledAlertRules(boardId),
      boardId = boardId,
      enabled = legalModeEnabled,
      warningSpeedKmh = policySpeeds?.warningSpeedKmh,
      limitSpeedKmh = policySpeeds?.limitSpeedKmh,
    )
    val refloatValues = try {
      refloatConfigValues(boardId)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      onConfigReadError("standalone_cold_state_refloat_config_read", error)
      emptyMap()
    }
    val motorValues = try {
      motorConfigValues(boardId)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      onConfigReadError("standalone_cold_state_motor_config_read", error)
      emptyMap()
    }
    val fixedRules = resolveFixedAlertRules(
      rules = withLegal,
      refloatConfigValues = refloatValues,
      motorConfigValues = motorValues,
    ).map(StandaloneAlertRule::fromFixed)

    StandaloneBoard(
      id = boardId,
      name = name,
      bleId = bleId,
      transport = transport,
      linkIdentity = linkIdentity,
      batteryConfig = toStandaloneBatteryConfig(board["batteryConfig"]),
      lastBattery = toStandaloneLastBattery(board["lastBattery"]),
      alertRules = fixedRules,
    )
  }
  val selectedBoardId = settings.selectedBoardId?.takeIf { selected ->
    standaloneBoards.any { it.id == selected }
  }
  return StandaloneColdState(
    revision = revision,
    generatedAtMs = generatedAtMs,
    selectedBoardId = selectedBoardId,
    settings = standaloneSettings,
    boards = standaloneBoards,
  )
}

private fun toStandaloneBatteryConfig(raw: Any?): StandaloneBatteryConfig? {
  val map = raw as? Map<*, *> ?: return null
  return when (map["mode"] as? String) {
    "preset" -> {
      val cellPresetId = (map["cellPresetId"] as? String)?.takeIf { it.isNotBlank() } ?: return null
      val seriesCount = (map["seriesCount"] as? Number)?.toInt()?.takeIf { it >= 1 } ?: return null
      val parallelCount = (map["parallelCount"] as? Number)?.toInt()?.takeIf { it >= 1 } ?: return null
      StandaloneBatteryConfig.Preset(cellPresetId, seriesCount, parallelCount)
    }
    "manual" -> {
      val minVoltage = (map["minVoltage"] as? Number)?.toDouble()?.takeIf { it.isFinite() } ?: return null
      val maxVoltage = (map["maxVoltage"] as? Number)?.toDouble()?.takeIf { it.isFinite() } ?: return null
      if (maxVoltage <= minVoltage) return null
      StandaloneBatteryConfig.Manual(minVoltage, maxVoltage)
    }
    else -> null
  }
}

private fun toStandaloneLastBattery(raw: Any?): StandaloneLastBattery? {
  val map = raw as? Map<*, *> ?: return null
  val percent = (map["percent"] as? Number)?.toDouble()?.takeIf { it.isFinite() } ?: return null
  val at = (map["at"] as? Number)?.toLong() ?: return null
  val voltage = (map["voltage"] as? Number)?.toDouble()?.takeIf { it.isFinite() }
  return StandaloneLastBattery(percent = percent, voltage = voltage, at = at)
}

/**
 * @parity /modules/vescape-core/ios/watch/WatchStandaloneColdState.swift `WatchStandaloneColdStatePusher`
 */
internal class WatchStandaloneConfigPusher(
  private val load: suspend (revision: Long, generatedAtMs: Long) -> StandaloneColdState?,
  private val write: (ByteArray) -> Unit,
  private val scope: CoroutineScope,
  private val record: (String, Map<String, Any?>) -> Unit,
  private val nowMs: () -> Long = System::currentTimeMillis,
  private val maxBytes: Int = STANDALONE_COLD_STATE_SOFT_CAP_BYTES,
) {
  private val writes = Mutex()
  private val pending = AtomicBoolean(false)
  private var lastPushedContent: StandaloneColdStateContent? = null
  private var lastRevision: Long = 0L

  fun push() {
    pending.set(true)
    scope.launch {
      writes.withLock {
        while (pending.getAndSet(false)) {
          runOnce()
        }
      }
    }
  }

  private suspend fun runOnce() {
    val now = nowMs()
    val nextRevision = maxOf(lastRevision + 1L, now)
    val state = try {
      load(nextRevision, now)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      RecordingStorageFailure.reportRead("standalone_cold_state_read", error)
      return
    } ?: return

    val content = StandaloneColdStateContent(state.selectedBoardId, state.settings, state.boards)
    if (content == lastPushedContent) return

    val encoded = StandaloneColdStateCodec.encodeFittingCap(state, maxBytes = maxBytes)
    if (encoded.droppedBoardIds.isNotEmpty() || encoded.exceedsCap) {
      record(
        "standalone_cold_state_cap",
        mapOf(
          "bytes" to encoded.bytes.size,
          "maxBytes" to maxBytes,
          "droppedBoardIds" to encoded.droppedBoardIds.joinToString(","),
          "exceedsCap" to encoded.exceedsCap,
        ),
      )
    }
    try {
      write(encoded.bytes)
      lastPushedContent = content
      lastRevision = nextRevision
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      record("standalone_cold_state_push_failed", mapOf("error" to error.message))
    }
  }

  companion object {
    @Volatile private var instance: WatchStandaloneConfigPusher? = null

    fun push(context: Context) {
      get(context).push()
    }

    fun get(context: Context, scope: CoroutineScope = BoardSessionHost.appDataScope): WatchStandaloneConfigPusher =
      instance ?: synchronized(this) {
        val appContext = context.applicationContext
        val catalog = LegalPolicyCatalog(appContext)
        instance ?: WatchStandaloneConfigPusher(
          load = load@{ revision, generatedAtMs ->
            if (!WearableApi.available(appContext)) return@load null
            val repo = AppDataRepository.get(appContext)
            buildStandaloneColdState(
              settings = repo.getTypedSettings(),
              boards = repo.getBoards(),
              legalSpeeds = catalog::speeds,
              enabledAlertRules = repo::getEnabledAlertRules,
              refloatConfigValues = { boardId -> repo.getLatestBoardConfigValues(boardId)?.values.orEmpty() },
              motorConfigValues = { boardId -> repo.getLatestMotorConfigValues(boardId)?.values.orEmpty() },
              revision = revision,
              generatedAtMs = generatedAtMs,
            )
          },
          write = write@{ payload ->
            if (!WearableApi.available(appContext)) return@write
            val request = PutDataMapRequest.create(StandaloneWirePaths.CONFIG_PATH).apply {
              dataMap.putByteArray(StandaloneWirePaths.CONFIG_DATA_KEY, payload)
            }.asPutDataRequest().setUrgent()
            Tasks.await(Wearable.getDataClient(appContext).putDataItem(request))
          },
          scope = scope,
          record = { name, properties ->
            Log.w(VESC_SESSION_TAG, "$name: $properties")
            DiagnosticReporter.get(appContext).capture(name, properties + ("operation" to "watch"))
          },
        ).also { instance = it }
      }
  }
}
