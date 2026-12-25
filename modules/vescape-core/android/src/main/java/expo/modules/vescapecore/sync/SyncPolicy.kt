package expo.modules.vescapecore.sync

import org.json.JSONObject

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncPauseReason`
 * @parity /modules/vescape-core/src/index.ts `SyncPauseReason`
 * @parity /src/modules/profile/lib/syncStatusSamples.ts `SyncPauseReason`
 */
enum class SyncPauseReason(val slug: String) {
  AUTHENTICATION("authentication"),
  PROTOCOL("protocol"),
  ROW_TOO_LARGE("rowTooLarge"),
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncActivity`
 * @parity /modules/vescape-core/src/index.ts `SyncActivity`
 * @parity /src/modules/profile/lib/syncStatusSamples.ts `SyncActivity`
 */
enum class SyncActivity(val slug: String) {
  SIGNED_OUT("signedOut"),
  DELETING("deleting"),
  OFF("off"),
  UP_TO_DATE("upToDate"),
  PENDING("pending"),
  SYNCING("syncing"),
  WAITING_FOR_WIFI("waitingForWifi"),
  OFFLINE("offline"),
  SERVER_UNREACHABLE("serverUnreachable"),
  PAUSED("paused"),
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncDecision`
 */
sealed interface SyncDecision {
  data object SendNow : SyncDecision
  data class Wait(val atMs: Long) : SyncDecision
  data class Paused(val reason: SyncPauseReason) : SyncDecision
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncResponse`
 */
sealed interface SyncResponse {
  data class Accepted(val body: String) : SyncResponse
  data class Unauthorized(val finalAfterDeletion: Boolean = false) : SyncResponse
  data class Invalid(val status: Int, val error: String) : SyncResponse
  data object TooLarge : SyncResponse
  data class RateLimited(val retryAfterMs: Long) : SyncResponse
  data class Transient(val cause: String) : SyncResponse
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncState`
 */
data class SyncState(
  val nowMs: Long,
  val pendingRows: Int,
  val ridingSamples: Boolean,
  val online: Boolean,
  val credentialReady: Boolean,
  val onlineBlocked: Boolean,
  val syncEnabled: Boolean = true,
  val pause: SyncPauseReason?,
  val retryAtMs: Long,
  val wifiDeferredRows: Int = 0,
  val syncing: Boolean = false,
  val pullBehind: Boolean = false,
  val ridesPullDeferredForWifi: Boolean = false,
  val serverUnreachable: Boolean = false,
  val deletingServerCopy: Boolean = false,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncPolicy`
 */
object SyncPolicy {
  const val RIDE_INTERVAL_MS = 30_000L
  const val IDLE_INTERVAL_MS = 5 * 60_000L
  const val BACKOFF_START_MS = 30_000L
  const val BACKOFF_MAX_MS = 15 * 60_000L
  const val MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1_000L

  fun decide(state: SyncState): SyncDecision {
    val transfer = decidePull(state)
    if (transfer is SyncDecision.Paused) return transfer
    if (state.pendingRows <= 0) return SyncDecision.Wait(state.nowMs + interval(state))
    return transfer
  }

  fun decidePull(state: SyncState): SyncDecision {
    state.pause?.let { return SyncDecision.Paused(it) }
    if (!state.credentialReady) return SyncDecision.Paused(SyncPauseReason.AUTHENTICATION)
    if (!state.syncEnabled) return SyncDecision.Wait(state.nowMs + interval(state))
    if (!state.online || state.onlineBlocked) return SyncDecision.Wait(state.nowMs + interval(state))
    if (state.retryAtMs > state.nowMs) return SyncDecision.Wait(state.retryAtMs)
    return SyncDecision.SendNow
  }

  private fun interval(state: SyncState): Long = if (state.ridingSamples) RIDE_INTERVAL_MS else IDLE_INTERVAL_MS

