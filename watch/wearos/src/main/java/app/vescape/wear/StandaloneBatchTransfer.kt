package app.vescape.wear

import android.content.Context
import android.os.SystemClock
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.ClockPong
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.Wearable
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

private const val TRANSFER_PHONE_APP_CAPABILITY = "vescape_phone_app"
private const val CHANNEL_TIMEOUT_S = 20L
private const val CHANNEL_CLOSE_TIMEOUT_S = 5L
private const val STREAM_BUFFER_BYTES = 16 * 1024
private val RETRY_BACKOFF_MS = longArrayOf(5_000L, 15_000L, 30_000L, 60_000L, 300_000L)

internal sealed interface BatchSendOutcome {
    data object Sent : BatchSendOutcome
    data object NoPhone : BatchSendOutcome
    data class TransientFailure(val reason: String) : BatchSendOutcome
    data class UnreadableFile(val reason: String) : BatchSendOutcome
}

internal class StandaloneTransferController(
    private val store: StandaloneBatchStore,
    private val sendFile: (file: File) -> BatchSendOutcome,
    private val elapsedNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val onDiagnostic: (String, Boolean) -> Unit = { _, _ -> },
) {
    private var consecutiveFailures = 0
    private var nextAllowedAtMs = 0L
    private val lastSentElapsedMs = HashMap<String, Long>()

    fun resetBackoff(batchId: String? = null) {
        consecutiveFailures = 0
        nextAllowedAtMs = 0L
        if (batchId != null) lastSentElapsedMs.remove(batchId) else lastSentElapsedMs.clear()
    }

    @WorkerThread
    fun drainPending(force: Boolean = false): Long? {
        val now = elapsedNowMs()
        if (!force && now < nextAllowedAtMs) return nextAllowedAtMs - now
        val pending = store.pendingBatches()
        if (pending.isEmpty()) {
            resetBackoff()
            return null
        }
        val activeIds = pending.mapTo(HashSet()) { it.batchId }
        lastSentElapsedMs.keys.retainAll(activeIds)
        var minNextDelayMs: Long? = null
        for (record in pending) {
            val prevSent = lastSentElapsedMs[record.batchId]
            if (!force && prevSent != null) {
                val remaining = RETRY_BACKOFF_MS.first() - (elapsedNowMs() - prevSent)
                if (remaining > 0L) {
                    minNextDelayMs = minOf(minNextDelayMs ?: remaining, remaining)
                    continue
                }
            }
            val file = store.batchFile(record.batchId)
            if (!file.exists()) {
                store.markLocalCorrupt(record.batchId, "Local batch file missing")
                continue
            }
            when (val outcome = sendFile(file)) {
                BatchSendOutcome.Sent -> {
                    val sentAt = elapsedNowMs()
                    lastSentElapsedMs[record.batchId] = sentAt
                    store.recordAttempt(record.batchId)
                    consecutiveFailures = 0
                    val delay = RETRY_BACKOFF_MS.first()
                    minNextDelayMs = minOf(minNextDelayMs ?: delay, delay)
                }
                BatchSendOutcome.NoPhone -> {
                    val delay = backoffDelayMs()
                    nextAllowedAtMs = elapsedNowMs() + delay
                    return delay
                }
                is BatchSendOutcome.TransientFailure -> {
                    onDiagnostic("batch ${record.batchId.take(8)} send failed: ${outcome.reason}", true)
                    val delay = backoffDelayMs()
                    nextAllowedAtMs = elapsedNowMs() + delay
                    return delay
                }
                is BatchSendOutcome.UnreadableFile -> {
                    store.markLocalCorrupt(record.batchId, outcome.reason)
                }
            }
        }
        return if (store.pendingBatches().isNotEmpty()) {
            minNextDelayMs ?: RETRY_BACKOFF_MS.first()
        } else {
            null
        }
    }

    private fun backoffDelayMs(): Long {
        val index = consecutiveFailures.coerceAtMost(RETRY_BACKOFF_MS.lastIndex)
        consecutiveFailures += 1
        return RETRY_BACKOFF_MS[index]
    }
}

/**
 * TODO(watchOS parity): watchOS file transfer and sync runtime arrive with #843.
 */
