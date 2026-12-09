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
import expo.modules.vescapecore.telemetry.TelemetryRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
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
  val lastUploadAtMs: Long?,
  val wifiOnly: Boolean,
  val choicePrompted: Boolean,
  val syncing: Boolean,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "activity" to activity.slug,
    "pauseReason" to pauseReason?.slug,
    "pendingRows" to pendingRows,
    "pendingBytes" to pendingBytes,
    "uploadedRows" to uploadedRows,
    "totalRows" to totalRows,
    "lastUploadAtMs" to lastUploadAtMs,
    "wifiOnly" to wifiOnly,
    "choicePrompted" to choicePrompted,
    "syncing" to syncing,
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
) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val passLock = Mutex()
  private val stateLock = Any()
  private val kicks = Channel<Unit>(Channel.CONFLATED)
  private val generationCounter = AtomicLong(0L)
  private val accountDeleting = AtomicBoolean(false)
  private val ridingSamplesActive = AtomicBoolean(false)
  private val listeners = CopyOnWriteArrayList<(SyncStatusSnapshot) -> Unit>()
  private val recordedFailures = HashSet<String>()

  @Volatile private var loopJob: Job? = null
  @Volatile private var unwatchNetwork: (() -> Unit)? = null
  private var lastUploadAtMs: Long? = null
  private var mirroredPause: SyncPauseReason? = null
  private var mirroredRetryAtMs: Long = 0L
  @Volatile private var cachedEnv: SyncEnvironment = SyncEnvironment(
    ridingSamples = false,
    online = false,
    wifiOnly = false,
    onWifi = false,
    credentialReady = false,
    onlineBlocked = false,
    choicePrompted = false,
  )
  private var activeSyncing: Boolean = false
  private var sessionUploadedRows: Int = 0
  private var sessionTotalRows: Int = 0
  @Volatile private var latestSnapshot: SyncStatusSnapshot = SyncStatusSnapshot(
    activity = SyncActivity.SIGNED_OUT,
    pauseReason = null,
    pendingRows = 0,
    pendingBytes = 0L,
    uploadedRows = 0,
    totalRows = 0,
    lastUploadAtMs = null,
    wifiOnly = false,
    choicePrompted = false,
    syncing = false,
  )

  private val source = object : SyncSource {
    override fun generation(): Long = generationCounter.get()

    override suspend fun pendingCount(): Int = store.pendingCount()

    override suspend fun pending(rowCap: Int): SyncPendingSnapshot = store.readPending(rowCap)

    override suspend fun commit(fenceTicket: Long, advances: Map<SyncTable, Long>): Boolean =
      store.commitAdvances(fenceTicket, advances)

    override suspend fun recordPermanentFailure(reason: SyncPauseReason, detail: String) {
      val key = "${reason.slug}:$detail"
      val shouldRecord = synchronized(recordedFailures) { recordedFailures.add(key) }
      if (shouldRecord) recordFailure(reason, detail)
    }
  }

  private val engine = SyncEngine(
    source = source,
    transport = SyncTransport { body -> transportProvider().send(body) },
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
        unwatchNetwork = registerNetworkWatch?.invoke { kick() }
      }
      loopJob = scope.launch { runLoop() }
    }
    kick()
  }

  fun stop() {
    synchronized(this) {
      loopJob?.cancel()
      loopJob = null
      unwatchNetwork?.invoke()
      unwatchNetwork = null
    }
  }

  fun kick() {
    kicks.trySend(Unit)
  }

  fun notifyDataChanged() {
    kick()
  }

  fun isRidingSamples(): Boolean = ridingSamplesActive.get()

  fun setRidingSamples(active: Boolean) {
    val previous = ridingSamplesActive.getAndSet(active)
    if (previous != active) {
      kick()
    }
  }

  @WorkerThread
  suspend fun triggerManualSync() {
    passLock.withLock {
      engine.clearBackoff()
      if (engine.currentPause() != SyncPauseReason.AUTHENTICATION) {
        engine.resume()
      }
      syncMirroredEngineState()
    }
    kick()
  }

  @WorkerThread
  suspend fun setWifiOnly(enabled: Boolean): SyncStatusSnapshot {
    store.writeSyncWifiOnly(enabled, clock())
    val snapshot = refreshStatus()
    kick()
    return snapshot
  }

  @WorkerThread
  suspend fun markChoicePrompted(): SyncStatusSnapshot {
    store.writeSyncChoicePrompted(true, clock())
    val snapshot = refreshStatus()
    kick()
    return snapshot
  }

  @WorkerThread
  suspend fun drainOnce(): SyncPass = passLock.withLock {
    if (storageFailed() || accountDeleting.get()) return@withLock SyncPass.Idle
    val choicePrompted = readChoicePromptedSafe()
    val rawEnv = environmentProvider()
    val env = rawEnv.copy(
      ridingSamples = rawEnv.ridingSamples || ridingSamplesActive.get(),
      choicePrompted = choicePrompted,
    )
    cachedEnv = env
    if (!env.credentialReady) {
      val beforeSummary = readPendingSummarySafe()
      publish(beforeSummary, env, choicePrompted = choicePrompted, syncing = false)
      return@withLock SyncPass.Paused(SyncPauseReason.AUTHENTICATION)
    }
    try {
      ensureAccountBound(env)
      // intentional-suppression: binding DB failure backs off instead of uploading without sync_binding
    } catch (_: Exception) {
      val beforeSummary = readPendingSummarySafe()
      publish(beforeSummary, env, choicePrompted = choicePrompted, syncing = false)
      return@withLock SyncPass.Waiting(clock() + SyncPolicy.BACKOFF_START_MS)
    }
    val beforeSummary = readPendingSummarySafe()
    val preDecision = SyncPolicy.decide(
      SyncState(
        nowMs = clock(),
        pendingRows = beforeSummary.pendingRows,
        ridingSamples = env.ridingSamples,
        online = env.online,
        wifiOnly = env.wifiOnly,
        onWifi = env.onWifi,
        credentialReady = env.credentialReady,
        onlineBlocked = env.onlineBlocked,
        pause = engine.currentPause(),
        retryAtMs = engine.currentRetryAtMs(),
        choicePrompted = choicePrompted,
      ),
    )
    when (preDecision) {
      is SyncDecision.Paused -> {
        publish(beforeSummary, env, choicePrompted = choicePrompted, syncing = false)
        return@withLock SyncPass.Paused(preDecision.reason)
      }
      is SyncDecision.Wait -> {
        if (beforeSummary.pendingRows <= 0) {
          synchronized(stateLock) {
            sessionUploadedRows = 0
            sessionTotalRows = 0
          }
        }
        publish(beforeSummary, env, choicePrompted = choicePrompted, syncing = false)
        return@withLock SyncPass.Waiting(preDecision.atMs)
      }
      SyncDecision.SendNow -> Unit
    }
    synchronized(stateLock) {
      if (beforeSummary.pendingRows > 0 && sessionTotalRows == 0) {
        sessionTotalRows = beforeSummary.pendingRows
        sessionUploadedRows = 0
      }
      activeSyncing = true
    }
    publish(beforeSummary, env, choicePrompted = choicePrompted, syncing = true)
    val pass = try {
      engine.runOnce()
    } finally {
      synchronized(stateLock) {
        activeSyncing = false
        mirroredPause = engine.currentPause()
        mirroredRetryAtMs = engine.currentRetryAtMs()
      }
    }
    val afterSummary = readPendingSummarySafe(fallback = beforeSummary)
    synchronized(stateLock) {
      when (pass) {
        is SyncPass.Sent -> {
          lastUploadAtMs = clock()
          sessionUploadedRows += pass.rowCount
          if (!pass.morePending) {
            sessionUploadedRows = 0
            sessionTotalRows = 0
          } else {
            sessionTotalRows = maxOf(sessionTotalRows, sessionUploadedRows + afterSummary.pendingRows)
          }
        }
        SyncPass.Idle -> {
          sessionUploadedRows = 0
          sessionTotalRows = 0
        }
        else -> {
          if (sessionTotalRows > 0) {
            sessionTotalRows = maxOf(sessionTotalRows, sessionUploadedRows + afterSummary.pendingRows)
          }
        }
      }
    }
    publish(afterSummary, env, choicePrompted = choicePrompted, syncing = false)
    pass
  }

  @WorkerThread
  suspend fun onCredentialProvisioned(accountId: String, serverBaseUrl: String) {
    accountDeleting.set(false)
    passLock.withLock {
      val result = store.bindAccount(accountId, serverBaseUrl, clock())
      if (result.resetOccurred) {
        generationCounter.incrementAndGet()
        synchronized(recordedFailures) { recordedFailures.clear() }
        synchronized(stateLock) {
          lastUploadAtMs = null
          sessionUploadedRows = 0
          sessionTotalRows = 0
        }
      }
      engine.resume()
      syncMirroredEngineState()
    }
    refreshStatus()
    start()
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
        sessionUploadedRows = 0
        sessionTotalRows = 0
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
      synchronized(recordedFailures) { recordedFailures.clear() }
      engine.resume()
      synchronized(stateLock) {
        mirroredPause = engine.currentPause()
        mirroredRetryAtMs = engine.currentRetryAtMs()
        lastUploadAtMs = null
        sessionUploadedRows = 0
        sessionTotalRows = 0
      }
    }
    refreshStatus()
  }

  @WorkerThread
  suspend fun onDatabaseReplaced() {
    generationCounter.incrementAndGet()
    passLock.withLock {
      synchronized(recordedFailures) { recordedFailures.clear() }
      engine.resume()
      synchronized(stateLock) {
        mirroredPause = engine.currentPause()
        mirroredRetryAtMs = engine.currentRetryAtMs()
        lastUploadAtMs = null
        sessionUploadedRows = 0
        sessionTotalRows = 0
      }
      val choicePrompted = readChoicePromptedSafe()
      val rawEnv = environmentProvider()
      val env = rawEnv.copy(
        ridingSamples = rawEnv.ridingSamples || ridingSamplesActive.get(),
        choicePrompted = choicePrompted,
      )
      cachedEnv = env
      try {
        ensureAccountBound(env)
        // intentional-suppression: binding will be retried on the next drain pass if DB is not ready yet
      } catch (_: Exception) {
        Unit
      }
    }
    refreshStatus()
    kick()
  }

  @WorkerThread
  suspend fun refreshStatus(): SyncStatusSnapshot {
    if (storageFailed()) return latestSnapshot
    val choicePrompted = readChoicePromptedSafe()
    val rawEnv = environmentProvider()
    val env = rawEnv.copy(
      ridingSamples = rawEnv.ridingSamples || ridingSamplesActive.get(),
      choicePrompted = choicePrompted,
    )
    cachedEnv = env
    val summary = readPendingSummarySafe()
    val syncing = synchronized(stateLock) { activeSyncing }
    return publish(summary, env, choicePrompted = choicePrompted, syncing = syncing)
  }

  @WorkerThread
  private suspend fun ensureAccountBound(env: SyncEnvironment) {
    if (!env.credentialReady) return
    val accountId = env.accountId ?: return
    val serverBaseUrl = env.serverBaseUrl ?: return
    val normalizedOrigin = serverBaseUrl.trimEnd('/')
    val existing = store.readBinding()
    if (existing != null && existing.accountId == accountId && existing.serverBaseUrl == normalizedOrigin) return
    val result = store.bindAccount(accountId, normalizedOrigin, clock())
    if (result.resetOccurred) {
      generationCounter.incrementAndGet()
      synchronized(recordedFailures) { recordedFailures.clear() }
      synchronized(stateLock) {
        lastUploadAtMs = null
        sessionUploadedRows = 0
        sessionTotalRows = 0
      }
    }
  }

  private fun syncMirroredEngineState() {
    synchronized(stateLock) {
      mirroredPause = engine.currentPause()
      mirroredRetryAtMs = engine.currentRetryAtMs()
    }
  }

  @WorkerThread
  private suspend fun readPendingSummarySafe(
    fallback: SyncPendingSummary = SyncPendingSummary(0, 0L),
  ): SyncPendingSummary = try {
    store.pendingSummary()
    // intentional-suppression: unreadable summary falls back to prior/empty counts while DB recovers
  } catch (_: Exception) {
    fallback
  }

  @WorkerThread
  private suspend fun readChoicePromptedSafe(): Boolean = try {
    store.readSyncChoicePrompted()
    // intentional-suppression: unreadable choice-prompted preference defaults to false until DB is ready
  } catch (_: Exception) {
    false
  }

  private fun idleWakeIntervalMs(): Long =
    if (cachedEnv.ridingSamples || ridingSamplesActive.get()) {
      SyncPolicy.RIDE_INTERVAL_MS
    } else {
      SyncPolicy.IDLE_INTERVAL_MS
    }

  @WorkerThread
  private suspend fun runLoop() {
    while (scope.isActive) {
      var nextWakeAtMs = clock() + idleWakeIntervalMs()
      var continueImmediately = false
      try {
        var steps = 0
        while (steps < MAX_DRAIN_STEPS) {
          steps += 1
          when (val pass = drainOnce()) {
            is SyncPass.Sent -> {
              if (!pass.morePending) {
                nextWakeAtMs = clock() + idleWakeIntervalMs()
                continueImmediately = false
                break
              }
              continueImmediately = true
            }
            SyncPass.Retry -> {
              continueImmediately = true
              continue
            }
            is SyncPass.Waiting -> {
              nextWakeAtMs = pass.atMs
              continueImmediately = false
              break
            }
            SyncPass.Idle -> {
              nextWakeAtMs = if (
                (cachedEnv.ridingSamples || ridingSamplesActive.get()) &&
                !storageFailed() &&
                !accountDeleting.get()
              ) {
                clock() + SyncPolicy.RIDE_INTERVAL_MS
              } else {
                Long.MAX_VALUE
              }
              continueImmediately = false
              break
            }
            is SyncPass.Paused -> {
              nextWakeAtMs = Long.MAX_VALUE
              continueImmediately = false
              break
            }
          }
        }
        if (continueImmediately) {
          nextWakeAtMs = clock()
        }
      } catch (e: CancellationException) {
        throw e
      } catch (_: Exception) {
        nextWakeAtMs = clock() + SyncPolicy.BACKOFF_START_MS
      }
      awaitNextWake(nextWakeAtMs)
    }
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
    summary: SyncPendingSummary,
    env: SyncEnvironment,
    choicePrompted: Boolean,
    syncing: Boolean,
  ): SyncStatusSnapshot {
    val snapshot = synchronized(stateLock) {
      val pause = mirroredPause
      val retryAtMs = mirroredRetryAtMs
      val state = SyncState(
        nowMs = clock(),
        pendingRows = summary.pendingRows,
        ridingSamples = env.ridingSamples,
        online = env.online,
        wifiOnly = env.wifiOnly,
        onWifi = env.onWifi,
        credentialReady = env.credentialReady,
        onlineBlocked = env.onlineBlocked,
        pause = pause,
        retryAtMs = retryAtMs,
        syncing = syncing,
        choicePrompted = choicePrompted,
      )
      val activity = SyncPolicy.describe(state)
      SyncStatusSnapshot(
        activity = activity,
        pauseReason = if (activity == SyncActivity.PAUSED) pause else null,
        pendingRows = summary.pendingRows,
        pendingBytes = summary.pendingBytes,
        uploadedRows = sessionUploadedRows,
        totalRows = sessionTotalRows,
        lastUploadAtMs = lastUploadAtMs,
        wifiOnly = env.wifiOnly,
        choicePrompted = choicePrompted,
        syncing = syncing,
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
    private const val MAX_DRAIN_STEPS = 50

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
        transportProvider = {
          SyncTransport { body ->
            val api = VescapeApi.forOrigin(appContext, AppStatusCoordinator.serverBaseUrl(appContext))
            val response = api.exchange(HttpMethod.POST, SYNC_PATH, body)
              ?: return@SyncTransport SyncResponse.Transient("network")
            SyncPolicy.classifyHttp(
              status = response.status,
              body = response.body,
              headers = response.headers,
              accountDeleting = coordinator.accountDeleting.get(),
            )
          }
        },
        environmentProvider = {
          val credentialStore = DeviceCredentialStore(appContext)
          val serverBaseUrl = AppStatusCoordinator.serverBaseUrl(appContext).trimEnd('/')
          val credential = try { credentialStore.read() } catch (_: Exception) { null }
          val credentialReady = credential != null &&
            credential.serverUrl.trimEnd('/') == serverBaseUrl
          val (online, onWifi) = networkState(appContext)
          val wifiOnly = try { store.readSyncWifiOnly() } catch (_: Exception) { false }
          val choicePrompted = try { store.readSyncChoicePrompted() } catch (_: Exception) { false }
          SyncEnvironment(
            ridingSamples = coordinator.isRidingSamples(),
            online = online,
            wifiOnly = wifiOnly,
            onWifi = onWifi,
            credentialReady = credentialReady,
            onlineBlocked = AppStatusCoordinator.get(appContext).onlineBlocked,
            choicePrompted = choicePrompted,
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
