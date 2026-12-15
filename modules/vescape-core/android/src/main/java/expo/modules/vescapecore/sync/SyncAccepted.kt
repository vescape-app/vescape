package expo.modules.vescapecore.sync

import org.json.JSONObject

/**
 * @parity /modules/vescape-core/ios/sync/SyncAccepted.swift `SyncAccepted`
 */
internal object SyncAccepted {
  fun parse(body: String): Map<SyncTable, Int>? {
    val root = try { JSONObject(body) } catch (_: Exception) { return null }
    val acceptedObj = root.optJSONObject("accepted") ?: return null
    val result = LinkedHashMap<SyncTable, Int>()
    val keys = acceptedObj.keys()
    while (keys.hasNext()) {
      val key = keys.next()
      val table = SyncTable.byWire[key] ?: return null
      val raw = acceptedObj.opt(key)
      val count = when (raw) {
        is Int -> raw
        is Long -> if (raw in 0..Int.MAX_VALUE) raw.toInt() else return null
        else -> return null
      }
      if (count < 0) return null
      result[table] = count
    }
    return result
  }

  fun matches(sent: Map<SyncTable, Int>, accepted: Map<SyncTable, Int>): Boolean {
    for ((table, expected) in sent) {
      if ((accepted[table] ?: -1) != expected) return false
    }
    for ((table, actual) in accepted) {
      if (table !in sent && actual != 0) return false
    }
    return true
  }
}
