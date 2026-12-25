package expo.modules.vescapecore.sync

import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `SyncPullKind`
 */
internal enum class SyncPullKind { TEXT, LONG, DOUBLE, BOOL, BASE64, BOARD_KEY }

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `SyncPullColumn`
 */
internal class SyncPullColumn(
  val wire: String,
  val kind: SyncPullKind,
  val nullable: Boolean,
  val column: String,
  val pulled: Boolean,
  val update: String?,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `SyncPullWrite`
 */
internal enum class SyncPullWrite { UPSERT, IGNORE, DEDUPE }

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `SyncPullTableSpec`
 */
internal class SyncPullTableSpec(
  val table: SyncTable,
  val write: SyncPullWrite,
  val keys: List<String>,
  val columns: List<SyncPullColumn>,
) {
  val sqlTable: String get() = table.cursorName
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `SyncPullDelete`
 */
internal data class SyncPullDelete(
  val target: String,
  val boardId: String?,
  val entityId: String?,
  val scope: String?,
  val startMs: Long?,
  val endMs: Long?,
  val deletedAt: Long,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `SyncPullPage`
 */
internal class SyncPullPage(
  val tier: SyncTier,
  val nextSeq: Long,
  val hasMore: Boolean,
  val rows: Map<SyncTable, List<List<Any?>>>,
  val deletes: List<SyncPullDelete>,
  val chunkBase: Boolean,
) {
  companion object {
    fun parse(body: String): SyncPullPage? = try {
      decode(JSONObject(body))
    } catch (_: Exception) {
      null
    }

    private fun decode(root: JSONObject): SyncPullPage? {
      val tier = SyncTier.byWire[root.opt("tier") as? String ?: return null] ?: return null
      val nextSeq = long(root.opt("nextSeq")) ?: return null
      if (nextSeq < 0L) return null
      val hasMore = root.opt("hasMore") as? Boolean ?: return null
      val rowsObj = root.optJSONObject("rows") ?: return null
      val rows = LinkedHashMap<SyncTable, List<List<Any?>>>()
      var deletes = emptyList<SyncPullDelete>()
      for (key in rowsObj.keys()) {
        val table = SyncTable.byWire[key] ?: continue
        val items = rowsObj.optJSONArray(key) ?: return null
        if (table == SyncTable.DELETE_ACTIONS) {
          deletes = objects(items)
            ?.filterNot { action -> (action.opt("target") as? String)?.let { it !in SYNC_ACTION_TARGETS } ?: false }
            ?.map { decodeDelete(tier, it) ?: return null } ?: return null
          continue
        }
        if (table.tier != tier) return null
        val spec = SYNC_PULL_SPECS_BY_TABLE[table] ?: continue
        rows[table] = objects(items)?.map { decodeRow(spec, it) ?: return null } ?: return null
      }
      return SyncPullPage(tier, nextSeq, hasMore, rows, deletes, chunkBase = root.opt("chunkBase") == true)
    }

    private fun objects(items: JSONArray): List<JSONObject>? =
      (0 until items.length()).map { items.opt(it) as? JSONObject ?: return null }

    private fun decodeRow(spec: SyncPullTableSpec, obj: JSONObject): List<Any?>? =
      spec.columns.map { column ->
        val raw = obj.opt(column.wire)
        if (raw == null || raw == JSONObject.NULL) {
          if (!column.nullable) return null
          null
        } else {
          value(column.kind, raw) ?: return null
        }
      }

    private fun value(kind: SyncPullKind, raw: Any): Any? = when (kind) {
      SyncPullKind.TEXT, SyncPullKind.BOARD_KEY -> raw as? String
      SyncPullKind.LONG -> long(raw)
      SyncPullKind.DOUBLE -> (raw as? Number)?.toDouble()?.takeIf { it.isFinite() }
      SyncPullKind.BOOL -> (raw as? Boolean)?.let { if (it) 1L else 0L }
      SyncPullKind.BASE64 -> (raw as? String)?.let { Base64.getDecoder().decode(it) }
    }

    private fun long(raw: Any?): Long? {
      if (raw !is Number) return null
      val value = raw.toLong()
      if (raw.toDouble() != value.toDouble() || value !in -MAX_SYNC_WIRE_MS..MAX_SYNC_WIRE_MS) return null
      return value
    }

    private fun text(obj: JSONObject, field: String): String? =
      (obj.opt(field) as? String)?.takeIf { it.isNotEmpty() && it.length <= MAX_SYNC_KEY_LENGTH }

    private fun decodeDelete(tier: SyncTier, obj: JSONObject): SyncPullDelete? {
      val target = obj.opt("target") as? String ?: return null
      if (syncActionTier(target) != tier) return null
      val deletedAt = long(obj.opt("deletedAt"))?.takeIf { it >= 0L } ?: return null
      fun entity(boardField: String?, entityField: String?): SyncPullDelete? = SyncPullDelete(
        target = target,
        boardId = boardField?.let { text(obj, it) ?: return null },
        entityId = entityField?.let { text(obj, it) ?: return null },
        scope = null,
        startMs = null,
        endMs = null,
        deletedAt = deletedAt,
      )
      return when (target) {
        "appSetting" -> entity(null, "key")
        "board" -> entity("id", null)
        "boardSetting" -> entity("boardId", "key")
        "boardWarning" -> entity("boardId", "kind")
        "alert" -> entity("boardId", "id")
        "tuneProfile", "place", "favorite" -> entity(null, "id")
        "accessory" -> entity(null, "accessoryId")
        "accessoryGroundClearance" -> entity("accessoryId", "capabilityId")
        "telemetryRange" -> {
          val scope = obj.opt("scope") as? String ?: return null
          val boardId = when (scope) {
            "board" -> text(obj, "boardId") ?: return null
            "unowned", "all" -> null
            else -> return null
          }
          val startMs = long(obj.opt("startMs"))?.takeIf { it >= 0L } ?: return null
          val endMs = long(obj.opt("endMs"))?.takeIf { it >= startMs } ?: return null
          SyncPullDelete(target, boardId, null, scope, startMs, endMs, deletedAt)
        }
        else -> null
      }
    }
  }
}

private fun snakeCase(wire: String): String =
  wire.fold(StringBuilder()) { out, ch -> if (ch.isUpperCase()) out.append('_').append(ch.lowercaseChar()) else out.append(ch) }
    .toString()

private fun col(
  wire: String,
  kind: SyncPullKind,
  nullable: Boolean = false,
  column: String = snakeCase(wire),
  pulled: Boolean = true,
  update: String? = null,
) = SyncPullColumn(wire, kind, nullable, column, pulled, update)

private val T = SyncPullKind.TEXT
private val L = SyncPullKind.LONG
private val D = SyncPullKind.DOUBLE
private val B = SyncPullKind.BOOL

/** @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `minuteChunkSpec` */
private fun minuteChunkSpec(table: SyncTable) = SyncPullTableSpec(
  table, SyncPullWrite.UPSERT, listOf("board_key", "minute_start_ms"),
  listOf(
    col("boardId", SyncPullKind.BOARD_KEY, column = "board_key"), col("minuteStartMs", L), col("codecVersion", L),
    col("sampleCount", L), col("firstAtMs", L), col("lastAtMs", L), col("payload", SyncPullKind.BASE64),
    col("updatedAt", L),
  ),
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `SYNC_PULL_SPECS`
 */
internal val SYNC_PULL_SPECS: List<SyncPullTableSpec> = listOf(
  SyncPullTableSpec(
    SyncTable.BOARDS, SyncPullWrite.UPSERT, listOf("id"),
    listOf(
      col("id", T), col("name", T), col("bleId", T, nullable = true, pulled = false),
      col("createdAt", L), col("updatedAt", L),
      col(
        "deletedAt", L, nullable = true,
        update = "CASE WHEN boards.updated_at = 0 THEN excluded.deleted_at ELSE COALESCE(excluded.deleted_at, boards.deleted_at) END",
      ),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.APP_SETTINGS, SyncPullWrite.UPSERT, listOf("key"),
    listOf(col("key", T), col("valueJson", T), col("updatedAt", L)),
  ),
  SyncPullTableSpec(
    SyncTable.BOARD_SETTINGS, SyncPullWrite.UPSERT, listOf("board_id", "key"),
    listOf(col("boardId", T), col("key", T), col("valueJson", T), col("updatedAt", L)),
  ),
  SyncPullTableSpec(
    SyncTable.BOARD_WARNINGS, SyncPullWrite.UPSERT, listOf("board_id", "kind"),
    listOf(
      col("boardId", T), col("kind", T), col("severity", T), col("firstDetectedAt", L),
      col("lastDetectedAt", L), col("payloadJson", T), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.ALERTS, SyncPullWrite.UPSERT, listOf("board_id", "id"),
    listOf(
      col("boardId", T), col("id", T), col("controlId", T), col("threshold", D),
      col("thresholdMax", D, nullable = true), col("thresholdKind", T), col("configFieldId", T, nullable = true),
      col("thresholdOffset", D, nullable = true), col("thresholdMaxOffset", D, nullable = true), col("enabled", B),
      col("spec", T), col("repeatEverySeconds", L, nullable = true), col("createdAt", L), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.TUNE_PROFILES, SyncPullWrite.UPSERT, listOf("id"),
    listOf(
      col("id", T), col("boardId", T), col("refloatBaseVersion", T), col("name", T), col("icon", T),
      col("color", T), col("fieldsJson", T), col("createdAt", L), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.BOARD_CONFIG_SCHEMAS, SyncPullWrite.IGNORE, listOf("schema_hash"),
    listOf(col("schemaHash", T), col("rawXml", T), col("createdAt", L)),
  ),
  SyncPullTableSpec(
    SyncTable.BOARD_CONFIG_REVISIONS, SyncPullWrite.IGNORE, listOf("uuid"),
    listOf(
      col("id", T, column = "uuid"), col("boardId", T), col("refloatVersion", T), col("schemaHash", T),
      col("packageSignature", L), col("rawConfig", SyncPullKind.BASE64), col("source", T), col("changesJson", T),
      col("tuneProfileId", T, nullable = true), col("createdAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.ACCESSORIES, SyncPullWrite.UPSERT, listOf("accessory_id"),
    listOf(
      col("accessoryId", T), col("name", T), col("firmwareVersion", T), col("protocolVersion", L, nullable = true),
      col("deviceId", T, nullable = true, pulled = false), col("capabilitiesJson", T), col("enrolledAt", L),
      col("lastConnectedAt", L, nullable = true), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.ACCESSORY_BRAKE_LIGHT, SyncPullWrite.UPSERT, listOf("accessory_id", "capability_id"),
    listOf(col("accessoryId", T), col("capabilityId", T), col("sensitivity", L), col("parked", T), col("updatedAt", L)),
  ),
  SyncPullTableSpec(
    SyncTable.ACCESSORY_CAPABILITY_SETTINGS, SyncPullWrite.UPSERT, listOf("accessory_id", "capability_id"),
    listOf(
      col("accessoryId", T), col("capabilityId", T), col("enabled", B),
      col("samplingRateHz", D, nullable = true), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.ACCESSORY_GROUND_CLEARANCE, SyncPullWrite.UPSERT, listOf("accessory_id", "capability_id"),
    listOf(
      col("accessoryId", T), col("capabilityId", T), col("nearCm", D), col("farCm", D),
      col("direction", T), col("strengthPercent", L), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.PLACES, SyncPullWrite.UPSERT, listOf("id"),
    listOf(
      col("id", T), col("preset", T), col("name", T), col("icon", T),
      col("centerLatitudeE7", L), col("centerLongitudeE7", L),
      col("privacyZoneEnabled", B), col("privacyRadiusMeters", L),
      col("createdAt", L), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.FAVORITES, SyncPullWrite.UPSERT, listOf("id"),
    listOf(
      col("id", T), col("boardId", T, nullable = true), col("name", T, nullable = true), col("startMs", L),
      col("endMs", L), col("createdAt", L), col("updatedAt", L), col("sampleCount", L), col("gpsPointCount", L),
      col("distanceCm", L, nullable = true), col("movingDurationMs", L), col("avgSpeedCentiKmh", L),
      col("maxSpeedCentiKmh", L), col("batteryUsedWhMilli", L),
    ),
  ),
  minuteChunkSpec(SyncTable.TELEMETRY_CHUNKS),
  minuteChunkSpec(SyncTable.RIDE_TRACK_CHUNKS),
  SyncPullTableSpec(
    SyncTable.RIDE_TRACK_POINTS, SyncPullWrite.DEDUPE, listOf("board_key", "fix_at_ms"),
    listOf(
      col("boardId", SyncPullKind.BOARD_KEY, column = "board_key"), col("fixAtMs", L), col("latitudeE7", L),
      col("longitudeE7", L), col("accuracyCm", L, nullable = true), col("gpsSpeedCentiMps", L, nullable = true),
      col("bearingCentiDeg", L, nullable = true), col("altitudeCm", L, nullable = true),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.TELEMETRY_MINUTE_BUCKETS, SyncPullWrite.UPSERT, listOf("bucket_start_ms", "board_id"),
    listOf(
      col("boardId", T), col("bucketStartMs", L), col("updatedAt", L), col("sampleCount", L),
      col("firstSampleAtMs", L), col("lastSampleAtMs", L), col("sumAbsSpeedCentiKmh", L),
      col("movingSpeedSampleCount", L, nullable = true), col("sumMovingAbsSpeedCentiKmh", L, nullable = true),
      col("maxAbsSpeedCentiKmh", L), col("minBatteryVoltageMv", L, nullable = true), col("maxMotorCurrentAbsMa", L),
      col("maxBatteryCurrentAbsMa", L), col("batteryUsedWhMilli", L), col("batteryRegenWhMilli", L),
      col("maxDutyAbsPermille", L), col("firstOdometerCm", L, nullable = true), col("lastOdometerCm", L, nullable = true),
      col("gpsPointCount", L), col("preciseGpsPointCount", L), col("gpsDistanceCm", L),
      col("maxGpsSpeedCentiMps", L, nullable = true), col("maxTempMosfetDeciC", L, nullable = true),
      col("maxTempMotorDeciC", L, nullable = true), col("firstLatitudeE7", L, nullable = true),
      col("firstLongitudeE7", L, nullable = true), col("firstMovingAtMs", L, nullable = true),
      col("lastMovingAtMs", L, nullable = true), col("routePreview", T, nullable = true),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.TELEMETRY_MARKERS, SyncPullWrite.DEDUPE, listOf("occurred_at_ms", "type", "board_id", "message", "gap_ms"),
    listOf(
      col("occurredAtMs", L), col("elapsedRealtimeMs", L), col("type", T), col("boardId", T, nullable = true),
      col("message", T, nullable = true), col("gapMs", L, nullable = true),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.VESC_FAULT_OCCURRENCES, SyncPullWrite.UPSERT, listOf("id"),
    listOf(
      col("id", T), col("boardId", T), col("code", L), col("occurredAtMs", L, column = "occurred_at"),
      col(
        "lastObservedAtMs", L, column = "last_observed_at",
        update = "MAX(vesc_fault_occurrences.last_observed_at, excluded.last_observed_at)",
      ),
      col(
        "clearedAtMs", L, nullable = true, column = "cleared_at",
        update = "COALESCE(MIN(vesc_fault_occurrences.cleared_at, excluded.cleared_at), " +
          "vesc_fault_occurrences.cleared_at, excluded.cleared_at)",
      ),
      col("dismissed", B), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.VESC_FAULT_CAPTURES, SyncPullWrite.UPSERT, listOf("occurrence_id"),
    listOf(
      col("occurrenceId", T), col("boardId", T), col("startedAtMs", L, column = "started_at"),
      col("openedAtMs", L, column = "opened_at"), col("sampleCount", L), col("updatedAt", L),
    ),
  ),
  SyncPullTableSpec(
    SyncTable.VESC_FAULT_CAPTURE_SAMPLES, SyncPullWrite.DEDUPE, listOf("occurrence_id", "captured_at"),
    listOf(
      col("occurrenceId", T), col("capturedAtMs", L, column = "captured_at"), col("speed", D, nullable = true),
      col("dutyCycle", D, nullable = true), col("erpm", D, nullable = true), col("batteryVoltage", D, nullable = true),
      col("batteryCurrent", D, nullable = true), col("motorCurrent", D, nullable = true),
      col("tempMosfet", D, nullable = true), col("tempMotor", D, nullable = true), col("pitch", D, nullable = true),
      col("roll", D, nullable = true), col("balancePitch", D, nullable = true), col("adc1", D, nullable = true),
      col("adc2", D, nullable = true), col("state", L, nullable = true),
    ),
  ),
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `SYNC_PULL_SPECS_BY_TABLE`
 */
internal val SYNC_PULL_SPECS_BY_TABLE: Map<SyncTable, SyncPullTableSpec> = SYNC_PULL_SPECS.associateBy { it.table }

/**
 * @parity /modules/vescape-core/ios/sync/SyncPullPage.swift `syncPullReadable`
 */
internal fun syncPullReadable(tier: SyncTier): List<String> =
  SYNC_PULL_SPECS.map { it.table }.filter { it.tier == tier }.map { it.wire } +
    SYNC_ACTION_TARGETS.filter { syncActionTier(it) == tier }.map { "delete:$it" }
