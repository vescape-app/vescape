package expo.modules.vescapecore.telemetry

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import expo.modules.vescapecore.database.AlertRuleEntity
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.BoardSettingEntity
import expo.modules.vescapecore.database.VescapeDao

internal fun decodeSettingJson(json: String): Any? = jsonValue(JSONObject("{\"v\":$json}").get("v"))

internal fun jsonValue(value: Any?): Any? = when (value) {
  JSONObject.NULL -> null
  is JSONObject -> value.keys().asSequence().associateWith { key -> jsonValue(value.get(key)) }
  is JSONArray -> List(value.length()) { index -> jsonValue(value.get(index)) }
  else -> value
}

/** @parity /modules/vescape-core/ios/telemetry/BoardSettingsPersistence.swift `saveNewerLastBattery` */
internal suspend fun VescapeDao.saveNewerLastBatteryImpl(
  boardId: String, percent: Double, voltage: Double?, atMs: Long, nowMs: Long,
): Boolean = saveNewer(boardId, "lastBattery", JSONObject().put("percent", percent).put("voltage", voltage ?: JSONObject.NULL), atMs, nowMs)

/** @parity /modules/vescape-core/ios/telemetry/BoardSettingsPersistence.swift `saveNewerLastOdometer` */
internal suspend fun VescapeDao.saveNewerLastOdometerImpl(boardId: String, meters: Double, atMs: Long, nowMs: Long): Boolean =
  saveNewer(boardId, "lastOdometer", JSONObject().put("meters", meters), atMs, nowMs)

/** @parity /modules/vescape-core/ios/telemetry/BoardSettingsPersistence.swift `saveNewer` */
private suspend fun VescapeDao.saveNewer(boardId: String, key: String, value: JSONObject, atMs: Long, nowMs: Long): Boolean {
  val clampedAtMs = minOf(atMs, nowMs)
  val storedAtMs = getBoardSetting(boardId, key)?.let { observedAtMs(it.valueJson) }
  if (storedAtMs != null && storedAtMs in clampedAtMs..nowMs) return false
  upsertBoardSetting(BoardSettingEntity(boardId, key, value.put("at", clampedAtMs).toString(), clampedAtMs))
  return true
}

private fun observedAtMs(valueJson: String): Long? = try {
  (JSONObject(valueJson).opt("at") as? Number)?.toLong()
} catch (_: JSONException) {
  null
}

internal class BoardSettingsPersistence(private val dao: VescapeDao) {
  suspend fun getBoards(): List<BoardEntity> = dao.getBoards()
  suspend fun getBoard(id: String): BoardEntity? = dao.getBoard(id)
  suspend fun getBoardSettings(boardId: String): List<BoardSettingEntity> = dao.getBoardSettings(boardId)
  suspend fun getBoardSettings(boardIds: List<String>): List<BoardSettingEntity> =
    if (boardIds.isEmpty()) emptyList() else dao.getBoardSettings(boardIds)

  suspend fun upsertBoard(
    board: BoardEntity,
    settings: List<BoardSettingEntity>,
    deletedKeys: List<String>,
    alerts: List<AlertRuleEntity> = emptyList(),
  ) = dao.upsertBoardWithSettings(board, settings, deletedKeys, alerts)

  suspend fun deleteBoard(id: String, deletedAt: Long) = dao.deleteBoardWithSettings(id, deletedAt)
  suspend fun getSettings(): List<AppSettingEntity> = dao.getAllAppSettings()
  suspend fun getSettings(defaults: Map<String, Any?>): Map<String, Any?> {
    val merged = defaults.toMutableMap()
    getSettings().forEach { row -> merged[row.key] = decodeSettingJson(row.valueJson) }
    return merged
  }
  suspend fun upsertSetting(setting: AppSettingEntity) = dao.upsertAppSetting(setting)
  suspend fun deleteSetting(key: String) = dao.deleteAppSetting(key)
}
