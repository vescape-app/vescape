package expo.modules.vescapecore.service

import android.content.Context
import android.provider.Settings
import android.util.Log
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.WatchHold
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

private const val PREFS = "vescape_watch_holds"
private const val KEY_HOLDS = "holds"

/** @parity /modules/vescape-core/ios/connection/WatchHoldStore.swift */
internal class WatchHoldStore(private val context: Context) {
    private val prefs get() = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    private val bootCount = Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1)

    fun write(holds: List<WatchHold>) {
        if (holds.isEmpty()) return prefs.edit().remove(KEY_HOLDS).apply()
        if (bootCount < 0) return
        val entries = JSONArray()
        for (hold in holds) {
            entries.put(
                JSONObject()
                    .put("source", hold.sourceId)
                    .put("receivedAtMs", hold.receivedAtMs)
                    .put("status", String(StandaloneMessageCodec.encodeWatchSessionStatus(hold.status))),
            )
        }
        prefs.edit().putString(KEY_HOLDS, JSONObject().put("boot", bootCount).put("holds", entries).toString()).apply()
    }

    fun read(): List<WatchHold> {
        val stored = prefs.getString(KEY_HOLDS, null) ?: return emptyList()
        return try {
            val root = JSONObject(stored)
            if (bootCount < 0 || root.getInt("boot") != bootCount) return emptyList()
            val entries = root.getJSONArray("holds")
            List(entries.length(), entries::getJSONObject).map { entry ->
                WatchHold(
                    sourceId = entry.getString("source"),
                    status = StandaloneMessageCodec.decodeWatchSessionStatus(entry.getString("status").toByteArray()),
                    receivedAtMs = entry.getLong("receivedAtMs"),
                )
            }
        } catch (error: JSONException) {
            unreadable(error)
        } catch (error: StandaloneWireException) {
            unreadable(error)
        }
    }

    private fun unreadable(error: Exception): List<WatchHold> {
        Log.w(VESC_SESSION_TAG, "Stored watch hold is unreadable: ${error.message}")
        return emptyList()
    }
}
