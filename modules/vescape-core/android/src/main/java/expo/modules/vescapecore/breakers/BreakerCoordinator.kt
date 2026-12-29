package expo.modules.vescapecore.breakers

import android.content.Context
import androidx.annotation.AnyThread
import expo.modules.vescapecore.BuildConfig
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * @parity /modules/vescape-core/ios/breakers/BreakerCoordinator.swift `BreakersSnapshot`
 * @parity /modules/vescape-core/src/index.ts `BreakersSnapshot`
 */
data class BreakersSnapshot(
  val breakers: Set<String>,
  val remote: Set<String>,
  val overrides: Map<String, Boolean>,
) {
  fun toMap(): Map<String, Any> = mapOf(
    "breakers" to breakers.sorted(),
    "remote" to remote.sorted(),
    "overrides" to overrides,
  )
}

/**
 * @parity /modules/vescape-core/ios/breakers/BreakerCoordinator.swift `BreakerCoordinator`
 */
@AnyThread
class BreakerCoordinator internal constructor(
  private val installedVersion: String,
  stored: String?,
  private val store: (String) -> Unit,
  private val allowOverrides: Boolean,
) {
  private val lock = Any()
  private val storeLock = Any()
  private var remoteKeys: Set<String> = parseStoredKeys(stored, installedVersion)
  private val overrideMap = LinkedHashMap<String, Boolean>()
  private val listeners = LinkedHashMap<UUID, (BreakersSnapshot) -> Unit>()

  val current: BreakersSnapshot
    get() = synchronized(lock) { buildSnapshotLocked() }

  fun isEnabled(key: String): Boolean = synchronized(lock) {
    overrideMap[key] ?: remoteKeys.contains(key)
  }

  fun addChangeListener(listener: (BreakersSnapshot) -> Unit): () -> Unit {
    val token = UUID.randomUUID()
    synchronized(lock) { listeners[token] = listener }
    return { synchronized(lock) { listeners.remove(token) } }
  }

  fun onRemoteBreakers(keys: Set<String>?) {
    if (keys == null) return
    val normalized = keys.filterTo(LinkedHashSet()) { it.isNotEmpty() }
    val (encoded, next, targets) = synchronized(lock) {
      if (normalized == remoteKeys) return
      remoteKeys = normalized
      Triple(encodeStoredKeys(installedVersion, normalized), buildSnapshotLocked(), listeners.values.toList())
    }
    synchronized(storeLock) { store(encoded) }
    targets.forEach { it(next) }
  }

  fun setOverride(key: String, enabled: Boolean?) {
    if (!allowOverrides) return
    val trimmed = key.trim()
    if (trimmed.isEmpty()) return
    val (next, targets) = synchronized(lock) {
      val changed = if (enabled == null) {
        overrideMap.remove(trimmed) != null
      } else {
        overrideMap.put(trimmed, enabled) != enabled
      }
      if (!changed) return
      buildSnapshotLocked() to listeners.values.toList()
    }
    targets.forEach { it(next) }
  }

  private fun buildSnapshotLocked(): BreakersSnapshot {
    val effective = LinkedHashSet(remoteKeys)
    for ((key, value) in overrideMap) {
      if (value) effective.add(key) else effective.remove(key)
    }
    return BreakersSnapshot(
      breakers = effective.toSet(),
      remote = remoteKeys.toSet(),
      overrides = LinkedHashMap(overrideMap),
    )
  }

  companion object {
    private const val PREFERENCES = "vescape_breakers"
    private const val KEYS_KEY = "keys"

    @Volatile
    private var instance: BreakerCoordinator? = null

    @AnyThread
    fun get(context: Context): BreakerCoordinator =
      instance ?: synchronized(this) {
        instance ?: create(context.applicationContext).also { instance = it }
      }

    private fun create(app: Context): BreakerCoordinator {
      val preferences = app.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
      val appStatus = AppStatusCoordinator.get(app)
      val coordinator = BreakerCoordinator(
        installedVersion = appStatus.appVersion,
        stored = preferences.getString(KEYS_KEY, null),
        store = { preferences.edit().putString(KEYS_KEY, it).apply() },
        allowOverrides = BuildConfig.DEBUG,
      )
      appStatus.addChangeListener { coordinator.onRemoteBreakers(it?.breakers) }
      appStatus.current?.breakers?.let { coordinator.onRemoteBreakers(it) }
      return coordinator
    }

    internal fun parseStoredKeys(raw: String?, installedVersion: String): Set<String> {
      if (raw.isNullOrEmpty() || installedVersion.isEmpty()) return emptySet()
      val root = try {
        JSONObject(raw)
      } catch (_: Exception) {
        return emptySet()
      }
      if (root.optString("version") != installedVersion) return emptySet()
      val array = root.optJSONArray("keys") ?: return emptySet()
      val keys = LinkedHashSet<String>()
      for (i in 0 until array.length()) {
        val item = (array.opt(i) as? String)?.trim()
        if (!item.isNullOrEmpty()) keys.add(item)
      }
      return keys
    }

    internal fun encodeStoredKeys(installedVersion: String, keys: Set<String>): String =
      JSONObject()
        .put("version", installedVersion)
        .put("keys", JSONArray(keys.sorted()))
        .toString()
  }
}