internal object StandaloneSyncRuntime {
    private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "vescape-wear-sync") }
    @Volatile private var storeInstance: StandaloneBatchStore? = null
    @Volatile private var controllerInstance: StandaloneTransferController? = null
    @Volatile private var recoveredOnce = false
    private var retryFuture: ScheduledFuture<*>? = null

    @AnyThread
    fun store(context: Context): StandaloneBatchStore = storeInstance ?: synchronized(this) {
        storeInstance ?: StandaloneBatchStore(
            rootDir = standaloneStorageRoot(context),
            onDiagnostic = { text, warn -> WatchDiagnostics.post { recordStandalone(text, warn) } },
        ).also { storeInstance = it }
    }

    @AnyThread
    fun start(context: Context, activePartialIds: Set<String> = emptySet()) {
        val appContext = context.applicationContext
        StandaloneClockSync.attach(appContext)
        worker.execute {
            val s = store(appContext)
            if (!recoveredOnce) {
                recoveredOnce = true
                s.recoverPartials(activePartialIds)
            }
            publishSnapshot(s.snapshot())
            drainLocked(appContext, force = false)
        }
        StandaloneClockSync.syncIfDue(appContext)
    }

    @AnyThread
    fun onPhoneReachable(context: Context) {
        val appContext = context.applicationContext
        StandaloneClockSync.syncIfDue(appContext)
        kick(appContext, resetBackoff = true)
    }

    @AnyThread
    fun kick(context: Context, resetBackoff: Boolean = false) {
        val appContext = context.applicationContext
        worker.execute {
            val controller = controller(appContext)
            if (resetBackoff) controller.resetBackoff()
            drainLocked(appContext, force = resetBackoff)
        }
    }

    @AnyThread
    fun onBatchAck(context: Context, ack: BatchAck) {
        val appContext = context.applicationContext
        worker.execute {
            val snapshot = store(appContext).applyAck(ack)
            publishSnapshot(snapshot)
            if (snapshot.pendingCount > 0) drainLocked(appContext, force = false)
        }
    }

    @AnyThread
    fun onClockPong(context: Context, pong: ClockPong) {
        StandaloneClockSync.onPong(context, pong)
    }

    @AnyThread
    fun retryBatch(context: Context, batchId: String) {
        val appContext = context.applicationContext
        worker.execute {
            val snapshot = store(appContext).retryBatch(batchId)
            publishSnapshot(snapshot)
            controller(appContext).resetBackoff(batchId)
            drainLocked(appContext, force = true)
        }
    }

    @AnyThread
    fun discardBatch(context: Context, batchId: String) {
        val appContext = context.applicationContext
        worker.execute {
            val snapshot = store(appContext).discardBatch(batchId)
            publishSnapshot(snapshot)
        }
    }

    @AnyThread
    fun publishSnapshot(snapshot: StandaloneQueueSnapshot) {
        WatchDiagnostics.post { StandaloneQueueState.snapshot.value = snapshot }
    }

    private fun controller(appContext: Context): StandaloneTransferController = controllerInstance ?: synchronized(this) {
        controllerInstance ?: StandaloneTransferController(
            store = store(appContext),
            sendFile = { file -> sendBatchFile(appContext, file) },
            onDiagnostic = { text, warn -> WatchDiagnostics.post { recordStandalone(text, warn) } },
        ).also { controllerInstance = it }
    }

    @WorkerThread
    private fun drainLocked(appContext: Context, force: Boolean) {
        retryFuture?.cancel(false)
        retryFuture = null
        val delayMs = controller(appContext).drainPending(force)
        publishSnapshot(store(appContext).snapshot())
        if (delayMs != null) {
            retryFuture = worker.schedule(
                { drainLocked(appContext, force = false) },
                delayMs,
                TimeUnit.MILLISECONDS,
            )
        }
    }

    @WorkerThread
    private fun sendBatchFile(appContext: Context, file: File): BatchSendOutcome {
        if (!file.canRead()) return BatchSendOutcome.UnreadableFile("Local batch file unreadable")
        val nodeId = resolvePhoneNodeId(appContext) ?: return BatchSendOutcome.NoPhone
        val channelClient = Wearable.getChannelClient(appContext)
        val channel = try {
            Tasks.await(
                channelClient.openChannel(nodeId, StandaloneWirePaths.BATCH_PATH),
                CHANNEL_TIMEOUT_S,
                TimeUnit.SECONDS,
            )
        } catch (error: Exception) {
            return BatchSendOutcome.TransientFailure(error.message ?: error.javaClass.simpleName)
        }
        return try {
            val output = Tasks.await(
                channelClient.getOutputStream(channel),
                CHANNEL_TIMEOUT_S,
                TimeUnit.SECONDS,
            )
            output.use { out ->
                file.inputStream().use { input ->
                    input.copyTo(out, STREAM_BUFFER_BYTES)
                }
                out.flush()
            }
            BatchSendOutcome.Sent
        } catch (error: IOException) {
            BatchSendOutcome.TransientFailure(error.message ?: "stream write failed")
        } catch (error: Exception) {
            BatchSendOutcome.TransientFailure(error.message ?: error.javaClass.simpleName)
        } finally {
            try {
                Tasks.await(channelClient.close(channel), CHANNEL_CLOSE_TIMEOUT_S, TimeUnit.SECONDS)
            // intentional-suppression: closing an already-closed Wear channel is best effort
            } catch (_: Exception) {
            }
        }
    }

    @WorkerThread
    private fun resolvePhoneNodeId(appContext: Context): String? {
        val capable = try {
            Tasks.await(
                Wearable.getCapabilityClient(appContext)
                    .getCapability(TRANSFER_PHONE_APP_CAPABILITY, CapabilityClient.FILTER_REACHABLE),
                CHANNEL_TIMEOUT_S,
                TimeUnit.SECONDS,
            ).nodes.firstOrNull()?.id
        } catch (error: Exception) {
            WatchDiagnostics.post { recordStandalone("sync node lookup failed: ${error.message}", warn = true) }
            null
        }
        if (capable != null) return capable
        return try {
            Tasks.await(Wearable.getNodeClient(appContext).connectedNodes, CHANNEL_TIMEOUT_S, TimeUnit.SECONDS)
                .firstOrNull()?.id
        } catch (error: Exception) {
            WatchDiagnostics.post { recordStandalone("sync connected nodes failed: ${error.message}", warn = true) }
            null
        }
    }
}
