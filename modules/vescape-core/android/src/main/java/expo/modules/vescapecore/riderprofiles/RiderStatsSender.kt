package expo.modules.vescapecore.riderprofiles

import android.content.Context
import expo.modules.vescapecore.api.ApiResult
import expo.modules.vescapecore.api.AuthMode
import expo.modules.vescapecore.api.HttpMethod
import expo.modules.vescapecore.api.VescapeApi
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.auth.DeviceCredentialStore
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import expo.modules.vescapecore.telemetry.ProfileStatsMonth
import expo.modules.vescapecore.telemetry.ProfileStatsRepository
import expo.modules.vescapecore.telemetry.RideSummariesWindow
import java.time.YearMonth
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONObject

private typealias RideMonths = suspend (ProfileStatsRepository) -> List<ProfileStatsMonth>

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift
 */
class RiderStatsSender private constructor(private val context: Context) {
  private val exceptionHandler = CoroutineExceptionHandler { _, error ->
    UnexpectedNativeError.report("rider_stats_send", "monthly_stats", error)
  }
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO + exceptionHandler)
  private val sends = Mutex()
  private val store = DeviceCredentialStore(context)
  private val preferences = context.getSharedPreferences("vescape_rider_stats", Context.MODE_PRIVATE)
  private val policy = RiderStatsUploadPolicy(
    isBackfilled = { preferences.getBoolean("backfilled:$it", false) },
    markBackfilled = { preferences.edit().putBoolean("backfilled:$it", true).apply() },
    lastForeground = { preferences.getLong("foreground:$it", 0) },
    markForeground = { account, now -> preferences.edit().putLong("foreground:$account", now).apply() },
    lastFailure = { preferences.getLong("failure:$it", 0) },
    markFailure = { account, now -> preferences.edit().putLong("failure:$account", now).apply() },
    readPending = { account -> preferences.getStringSet("pending:$account", null).orEmpty().map(YearMonth::parse).toSet() },
    writePending = { pending ->
      preferences.edit().apply {
        for ((account, months) in pending) putStringSet("pending:$account", months.map(YearMonth::toString).toSet())
      }.apply()
    },
  )
  private var listenerRegistered = false

  fun foreground() = trigger(foreground = true)

  fun recordingEnded(boardId: String, sinceMs: Long) {
    val throughMs = System.currentTimeMillis()
    recordAndSend { it.getRecordingMonths(boardId, sinceMs, throughMs) }
  }

  /** @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift `rangeRebuilt` */
  internal fun rangeRebuilt(windows: List<RideSummariesWindow>) {
    if (windows.isNotEmpty()) recordAndSend { it.getRebuiltMonths(windows) }
  }

  private fun recordAndSend(readMonths: RideMonths) {
    scope.launch {
      policy.record(readMonths(ProfileStatsRepository.get(context)).map { YearMonth.of(it.year, it.month) }.toSet())
      trigger(foreground = false)
    }
  }

  private fun ensureInitialized(): Boolean {
    if (listenerRegistered) return true
    val initialAccount = try {
      store.read()?.accountId
    } catch (error: Exception) {
      UnexpectedNativeError.report("rider_stats_credential_read", "monthly_stats", error)
      return false
    }
    policy.setInitialAccount(initialAccount)
    listenerRegistered = true
    DeviceCredentialStore.addChangeListener {
      scope.launch {
        val next = store.readOrNull("rider_stats_credential_read", "monthly_stats")?.accountId
        if (policy.accountChanged(next)) trigger(foreground = false)
      }
    }
    return true
  }

  private fun trigger(foreground: Boolean) {
    scope.launch {
      sends.withLock {
        try {
          if (!ensureInitialized()) return@withLock
          send(foreground)
        }
        catch (error: CancellationException) { throw error }
        catch (error: Exception) {
          UnexpectedNativeError.report("rider_stats_send", "monthly_stats", error)
        }
      }
    }
  }

  private suspend fun send(foreground: Boolean) {
    val credential = store.read() ?: return
    val origin = AppStatusCoordinator.serverBaseUrl(context)
    val account = "${credential.serverUrl.trimEnd('/')}/${credential.accountId}"
    val claimed = policy.claim(account)
    if (credential.serverUrl.trimEnd('/') != origin || AppStatusCoordinator.get(context).onlineBlocked) return
    val backfill = policy.needsBackfill(account)
    val nowMs = System.currentTimeMillis()
    val pending = policy.pendingDue(account, claimed, nowMs)
    val scheduled = policy.begin(account, foreground, nowMs)
    if (!scheduled && pending.isEmpty()) return
    val repository = ProfileStatsRepository.get(context)
    val available = if (backfill) {
      @Suppress("UNCHECKED_CAST")
      val months = repository.getProfileStatsSnapshot(emptyMap())["months"] as List<Map<String, Number>>
      months.map { YearMonth.of(it.getValue("year").toInt(), it.getValue("month").toInt()) }.toSet()
    } else emptySet()
    val months = policy.months(YearMonth.now(), foreground && scheduled, pending, if (backfill) available else null)
    val api = VescapeApi(
      baseUrl = origin,
      appVersion = AppStatusCoordinator.get(context).appVersion,
      credentialProvider = { store.read()?.takeIf { it.accountId == credential.accountId && it.token == credential.token } },
      onUnauthorized = {
        if (store.read()?.token == credential.token) store.reject()
        AppStatusCoordinator.get(context).refresh()
      },
    )
    var complete = true
    for (month in months.sortedDescending()) {
      if (store.read()?.token != credential.token || AppStatusCoordinator.get(context).onlineBlocked) return
      val snapshot = repository.getProfileStatsSnapshot(mapOf("year" to month.year, "month" to month.monthValue))
      @Suppress("UNCHECKED_CAST")
      val stats = snapshot["monthly"] as Map<String, Any?>
      val payload = normalizedRiderStats(stats)
      val key = "payload:$account/$month"
      val encoded = payload.toString()
      if (preferences.getString(key, null) == encoded) {
        policy.sent(account, month)
        continue
      }
      val result = api.request(HttpMethod.PUT, "/api/rider-stats/$month", body = payload, auth = AuthMode.Required) { }
      if (result is ApiResult.Ok && store.read()?.token == credential.token) {
        preferences.edit().putString(key, encoded).apply()
        policy.sent(account, month)
      } else {
        complete = false
        policy.failed(account, System.currentTimeMillis())
      }
    }
    if (backfill) policy.finished(account, complete)
  }

  companion object {
    /** @parity /modules/vescape-core/src/index.ts `RiderStats` */
    internal val FIELDS = listOf("distanceM", "rideCount", "rideTimeMs", "topSpeedKmh", "avgSpeedKmh", "longestRideM", "batteryUsedWh", "batteryRegenWh")
    @Volatile private var instance: RiderStatsSender? = null
    fun get(context: Context): RiderStatsSender = instance ?: synchronized(this) {
      instance ?: RiderStatsSender(context.applicationContext).also { instance = it }
    }
  }
}

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift `RiderStatsUploadPolicy`
 */
