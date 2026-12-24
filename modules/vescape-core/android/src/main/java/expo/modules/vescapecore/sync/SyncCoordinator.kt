package expo.modules.vescapecore.sync

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import expo.modules.vescapecore.api.HttpMethod
import expo.modules.vescapecore.api.VescapeApi
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.appstatus.watchNetwork
import expo.modules.vescapecore.auth.DeviceCredentialStore
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.telemetry.MaintenanceRunner
import expo.modules.vescapecore.telemetry.TelemetryRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinator.swift `SyncStatusSnapshot`
 * @parity /modules/vescape-core/src/index.ts `SyncStatusSnapshot`
 */
data class SyncStatusSnapshot(
  val activity: SyncActivity,
  val pauseReason: SyncPauseReason?,
  val pendingRows: Int,
  val pendingBytes: Long,
  val uploadedRows: Int,
  val totalRows: Int,
  val downloadedRows: Int,
  val lastSyncedAtMs: Long?,
  val wifiOnly: Boolean,
  val syncEnabled: Boolean,
  val ridesSyncEnabled: Boolean,
  val placesSyncEnabled: Boolean,
  val syncing: Boolean,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "activity" to activity.slug,
    "pauseReason" to pauseReason?.slug,
    "pendingRows" to pendingRows,
    "pendingBytes" to pendingBytes,
    "uploadedRows" to uploadedRows,
    "totalRows" to totalRows,
    "downloadedRows" to downloadedRows,
    "lastSyncedAtMs" to lastSyncedAtMs,
    "wifiOnly" to wifiOnly,
    "syncEnabled" to syncEnabled,
    "ridesSyncEnabled" to ridesSyncEnabled,
    "placesSyncEnabled" to placesSyncEnabled,
    "syncing" to syncing,
  )
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinator.swift `SyncDeleteError`
 */
class SyncDeleteException(reason: String) : Exception("The server copy was not deleted: $reason")

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinator.swift `SyncDrainOutcome`
 */
