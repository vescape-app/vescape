package expo.modules.vescapecore.externalbattery

import app.vescape.core.battery.ExternalBattery
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.VescapeDao
import expo.modules.vescapecore.telemetry.decodeSettingJson
import org.json.JSONObject

/** @parity /modules/vescape-core/ios/externalbattery/ExternalBatteryStore.swift `externalBatteryKeyPrefix` */
internal const val EXTERNAL_BATTERY_KEY_PREFIX = "externalBattery."

/** @parity /modules/vescape-core/ios/externalbattery/ExternalBatteryStore.swift `externalBatteryDeviceKeyPrefix` */
internal const val EXTERNAL_BATTERY_DEVICE_KEY_PREFIX = "externalBatteryDevice."

/** @parity /modules/vescape-core/ios/externalbattery/ExternalBatteryStore.swift */
internal class ExternalBatteryStore(private val dao: VescapeDao) {
  suspend fun batteries(): List<ExternalBattery> {
    val values = dao.getAllAppSettings().associate { it.key to it.valueJson }
    return values.mapNotNull { (key, valueJson) ->
      if (!key.startsWith(EXTERNAL_BATTERY_KEY_PREFIX)) return@mapNotNull null
      val id = key.removePrefix(EXTERNAL_BATTERY_KEY_PREFIX)
      decode(id, valueJson, values[EXTERNAL_BATTERY_DEVICE_KEY_PREFIX + id])
    }.sortedWith(compareBy({ it.name.lowercase() }, { it.id }))
  }

  suspend fun save(battery: ExternalBattery, updatedAtMs: Long) {
    val value = JSONObject().put("name", battery.name).put("type", battery.typeId)
    battery.boardId?.let { value.put("boardId", it) }
    dao.upsertAppSetting(AppSettingEntity(EXTERNAL_BATTERY_KEY_PREFIX + battery.id, value.toString(), updatedAtMs))
  }

  suspend fun linkDevice(batteryId: String, deviceId: String, updatedAtMs: Long) {
    dao.upsertAppSetting(
      AppSettingEntity(EXTERNAL_BATTERY_DEVICE_KEY_PREFIX + batteryId, JSONObject.quote(deviceId), updatedAtMs),
    )
  }

  suspend fun delete(batteryId: String) {
    val keys = listOf(EXTERNAL_BATTERY_KEY_PREFIX + batteryId, EXTERNAL_BATTERY_DEVICE_KEY_PREFIX + batteryId)
    dao.replaceAppSettings(keys.map { null }, keys)
  }

  private fun decode(id: String, valueJson: String, deviceJson: String?): ExternalBattery? {
    val value = decodeOrNull(valueJson) as? Map<*, *> ?: return null
    return ExternalBattery(
      id = id,
      name = value["name"] as? String ?: return null,
      typeId = value["type"] as? String ?: return null,
      boardId = value["boardId"] as? String,
      deviceId = deviceJson?.let(::decodeOrNull) as? String,
    )
  }

  private fun decodeOrNull(json: String): Any? = try {
    decodeSettingJson(json)
  } catch (_: org.json.JSONException) {
    null
  }
}