internal class RiderStatsUploadPolicy(
  private val isBackfilled: (String) -> Boolean,
  private val markBackfilled: (String) -> Unit,
  private val lastForeground: (String) -> Long,
  private val markForeground: (String, Long) -> Unit,
  private val lastFailure: (String) -> Long,
  private val markFailure: (String, Long) -> Unit,
  private val readPending: (String) -> Set<YearMonth>,
  private val writePending: (Map<String, Set<YearMonth>>) -> Unit,
) {
  private var accountId: String? = null
  @Synchronized fun setInitialAccount(initial: String?) {
    accountId = initial
  }
  @Synchronized fun accountChanged(next: String?): Boolean {
    if (accountId == next) return false
    accountId = next
    return next != null
  }
  fun needsBackfill(account: String) = !isBackfilled(account)
  fun begin(account: String, foreground: Boolean, now: Long): Boolean {
    val last = lastForeground(account)
    if (foreground && !needsBackfill(account) && now >= last && now - last < 3_600_000L) return false
    if (foreground) markForeground(account, now)
    return true
  }
  fun months(current: YearMonth, foreground: Boolean, pending: Set<YearMonth>, backfill: Set<YearMonth>?): Set<YearMonth> =
    pending + (backfill ?: if (foreground) setOf(current, current.minusMonths(1)) else emptySet())
  fun finished(account: String, complete: Boolean) { if (complete) markBackfilled(account) }

  /** @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift `record` */
  @Synchronized fun record(months: Set<YearMonth>) {
    if (months.isNotEmpty()) writePending(mapOf(UNCLAIMED to readPending(UNCLAIMED) + months))
  }

  /** @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift `claim` */
  @Synchronized fun claim(account: String): Set<YearMonth> {
    val months = readPending(UNCLAIMED)
    if (months.isNotEmpty()) writePending(mapOf(account to readPending(account) + months, UNCLAIMED to emptySet()))
    return months
  }

  /** @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift `pendingDue` */
  @Synchronized fun pendingDue(account: String, claimed: Set<YearMonth>, now: Long): Set<YearMonth> {
    val last = lastFailure(account)
    return if (now >= last && now - last < PENDING_RETRY_MS) claimed else readPending(account)
  }

  /** @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift `sent` */
  @Synchronized fun sent(account: String, month: YearMonth) {
    val pending = readPending(account)
    if (month in pending) writePending(mapOf(account to pending - month))
  }

  fun failed(account: String, now: Long) = markFailure(account, now)

  private companion object {
    const val UNCLAIMED = ""
    const val PENDING_RETRY_MS = 300_000L
  }
}

/**
 * @parity /modules/vescape-core/ios/riderprofiles/RiderStatsSender.swift `normalizedRiderStats`
 */
internal fun normalizedRiderStats(stats: Map<String, Any?>): JSONObject = JSONObject().also { payload ->
  RiderStatsSender.FIELDS.forEach { field ->
    val nullable = field in setOf("distanceM", "longestRideM", "batteryUsedWh", "batteryRegenWh")
    val number = (stats[field] as? Number)?.toDouble()?.takeIf { it.isFinite() }
    val max = when (field) {
      "rideCount" -> 100_000.0
      "rideTimeMs" -> 2_678_400_000.0
      "topSpeedKmh", "avgSpeedKmh" -> 1000.0
      else -> 1e8
    }
    val bounded = number?.coerceIn(0.0, max)
    payload.put(field, when {
      bounded == null -> if (nullable) JSONObject.NULL else 0
      field == "rideCount" || field == "rideTimeMs" -> kotlin.math.floor(bounded + 0.5).toLong()
      else -> bounded
    })
  }
}