  fun describe(state: SyncState): SyncActivity {
    if (!state.credentialReady) return SyncActivity.SIGNED_OUT
    if (state.deletingServerCopy) return SyncActivity.DELETING
    if (!state.syncEnabled) return SyncActivity.OFF
    if (state.pause != null) return SyncActivity.PAUSED
    if (state.syncing) return SyncActivity.SYNCING
    if (state.pendingRows <= 0 && state.wifiDeferredRows <= 0 && !state.pullBehind && !state.ridesPullDeferredForWifi) {
      return SyncActivity.UP_TO_DATE
    }
    if (!state.online || state.onlineBlocked) return SyncActivity.OFFLINE
    if (state.pendingRows <= 0 && !state.pullBehind) return SyncActivity.WAITING_FOR_WIFI
    if (state.serverUnreachable) return SyncActivity.SERVER_UNREACHABLE
    return if (state.pullBehind) SyncActivity.SYNCING else SyncActivity.PENDING
  }

  fun uploadTiers(env: SyncEnvironment): Set<SyncTier> = buildSet {
    add(SyncTier.CORE)
    if (env.placesSyncEnabled) add(SyncTier.PLACES)
    if (ridesAllowed(env)) add(SyncTier.RIDES)
  }

  fun pullTiers(env: SyncEnvironment): List<SyncTier> = buildList {
    add(SyncTier.CORE)
    if (env.placesSyncEnabled) add(SyncTier.PLACES)
    if (ridesAllowed(env) && !env.ridingSamples) add(SyncTier.RIDES)
  }

  fun ridesPullDeferredForWifi(env: SyncEnvironment): Boolean =
    env.ridesSyncEnabled && env.wifiOnly && !env.onWifi

  private fun ridesAllowed(env: SyncEnvironment): Boolean = env.ridesSyncEnabled && (!env.wifiOnly || env.onWifi)

  fun countedTiers(env: SyncEnvironment): Set<SyncTier> = buildSet {
    add(SyncTier.CORE)
    if (env.placesSyncEnabled) add(SyncTier.PLACES)
    if (env.ridesSyncEnabled) add(SyncTier.RIDES)
  }

  fun nextBackoffMs(currentMs: Long): Long =
    if (currentMs <= 0L) BACKOFF_START_MS else minOf(currentMs * 2L, BACKOFF_MAX_MS)

  fun classifyHttp(
    status: Int,
    body: String,
    headers: Map<String, String> = emptyMap(),
    accountDeleting: Boolean = false,
  ): SyncResponse = when {
    status == 200 -> SyncResponse.Accepted(body)
    status == 401 -> SyncResponse.Unauthorized(finalAfterDeletion = accountDeleting)
    status == 403 && accountDeleting -> SyncResponse.Unauthorized(finalAfterDeletion = true)
    status == 413 -> SyncResponse.TooLarge
    status == 429 -> SyncResponse.RateLimited(retryAfterMs(headers))
    status == 409 || status >= 500 -> SyncResponse.Transient("http $status")
    status >= 400 -> SyncResponse.Invalid(status, errorSlug(body))
    else -> SyncResponse.Invalid(status, "unexpected-success")
  }

  fun retryAfterMs(headers: Map<String, String>): Long {
    val raw = headers["retry-after"]
      ?: headers.entries.firstOrNull { it.key.equals("retry-after", ignoreCase = true) }?.value
    val seconds = raw?.trim()?.toLongOrNull() ?: return BACKOFF_START_MS
    return maxOf(seconds.coerceIn(0L, MAX_RETRY_AFTER_MS / 1_000L) * 1_000L, BACKOFF_START_MS)
  }

  private fun errorSlug(body: String): String = try {
    JSONObject(body).optString("error").ifEmpty { "invalid-request" }
    // intentional-suppression: unreadable error body falls back to invalid-request slug
  } catch (_: Exception) {
    "invalid-request"
  }
}

/** @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncFollowUpBudget` */
internal class SyncFollowUpBudget {
  private var windowStartMs = 0L
  private var taken = 0

  @Synchronized
  fun take(nowMs: Long): Boolean {
    if (nowMs < windowStartMs || nowMs - windowStartMs >= SyncPolicy.IDLE_INTERVAL_MS) {
      windowStartMs = nowMs
      taken = 0
    }
    if (taken >= MAX_PER_WINDOW) return false
    taken += 1
    return true
  }

  @Synchronized
  fun reset() {
    taken = 0
  }

  companion object {
    const val MAX_PER_WINDOW = 10
  }
}