internal enum class SyncDrainOutcome(val slug: String) {
  COMPLETED("completed"),
  OFFLINE("offline"),
  SERVER_UNREACHABLE("serverUnreachable"),
  PAUSED("paused"),
  FAILED("failed"),
  INTERRUPTED("interrupted"),
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinator.swift `SyncDrainReport`
 */
internal data class SyncDrainReport(
  val outcome: SyncDrainOutcome,
  val totals: SyncTransferTotals,
  val durationMs: Long,
) {
  fun properties(): Map<String, Any?> = mapOf(
    "operation" to "sync",
    "phase" to outcome.slug,
    "uploaded_rows" to totals.uploadedRows,
    "downloaded_rows" to totals.downloadedRows,
    "requests" to totals.requests,
    "failed_requests" to totals.failedRequests,
    "duration_ms" to durationMs,
  )
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinator.swift `SyncCoordinator`
 */
@AnyThread
internal class SyncCoordinator internal constructor(
  private val store: SyncStore,
  private val transportProvider: () -> SyncTransport,
  private val environmentProvider: suspend () -> SyncEnvironment,
  private val clock: () -> Long = { System.currentTimeMillis() },
  private val storageFailed: () -> Boolean = { RecordingStorageFailure.value() != null },
  private val recordFailure: (SyncPauseReason, String) -> Unit = { _, _ -> },
  private val registerNetworkWatch: ((() -> Unit) -> () -> Unit)? = null,
  private val onPulled: suspend (SyncPullResult) -> Unit = {},
  private val onDrainEnded: () -> Unit = {},
  private val recordDrain: (SyncDrainReport) -> Unit = {},
) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val passLock = Mutex()
  private val stateLock = Any()
  private val kicks = Channel<Unit>(Channel.CONFLATED)
  private val generationCounter = AtomicLong(0L)
  private val accountDeleting = AtomicBoolean(false)
  private val deletingServerCopy = AtomicBoolean(false)
  private val ridingSamplesActive = AtomicBoolean(false)
  private val pullRequestSeq = AtomicLong(0L)
  private val completedPullSeq = AtomicLong(0L)
  private val listeners = CopyOnWriteArrayList<(SyncStatusSnapshot) -> Unit>()
  private val recordedFailures = HashSet<String>()

  @Volatile private var loopJob: Job? = null
  @Volatile private var unwatchNetwork: (() -> Unit)? = null
  @Volatile private var nextPullAtMs: Long = 0L
  @Volatile private var drainStartedAtMs: Long? = null
  @Volatile private var drainFailureRecorded: Boolean = false
  private val followUps = SyncFollowUpBudget()
  private var lastSyncedAtMs: Long? = null
  private var lastSyncedLoaded = false
  private var mirroredPause: SyncPauseReason? = null
  private var mirroredRetryAtMs: Long = 0L
  private var mirroredServerUnreachable: Boolean = false
  @Volatile private var cachedEnv: SyncEnvironment = SyncEnvironment(
    ridingSamples = false,
    online = false,
    wifiOnly = false,
    onWifi = false,
    credentialReady = false,
    onlineBlocked = false,
  )
  private var activeSyncing: Boolean = false
  private var sessionUploadedRows: Int = 0
  private var sessionTotalRows: Int = 0
  private var sessionDownloadedRows: Int = 0
  private var latestPending: SyncTierPending = SyncTierPending.EMPTY
  @Volatile private var latestSnapshot: SyncStatusSnapshot = SyncStatusSnapshot(
    activity = SyncActivity.SIGNED_OUT,
    pauseReason = null,
    pendingRows = 0,
    pendingBytes = 0L,
    uploadedRows = 0,
    totalRows = 0,
    downloadedRows = 0,
    lastSyncedAtMs = null,
    wifiOnly = false,
    syncEnabled = true,
    ridesSyncEnabled = false,
    placesSyncEnabled = false,
    syncing = false,
  )

  private val source = object : SyncSource {
    override fun generation(): Long = generationCounter.get()

    override fun fenceTicket(): Long = store.fenceTicket()

    override suspend fun binding(): SyncBinding? = store.readBinding()

    override suspend fun pendingCount(tiers: Set<SyncTier>): Int = store.pendingCount(tiers)

    override suspend fun pending(rowCap: Int, tiers: Set<SyncTier>): SyncPendingSnapshot =
      store.readPending(rowCap, tiers)

    override suspend fun commit(fenceTicket: Long, tiers: Set<SyncTier>, push: SyncPushCommit): Boolean =
      store.commitPush(fenceTicket, tiers, push)

    override suspend fun markChunkBaseUnsupported(fenceTicket: Long): Boolean = store.markChunkBaseUnsupported(fenceTicket)

    override suspend fun pullCursor(tier: SyncTier): Long = store.readPullCursor(tier)

    override suspend fun applyPull(page: SyncPullPage, fenceTicket: Long, binding: SyncBinding): SyncPullResult =
      store.applyPull(page, fenceTicket, binding, clock())

    override suspend fun recordPermanentFailure(reason: SyncPauseReason, detail: String) {
      val key = "${reason.slug}:$detail"
      val shouldRecord = synchronized(recordedFailures) { recordedFailures.add(key) }
      if (shouldRecord) recordFailure(reason, detail)
    }
  }

  private val engine = SyncEngine(
    source = source,
    transport = object : SyncTransport {
      override suspend fun send(body: String, replicaId: String?): SyncResponse =
        transportProvider().send(body, replicaId)

      override suspend fun pull(tier: SyncTier, afterSeq: Long, limit: Int, replicaId: String?): SyncResponse =
        transportProvider().pull(tier, afterSeq, limit, replicaId)

      override suspend fun deleteCopy(scope: SyncDeleteScope): SyncResponse = transportProvider().deleteCopy(scope)
    },
    environment = { cachedEnv },
    clock = clock,
  )

  fun statusSnapshot(): SyncStatusSnapshot = latestSnapshot

  fun addListener(listener: (SyncStatusSnapshot) -> Unit): () -> Unit {
    listeners.add(listener)
    listener(latestSnapshot)
    return { listeners.remove(listener) }
  }

  fun start() {
    synchronized(this) {
      if (loopJob?.isActive == true) return
      if (unwatchNetwork == null) {
        unwatchNetwork = registerNetworkWatch?.invoke { requestPull() }
      }
      loopJob = scope.launch { runLoop() }
    }
    requestPull()
  }

  fun stop() {
    synchronized(this) {
      loopJob?.cancel()
      loopJob = null
      unwatchNetwork?.invoke()
      unwatchNetwork = null
    }
    endSyncing()
  }

  fun kick() {
    kicks.trySend(Unit)
  }

  fun requestPull() {
    pullRequestSeq.incrementAndGet()
    kick()
  }

  fun notifyDataChanged() {
    kick()
  }

  fun isRidingSamples(): Boolean = ridingSamplesActive.get()

  fun setRidingSamples(active: Boolean) {
    val previous = ridingSamplesActive.getAndSet(active)
    if (previous && !active) requestPull() else if (previous != active) kick()
  }

  @WorkerThread
  suspend fun triggerManualSync() {
    passLock.withLock {
      engine.clearBackoff()
      if (engine.currentPause() != SyncPauseReason.AUTHENTICATION) {
        engine.resume()
      }
      followUps.reset()
      syncMirroredEngineState()
    }
    requestPull()
  }

  @WorkerThread
  suspend fun setWifiOnly(enabled: Boolean): SyncStatusSnapshot {
    store.writeSyncWifiOnly(enabled, clock())
    if (!enabled) requestRidesPull()
    val snapshot = refreshStatus()
    kick()
    return snapshot
  }

  @WorkerThread
  suspend fun setSyncEnabled(enabled: Boolean): SyncStatusSnapshot {
    store.writeSyncEnabled(enabled, clock())
    if (enabled) pullRequestSeq.incrementAndGet()
    val snapshot = refreshStatus()
    kick()
    return snapshot
  }

  @WorkerThread
  suspend fun setRidesSyncEnabled(enabled: Boolean): SyncStatusSnapshot {
    store.writeSyncRidesEnabled(enabled, clock())
    if (enabled) requestRidesPull()
    val snapshot = refreshStatus()
    kick()
    return snapshot
  }

  @WorkerThread
  suspend fun setPlacesSyncEnabled(enabled: Boolean): SyncStatusSnapshot {
    store.writeSyncPlacesEnabled(enabled, clock())
    if (enabled) pullRequestSeq.incrementAndGet()
    val snapshot = refreshStatus()
    kick()
    return snapshot
  }

  @WorkerThread
  suspend fun deleteServerCopy(scope: SyncDeleteScope): SyncStatusSnapshot {
    deletingServerCopy.set(true)
    try {
      refreshStatus()
      val response = passLock.withLock { deleteUnderLock(scope) }
      if (response !is SyncResponse.Accepted) throw SyncDeleteException(response.toString())
    } finally {
      deletingServerCopy.set(false)
      withContext(NonCancellable) { refreshStatus() }
      kick()
    }
    return latestSnapshot
  }

  @WorkerThread
  private suspend fun deleteUnderLock(scope: SyncDeleteScope): SyncResponse {
    val env = currentEnvironment()
    if (!env.credentialReady || accountDeleting.get()) throw SyncDeleteException("signed out")
    if (!env.online || env.onlineBlocked) throw SyncDeleteException("offline")
    store.prepareServerCopyDelete(scope, clock())
    generationCounter.incrementAndGet()
    synchronized(stateLock) {
      if (scope == SyncDeleteScope.ALL) lastSyncedAtMs = null
      sessionUploadedRows = 0
      sessionTotalRows = 0
      sessionDownloadedRows = 0
      activeSyncing = false
    }
    refreshStatus()
    return transportProvider().deleteCopy(scope)
  }

  @WorkerThread
  private suspend fun requestRidesPull() {
    if (SyncTier.RIDES in SyncPolicy.pullTiers(currentEnvironment())) pullRequestSeq.incrementAndGet()
  }

  @WorkerThread
  suspend fun drainOnce(): SyncPass = drainStep(continuing = false)

  private data class BurstOutcome(
    val wakeAtMs: Long,
    val continuing: Boolean = false,
    val interrupted: Boolean = false,
    val pulled: Boolean = false,
  )

  @WorkerThread
  internal suspend fun drainBurst(): Long {
    if (drainStartedAtMs == null) drainStartedAtMs = clock()
    val outcome = drainPushThenPull()
    if (!outcome.continuing) {
      synchronized(stateLock) { sessionDownloadedRows = 0 }
      endSyncing()
      finishDrain(if (outcome.interrupted) SyncDrainOutcome.INTERRUPTED else drainOutcome())
    }
    return outcome.wakeAtMs
  }

  private fun drainOutcome(): SyncDrainOutcome = synchronized(stateLock) {
    when {
      !cachedEnv.credentialReady || !cachedEnv.syncEnabled -> SyncDrainOutcome.INTERRUPTED
      mirroredPause != null -> SyncDrainOutcome.PAUSED
      mirroredServerUnreachable -> SyncDrainOutcome.SERVER_UNREACHABLE
      mirroredRetryAtMs > clock() -> SyncDrainOutcome.FAILED
      !cachedEnv.online || cachedEnv.onlineBlocked -> SyncDrainOutcome.OFFLINE
      else -> SyncDrainOutcome.COMPLETED
    }
  }

  private suspend fun finishDrain(outcome: SyncDrainOutcome) {
    onDrainEnded()
    val startedAtMs = drainStartedAtMs ?: return
    drainStartedAtMs = null
    val totals = passLock.withLock { engine.takeTotals() }
    val failed = outcome == SyncDrainOutcome.SERVER_UNREACHABLE || outcome == SyncDrainOutcome.FAILED
    val shouldRecord = when {
      failed -> totals.movedData || !drainFailureRecorded
      outcome == SyncDrainOutcome.COMPLETED ->
        drainFailureRecorded || (totals.movedData && !cachedEnv.ridingSamples)
      else -> totals.movedData
    }
    if (failed) drainFailureRecorded = true
    if (outcome == SyncDrainOutcome.COMPLETED) drainFailureRecorded = false
    if (shouldRecord) recordDrain(SyncDrainReport(outcome, totals, clock() - startedAtMs))
  }

  @WorkerThread
  private suspend fun drainPushThenPull(): BurstOutcome {
    var outcome = pushThenPull()
    while (outcome.pulled && !pushDrained() && followUps.take(clock())) {
      outcome = pushThenPull()
      val settled = !outcome.pulled && !outcome.continuing && !outcome.interrupted && !pullBehind()
      if (settled && drainOutcome() == SyncDrainOutcome.COMPLETED) passLock.withLock { stampSynced(clock()) }
    }
    return outcome
  }

  @WorkerThread
  private suspend fun pushThenPull(): BurstOutcome {
    var steps = 0
    while (steps < MAX_DRAIN_STEPS) {
      steps += 1
      val pullFollows = pullDue()
      when (val pass = drainStep(continuing = true, pullFollows = pullFollows)) {
        is SyncPass.Sent -> {
          if (pass.conflicted && !pullBehind() && followUps.take(clock())) pullRequestSeq.incrementAndGet()
          if (!pass.morePending) return afterPush(clock() + idleWakeIntervalMs(), pullFollows || pullBehind())
        }
        SyncPass.Retry, is SyncPass.Pulled -> Unit
        is SyncPass.Waiting ->
          return if (pushDrained()) afterPush(pass.atMs, pullFollows) else BurstOutcome(pass.atMs)
        SyncPass.Idle -> return afterPush(idleWakeAtMs(), pullFollows)
        is SyncPass.Paused -> return BurstOutcome(Long.MAX_VALUE)
      }
    }
    return BurstOutcome(clock(), continuing = true)
  }

  private fun pullDue(): Boolean = pullBehind() || clock() >= nextPullAtMs

  private fun pullBehind(): Boolean = pullRequestSeq.get() > completedPullSeq.get()

  private fun completePull(generation: Long, targetSeq: Long) {
    if (generationCounter.get() != generation) return
    completedPullSeq.updateAndGet { maxOf(it, targetSeq) }
  }

  private fun pushDrained(): Boolean =
    synchronized(stateLock) { latestPending }.summary(SyncPolicy.uploadTiers(cachedEnv)).pendingRows <= 0

  private fun idleWakeAtMs(): Long =
    if ((cachedEnv.ridingSamples || ridingSamplesActive.get()) && !storageFailed() && !accountDeleting.get()) {
      clock() + SyncPolicy.RIDE_INTERVAL_MS
    } else {
      Long.MAX_VALUE
    }

  @WorkerThread
  private suspend fun afterPush(pushWakeAtMs: Long, pullFollows: Boolean): BurstOutcome {
    val pullOutcome = when {
      storageFailed() || accountDeleting.get() || !cachedEnv.credentialReady -> BurstOutcome(Long.MAX_VALUE)
      pullFollows -> drainPull()
      else -> BurstOutcome(nextPullAtMs)
    }
    return pullOutcome.copy(wakeAtMs = minOf(pushWakeAtMs, pullOutcome.wakeAtMs))
  }

  @WorkerThread
  private suspend fun drainPull(): BurstOutcome {
    val generation = generationCounter.get()
    val targetSeq = pullRequestSeq.get()
    val bound = try {
      store.readBinding() != null
    } catch (_: Exception) {
      return BurstOutcome(clock() + SyncPolicy.BACKOFF_START_MS, interrupted = true)
    }
    if (!bound) {
      completePull(generation, targetSeq)
      nextPullAtMs = clock() + SyncPolicy.IDLE_INTERVAL_MS
      return BurstOutcome(nextPullAtMs)
    }
    var pages = 0
    for (tier in PULL_ORDER) {
      while (true) {
        pages += 1
        if (pages > MAX_DRAIN_STEPS) return BurstOutcome(clock(), continuing = true)
        when (val pass = pullStep(tier)) {
          null -> break
          is SyncPass.Pulled -> {
            if (pass.result.mutatedTables.isNotEmpty()) fanOut(pass.result)
            if (!pass.hasMore) break
          }
          is SyncPass.Waiting -> return BurstOutcome(pass.atMs)
          is SyncPass.Paused -> return BurstOutcome(Long.MAX_VALUE)
          else -> {
            nextPullAtMs = clock() + SyncPolicy.IDLE_INTERVAL_MS
            return BurstOutcome(nextPullAtMs, interrupted = true)
          }
        }
      }
    }
    return BurstOutcome(finishPull(generation, targetSeq), pulled = true)
  }

  @WorkerThread
  private suspend fun fanOut(result: SyncPullResult) {
    try {
      onPulled(result)
    } catch (e: CancellationException) {
      throw e
      // intentional-suppression: pulled rows are already committed; a failed refresh catches up on the next reload
    } catch (_: Exception) {
      Unit
    }
  }

  @WorkerThread
  private suspend fun pullStep(tier: SyncTier): SyncPass? = passLock.withLock {
    if (storageFailed() || accountDeleting.get()) return@withLock SyncPass.Waiting(Long.MAX_VALUE)
    val env = currentEnvironment()
    if (tier !in SyncPolicy.pullTiers(env)) return@withLock null
    val decision = SyncPolicy.decidePull(
      SyncState(
        nowMs = clock(),
        pendingRows = 0,
        ridingSamples = env.ridingSamples,
        online = env.online,
        credentialReady = env.credentialReady,
        onlineBlocked = env.onlineBlocked,
        syncEnabled = env.syncEnabled,
        pause = engine.currentPause(),
        retryAtMs = engine.currentRetryAtMs(),
      ),
    )
    val pending = synchronized(stateLock) { latestPending }
    when (decision) {
      is SyncDecision.Paused -> {
        publish(pending, env, syncing = false)
        return@withLock SyncPass.Paused(decision.reason)
      }
      is SyncDecision.Wait -> {
        publish(pending, env, syncing = false)
        return@withLock SyncPass.Waiting(decision.atMs)
      }
      SyncDecision.SendNow -> Unit
    }
    publish(pending, env, syncing = true)
    val pass = try {
      engine.pull(tier)
    } catch (e: Throwable) {
      syncMirroredEngineState()
      publish(pending, env, syncing = false)
      throw e
    }
    syncMirroredEngineState()
    if (pass is SyncPass.Pulled) {
      synchronized(stateLock) { sessionDownloadedRows += pass.result.appliedRows }
    }
    publish(pending, env, syncing = pass is SyncPass.Pulled)
    pass
  }

  @WorkerThread
  private suspend fun finishPull(generation: Long, targetSeq: Long): Long = passLock.withLock {
    val nowMs = clock()
    nextPullAtMs = nowMs + SyncPolicy.IDLE_INTERVAL_MS
    if (generationCounter.get() != generation) return@withLock nextPullAtMs
    completePull(generation, targetSeq)
    stampSynced(nowMs)
    nextPullAtMs
  }

  @WorkerThread
  private suspend fun stampSynced(nowMs: Long) {
    val env = cachedEnv
    val pending = readPendingSafe(fallback = synchronized(stateLock) { latestPending })
    if (pending.riderSummary(SyncPolicy.countedTiers(env)).pendingRows <= 0 && !SyncPolicy.ridesPullDeferredForWifi(env)) {
      try {
        store.writeLastSyncedAtMs(nowMs)
        synchronized(stateLock) { lastSyncedAtMs = nowMs }
        // intentional-suppression: an unwritable last-synced stamp keeps the previous value; the next round retries
      } catch (_: Exception) {
        Unit
      }
    }
    publish(pending, env, syncing = null)
  }

  @WorkerThread
  private suspend fun drainStep(continuing: Boolean, pullFollows: Boolean = false): SyncPass = passLock.withLock {
    if (storageFailed() || accountDeleting.get()) {
      endSyncing()
      return@withLock SyncPass.Idle
    }
    var env = currentEnvironment()
    if (!env.credentialReady) {
      publish(readPendingSafe(), env, syncing = false)
      return@withLock SyncPass.Paused(SyncPauseReason.AUTHENTICATION)
    }
    try {
      if (ensureAccountBound(env)) {
        env = currentEnvironment()
      }
      // intentional-suppression: binding DB failure backs off instead of uploading without sync_binding
    } catch (_: Exception) {
      publish(readPendingSafe(), env, syncing = false)
      return@withLock SyncPass.Waiting(clock() + SyncPolicy.BACKOFF_START_MS)
    }
    val beforePending = readPendingSafe()
    val uploadTiers = SyncPolicy.uploadTiers(env)
    val beforeRows = beforePending.summary(uploadTiers).pendingRows
    val preDecision = SyncPolicy.decide(
      SyncState(
        nowMs = clock(),
        pendingRows = beforeRows,
        ridingSamples = env.ridingSamples,
        online = env.online,
        credentialReady = env.credentialReady,
        onlineBlocked = env.onlineBlocked,
        syncEnabled = env.syncEnabled,
        pause = engine.currentPause(),
        retryAtMs = engine.currentRetryAtMs(),
      ),
    )
    when (preDecision) {
      is SyncDecision.Paused -> {
        publish(beforePending, env, syncing = false)
        return@withLock SyncPass.Paused(preDecision.reason)
      }
      is SyncDecision.Wait -> {
        if (beforeRows <= 0) {
          synchronized(stateLock) {
            sessionUploadedRows = 0
            sessionTotalRows = 0
          }
        }
        publish(beforePending, env, syncing = if (continuing && pullFollows) null else false)
        return@withLock SyncPass.Waiting(preDecision.atMs)
      }
      SyncDecision.SendNow -> Unit
    }
    synchronized(stateLock) {
      if (beforeRows > 0 && sessionTotalRows == 0) {
        sessionTotalRows = beforeRows
        sessionUploadedRows = 0
      }
    }
    publish(beforePending, env, syncing = true)
    val pass = try {
      engine.runOnce()
    } catch (e: Throwable) {
      syncMirroredEngineState()
      publish(beforePending, env, syncing = false)
      throw e
    }
    syncMirroredEngineState()
    val afterPending = readPendingSafe(fallback = beforePending)
    val afterRows = afterPending.summary(uploadTiers).pendingRows
    synchronized(stateLock) {
      when (pass) {
        is SyncPass.Sent -> {
          sessionUploadedRows += pass.rowCount
          if (!pass.morePending) {
            sessionUploadedRows = 0
            sessionTotalRows = 0
          } else {
            sessionTotalRows = maxOf(sessionTotalRows, sessionUploadedRows + afterRows)
          }
        }
        SyncPass.Idle -> {
          sessionUploadedRows = 0
          sessionTotalRows = 0
        }
        else -> {
          if (sessionTotalRows > 0) {
            sessionTotalRows = maxOf(sessionTotalRows, sessionUploadedRows + afterRows)
          }
        }
      }
    }
    val drainContinues = (pass is SyncPass.Sent && pass.morePending) || pass is SyncPass.Retry
    val holdsSyncing = drainContinues || (pullFollows && (pass is SyncPass.Sent || pass is SyncPass.Idle))
    publish(afterPending, env, syncing = continuing && holdsSyncing)
    pass
  }

  @WorkerThread
  suspend fun onCredentialProvisioned(accountId: String, serverBaseUrl: String) {
    accountDeleting.set(false)
    passLock.withLock {
      val result = store.bindAccount(accountId, serverBaseUrl, clock())
      if (result.resetOccurred) {
        generationCounter.incrementAndGet()
        resetAccountState()
      }
      engine.resume()
      syncMirroredEngineState()
    }
    pullRequestSeq.incrementAndGet()
    refreshStatus()
    start()
    kick()
  }

  @WorkerThread
  suspend fun onCredentialCleared() {
    generationCounter.incrementAndGet()
    stop()
    passLock.withLock {
      engine.resume()
      synchronized(stateLock) {
        mirroredPause = engine.currentPause()
        mirroredRetryAtMs = engine.currentRetryAtMs()
        mirroredServerUnreachable = engine.isServerUnreachable()
        activeSyncing = false
        sessionUploadedRows = 0
        sessionTotalRows = 0
        sessionDownloadedRows = 0
      }
    }
    refreshStatus()
  }

  fun clearCredentialAsync() {
    generationCounter.incrementAndGet()
    stop()
    scope.launch { onCredentialCleared() }
  }

  @WorkerThread
  suspend fun teardownForAccountDeletion() {
    accountDeleting.set(true)
    generationCounter.incrementAndGet()
    stop()
    passLock.withLock {
      store.clearBindingAndCursors()
      resetAccountState()
      engine.resume()
      synchronized(stateLock) {
        mirroredPause = engine.currentPause()
        mirroredRetryAtMs = engine.currentRetryAtMs()
        mirroredServerUnreachable = engine.isServerUnreachable()
        activeSyncing = false
      }
    }
    refreshStatus()
  }

  @WorkerThread
  suspend fun onDatabaseReplaced() {
    generationCounter.incrementAndGet()
    passLock.withLock {
      resetAccountState()
      engine.resume()
      synchronized(stateLock) {
        mirroredPause = engine.currentPause()
        mirroredRetryAtMs = engine.currentRetryAtMs()
        mirroredServerUnreachable = engine.isServerUnreachable()
        activeSyncing = false
      }
      val env = currentEnvironment()
      try {
        ensureAccountBound(env)
        // intentional-suppression: binding will be retried on the next drain pass if DB is not ready yet
      } catch (_: Exception) {
        Unit
      }
    }
    refreshStatus()
    requestPull()
  }

  @WorkerThread
  suspend fun refreshStatus(): SyncStatusSnapshot {
    if (storageFailed()) return latestSnapshot
    val env = currentEnvironment()
    return publish(readPendingSafe(), env, syncing = null)
  }

  @WorkerThread
  private suspend fun currentEnvironment(): SyncEnvironment {
    val rawEnv = environmentProvider()
    val env = rawEnv.copy(ridingSamples = rawEnv.ridingSamples || ridingSamplesActive.get())
    cachedEnv = env
    loadLastSyncedAt()
    return env
  }

  @WorkerThread
  private suspend fun loadLastSyncedAt() {
    if (synchronized(stateLock) { lastSyncedLoaded }) return
    val stored = try {
      store.readLastSyncedAtMs()
      // intentional-suppression: unreadable last-synced stamp stays unknown and is retried on the next status read
    } catch (_: Exception) {
      return
    }
    synchronized(stateLock) {
      if (!lastSyncedLoaded) {
        lastSyncedAtMs = stored
        lastSyncedLoaded = true
      }
    }
  }

  private fun resetAccountState() {
    synchronized(recordedFailures) { recordedFailures.clear() }
    drainFailureRecorded = false
    synchronized(stateLock) {
      lastSyncedAtMs = null
      lastSyncedLoaded = true
      sessionUploadedRows = 0
      sessionTotalRows = 0
      sessionDownloadedRows = 0
    }
    followUps.reset()
    completedPullSeq.set(0L)
    pullRequestSeq.set(1L)
    nextPullAtMs = 0L
  }

  @WorkerThread
  private suspend fun ensureAccountBound(env: SyncEnvironment): Boolean {
    if (!env.credentialReady) return false
    val accountId = env.accountId ?: return false
    val serverBaseUrl = env.serverBaseUrl ?: return false
    val normalizedOrigin = serverBaseUrl.trimEnd('/')
    val existing = store.readBinding()
    if (existing != null && existing.accountId == accountId && existing.serverBaseUrl == normalizedOrigin) return false
    val result = store.bindAccount(accountId, normalizedOrigin, clock())
    if (result.resetOccurred) {
      generationCounter.incrementAndGet()
      resetAccountState()
    }
    return result.resetOccurred
  }

  private fun syncMirroredEngineState() {
    synchronized(stateLock) {
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
      mirroredServerUnreachable = engine.isServerUnreachable()
    }
  }

  @WorkerThread
  private suspend fun readPendingSafe(
    fallback: SyncTierPending = SyncTierPending.EMPTY,
  ): SyncTierPending = try {
    store.pendingByTier()
    // intentional-suppression: unreadable summary falls back to prior/empty counts while DB recovers
  } catch (_: Exception) {
    fallback
  }

  private fun idleWakeIntervalMs(): Long =
    if (cachedEnv.ridingSamples || ridingSamplesActive.get()) {
      SyncPolicy.RIDE_INTERVAL_MS
    } else {
      SyncPolicy.IDLE_INTERVAL_MS
    }

  @WorkerThread
  private suspend fun runLoop() {
    try {
      while (scope.isActive) {
        val nextWakeAtMs = try {
          drainBurst()
        } catch (e: CancellationException) {
          throw e
        } catch (_: Exception) {
          synchronized(stateLock) { sessionDownloadedRows = 0 }
          endSyncing()
          finishDrain(SyncDrainOutcome.FAILED)
          clock() + SyncPolicy.BACKOFF_START_MS
        }
        awaitNextWake(nextWakeAtMs)
      }
    } finally {
      endSyncing()
      withContext(NonCancellable) { finishDrain(SyncDrainOutcome.INTERRUPTED) }
    }
  }

  private fun endSyncing() {
    val pending = synchronized(stateLock) {
      if (!activeSyncing) return
      latestPending
    }
    publish(pending, cachedEnv, syncing = false)
  }

  private suspend fun awaitNextWake(wakeAtMs: Long) {
    if (wakeAtMs == Long.MAX_VALUE) {
      kicks.receive()
      return
    }
    val waitMs = maxOf(wakeAtMs - clock(), 100L)
    withTimeoutOrNull(waitMs) { kicks.receive() }
  }

  private fun publish(
    pending: SyncTierPending,
    env: SyncEnvironment,
    syncing: Boolean?,
  ): SyncStatusSnapshot {
    val counted = pending.riderSummary(SyncPolicy.countedTiers(env))
    val uploadable = pending.riderSummary(SyncPolicy.uploadTiers(env))
    val snapshot = synchronized(stateLock) {
      if (syncing != null) activeSyncing = syncing
      latestPending = pending
      val pause = mirroredPause
      val retryAtMs = mirroredRetryAtMs
      val state = SyncState(
        nowMs = clock(),
        pendingRows = uploadable.pendingRows,
        ridingSamples = env.ridingSamples,
        online = env.online,
        credentialReady = env.credentialReady,
        onlineBlocked = env.onlineBlocked,
        syncEnabled = env.syncEnabled,
        pause = pause,
        retryAtMs = retryAtMs,
        wifiDeferredRows = counted.pendingRows - uploadable.pendingRows,
        syncing = activeSyncing,
        pullBehind = pullBehind(),
        ridesPullDeferredForWifi = SyncPolicy.ridesPullDeferredForWifi(env),
        serverUnreachable = mirroredServerUnreachable,
        deletingServerCopy = deletingServerCopy.get(),
      )
      val activity = SyncPolicy.describe(state)
      SyncStatusSnapshot(
        activity = activity,
        pauseReason = if (activity == SyncActivity.PAUSED) pause else null,
        pendingRows = counted.pendingRows,
        pendingBytes = counted.pendingBytes,
        uploadedRows = sessionUploadedRows,
        totalRows = sessionTotalRows,
        downloadedRows = sessionDownloadedRows,
        lastSyncedAtMs = lastSyncedAtMs,
        wifiOnly = env.wifiOnly,
        syncEnabled = env.syncEnabled,
        ridesSyncEnabled = env.ridesSyncEnabled,
        placesSyncEnabled = env.placesSyncEnabled,
        syncing = activeSyncing,
      )
    }
    latestSnapshot = snapshot
    for (listener in listeners) {
      listener(snapshot)
    }
    return snapshot
  }

  companion object {
    internal const val SYNC_PATH = "/api/sync"
    internal const val SYNC_PULL_PATH = "/api/sync/pull"
    internal const val SYNC_REPLICA_HEADER = "Vescape-Sync-Replica"
    private const val MAX_DRAIN_STEPS = 50
    private val PULL_ORDER = listOf(SyncTier.CORE, SyncTier.PLACES, SyncTier.RIDES)

    @Volatile private var instance: SyncCoordinator? = null

    fun get(context: Context): SyncCoordinator =
      instance ?: synchronized(this) {
        instance ?: create(context.applicationContext).also { instance = it }
      }

    private fun create(appContext: Context): SyncCoordinator {
      val store = SyncStore(
        databaseProvider = { VescapeDatabase.get(appContext) },
        fence = DatabaseReplacementFence.process,
      )
      lateinit var coordinator: SyncCoordinator
      coordinator = SyncCoordinator(
        store = store,
        transportProvider = { SyncHttpTransport(appContext) { coordinator.accountDeleting.get() } },
        environmentProvider = {
          val credentialStore = DeviceCredentialStore(appContext)
          val serverBaseUrl = AppStatusCoordinator.serverBaseUrl(appContext).trimEnd('/')
          val credential = try { credentialStore.read() } catch (_: Exception) { null }
          val credentialReady = credential != null &&
            credential.serverUrl.trimEnd('/') == serverBaseUrl
          val (online, onWifi) = networkState(appContext)
          val wifiOnly = try { store.readSyncWifiOnly() } catch (_: Exception) { false }
          val ridesSyncEnabled = try { store.readSyncRidesEnabled() } catch (_: Exception) { false }
          val placesSyncEnabled = try { store.readSyncPlacesEnabled() } catch (_: Exception) { false }
          val syncEnabled = try { store.readSyncEnabled() } catch (_: Exception) { true }
          SyncEnvironment(
            ridingSamples = coordinator.isRidingSamples(),
            online = online,
            wifiOnly = wifiOnly,
            onWifi = onWifi,
            credentialReady = credentialReady,
            onlineBlocked = AppStatusCoordinator.get(appContext).onlineBlocked,
            syncEnabled = syncEnabled,
            ridesSyncEnabled = ridesSyncEnabled,
            placesSyncEnabled = placesSyncEnabled,
            accountId = if (credentialReady) credential.accountId else null,
            serverBaseUrl = if (credentialReady) serverBaseUrl else null,
          )
        },
        recordFailure = { reason, detail ->
          TelemetryRepository.get(appContext).recordDiagnosticEvent(
            "sync_upload_paused",
            mapOf(
              "operation" to "sync",
              "phase" to reason.slug,
              "message" to "Sync upload paused",
              "sync_failure" to reason.slug,
              "sync_detail" to detail,
              "app_version" to AppStatusCoordinator.get(appContext).appVersion,
            ),
          )
        },
        registerNetworkWatch = { onChange ->
          watchNetwork(appContext, onNewNetwork = onChange, onChange = onChange)
        },
        onPulled = { result -> SyncPullFanOut.apply(appContext, result) },
        onDrainEnded = { MaintenanceRunner.onSyncDrained() },
        recordDrain = { report ->
          TelemetryRepository.get(appContext).recordDiagnosticEvent("sync_finished", report.properties())
        },
      )
      return coordinator
    }

    private fun networkState(context: Context): Pair<Boolean, Boolean> {
      val manager = context.getSystemService(ConnectivityManager::class.java) ?: return false to false
      val network = manager.activeNetwork ?: return false to false
      val caps = manager.getNetworkCapabilities(network) ?: return false to false
      val online = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
      val onWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
      return online to onWifi
    }
  }
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinator.swift `SyncHttpTransport`
 */
private class SyncHttpTransport(
  private val appContext: Context,
  private val accountDeleting: () -> Boolean,
) : SyncTransport {
  override suspend fun send(body: String, replicaId: String?): SyncResponse =
    exchange(HttpMethod.POST, SyncCoordinator.SYNC_PATH, emptyMap(), body, replicaId)

  override suspend fun pull(tier: SyncTier, afterSeq: Long, limit: Int, replicaId: String?): SyncResponse =
    exchange(
      HttpMethod.GET,
      SyncCoordinator.SYNC_PULL_PATH,
      mapOf("tier" to tier.wire, "afterSeq" to afterSeq.toString(), "limit" to limit.toString()),
      null,
      replicaId,
    )

  override suspend fun deleteCopy(scope: SyncDeleteScope): SyncResponse =
    exchange(HttpMethod.DELETE, SyncCoordinator.SYNC_PATH, mapOf("scope" to scope.wire), null, null)

  private suspend fun exchange(
    method: HttpMethod,
    path: String,
    query: Map<String, String>,
    body: String?,
    replicaId: String?,
  ): SyncResponse {
    val api = VescapeApi.forOrigin(appContext, AppStatusCoordinator.serverBaseUrl(appContext), timeoutSeconds = 60L)
    val headers = replicaId?.let { mapOf(SyncCoordinator.SYNC_REPLICA_HEADER to it) }.orEmpty()
    val response = api.exchange(method, path, body, query = query, headers = headers)
      ?: return SyncResponse.Transient("network")
    return SyncPolicy.classifyHttp(
      status = response.status,
      body = response.body,
      headers = response.headers,
      accountDeleting = accountDeleting(),
    )
  }
}
