package expo.modules.vescapecore.sync

import org.json.JSONObject

/** @parity /modules/vescape-core/ios/sync/SyncAccepted.swift `SyncPushReply` */
internal data class SyncPushReply(
  val accepted: Map<SyncTable, Int>,
  val chunkConflicts: Set<SyncChunkKey>,
  val chunkBase: Boolean,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncAccepted.swift `SyncAccepted`
 */
internal object SyncAccepted {
  fun parse(body: String): SyncPushReply? {
    val root = try { JSONObject(body) } catch (_: Exception) { return null }
    val acceptedObj = root.optJSONObject("accepted") ?: return null
    val result = LinkedHashMap<SyncTable, Int>()
    val keys = acceptedObj.keys()
    while (keys.hasNext()) {
      val key = keys.next()
      val table = SyncTable.byWire[key] ?: continue
      val raw = acceptedObj.opt(key)
      val count = when (raw) {
        is Int -> raw
        is Long -> if (raw in 0..Int.MAX_VALUE) raw.toInt() else return null
        else -> return null
      }
      if (count < 0) return null
      result[table] = count
    }
    val conflicts = chunkConflicts(root) ?: return null
    return SyncPushReply(result, conflicts, chunkBase = root.opt("chunkBase") == true)
  }

  private fun chunkConflicts(root: JSONObject): Set<SyncChunkKey>? {
    if (!root.has("chunkConflicts")) return emptySet()
    val byTable = root.optJSONObject("chunkConflicts") ?: return null
    val conflicts = LinkedHashSet<SyncChunkKey>()
    for (table in listOf(SyncTable.TELEMETRY_CHUNKS, SyncTable.RIDE_TRACK_CHUNKS)) {
      if (!byTable.has(table.wire)) continue
      val items = byTable.optJSONArray(table.wire) ?: return null
      for (index in 0 until items.length()) {
        val item = items.opt(index) as? JSONObject ?: return null
        val boardId = item.opt("boardId") as? String ?: return null
        val minuteStartMs = when (val raw = item.opt("minuteStartMs")) {
          is Int -> raw.toLong()
          is Long -> raw
          else -> return null
        }
        conflicts += SyncChunkKey(table, boardId, minuteStartMs)
      }
    }
    return conflicts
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
