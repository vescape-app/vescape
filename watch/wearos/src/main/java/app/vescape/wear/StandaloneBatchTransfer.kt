package app.vescape.wear

import android.content.Context
import android.os.SystemClock
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.ClockPong
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

private const val CHANNEL_TIMEOUT_S = 20L
private const val CHANNEL_WRITE_TIMEOUT_MS = 60_000L
private const val CHANNEL_CLOSE_TIMEOUT_S = 5L
private const val STREAM_BUFFER_BYTES = 16 * 1024
internal const val STAGED_RESEND_INTERVAL_MS = 30L * 60_000L
internal val RETRY_BACKOFF_MS = longArrayOf(5_000L, 15_000L, 30_000L, 60_000L, 300_000L)

internal sealed interface BatchSendOutcome {
    data object Sent : BatchSendOutcome
    data object NoPhone : BatchSendOutcome
    data class TransientFailure(val reason: String) : BatchSendOutcome
    data class UnreadableFile(val reason: String) : BatchSendOutcome
}

internal fun batchRetryDelayMs(attempts: Int): Long {
    if (attempts <= 0) return RETRY_BACKOFF_MS.first()
    val index = (attempts - 1).coerceIn(0, RETRY_BACKOFF_MS.lastIndex)
    return RETRY_BACKOFF_MS[index]
}

@WorkerThread
internal fun copyFileToOutputWithTimeout(
    file: File,
    output: OutputStream,
    timeoutMs: Long,
    ioExecutor: ExecutorService,
    onTimeout: () -> Unit,
): BatchSendOutcome {
    val future = ioExecutor.submit {
        output.use { out ->
            file.inputStream().use { input ->
                input.copyTo(out, STREAM_BUFFER_BYTES)
            }
            out.flush()
        }
    }
    return try {
        future.get(timeoutMs, TimeUnit.MILLISECONDS)
        BatchSendOutcome.Sent
    } catch (_: TimeoutException) {
        onTimeout()
        try {
            output.close()
        // intentional-suppression: aborting a timed-out channel output stream is best effort
        } catch (_: IOException) {
        }
        future.cancel(true)
        BatchSendOutcome.TransientFailure("channel write timed out")
    } catch (error: ExecutionException) {
        val cause = error.cause ?: error
        BatchSendOutcome.TransientFailure(cause.message ?: cause.javaClass.simpleName)
    } catch (error: InterruptedException) {
        Thread.currentThread().interrupt()
        future.cancel(true)
        BatchSendOutcome.TransientFailure("channel write interrupted")
    }
}

internal class StandaloneTransferController(
    private val store: StandaloneBatchStore,
    private val sendFile: (file: File) -> BatchSendOutcome,
    private val elapsedNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val wallNowMs: () -> Long = System::currentTimeMillis,
    private val stagedResendIntervalMs: Long = STAGED_RESEND_INTERVAL_MS,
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
        val nowElapsed = elapsedNowMs()
        if (!force && nowElapsed < nextAllowedAtMs) return nextAllowedAtMs - nowElapsed
        val pending = store.pendingBatches()
        val staged = store.stagedBatches()
        if (pending.isEmpty() && staged.isEmpty()) {
            resetBackoff()
            return null
        }
        val activeIds = HashSet<String>(pending.size + staged.size).apply {
            pending.forEach { add(it.batchId) }
            staged.forEach { add(it.batchId) }
        }
        lastSentElapsedMs.keys.retainAll(activeIds)
        var minNextDelayMs: Long? = null

        for (record in pending) {
            val prevSent = lastSentElapsedMs[record.batchId]
            if (!force && prevSent != null) {
                val needed = batchRetryDelayMs(record.attempts)
                val remaining = needed - (elapsedNowMs() - prevSent)
                if (remaining > 0L) {
                    minNextDelayMs = minOf(minNextDelayMs ?: remaining, remaining)
                    continue
                }
            }
            val result = sendRecord(record)
            when (result) {
                is SendStep.Sent -> {
                    val delay = batchRetryDelayMs(result.attempts)
                    minNextDelayMs = minOf(minNextDelayMs ?: delay, delay)
                }
                is SendStep.AbortWithDelay -> return result.delayMs
                SendStep.Skipped -> Unit
            }
        }

        val nowWall = wallNowMs()
        for (record in staged) {
            val referenceAtMs = maxOf(
                record.lastAckAtMs ?: 0L,
                record.lastAttemptAtMs ?: 0L,
                record.createdAtMs,
            )
            val ageMs = nowWall - referenceAtMs
            if (ageMs in 0L until stagedResendIntervalMs) {
                val remaining = stagedResendIntervalMs - ageMs
                minNextDelayMs = minOf(minNextDelayMs ?: remaining, remaining)
                continue
            }
            val prevSent = lastSentElapsedMs[record.batchId]
            if (prevSent != null) {
                val remaining = stagedResendIntervalMs - (elapsedNowMs() - prevSent)
                if (remaining > 0L) {
                    minNextDelayMs = minOf(minNextDelayMs ?: remaining, remaining)
                    continue
                }
            }
            when (sendRecord(record)) {
                is SendStep.Sent -> {
                    minNextDelayMs = minOf(minNextDelayMs ?: stagedResendIntervalMs, stagedResendIntervalMs)
                }
                is SendStep.AbortWithDelay -> return (minNextDelayMs ?: backoffDelayMs())
                SendStep.Skipped -> Unit
            }
        }

        val remainingPending = store.pendingBatches()
        val remainingStaged = store.stagedBatches()
        return if (remainingPending.isNotEmpty() || remainingStaged.isNotEmpty()) {
            minNextDelayMs ?: if (remainingPending.isNotEmpty()) RETRY_BACKOFF_MS.first() else stagedResendIntervalMs
        } else {
            null
        }
    }

    private sealed interface SendStep {
        data class Sent(val attempts: Int) : SendStep
        data class AbortWithDelay(val delayMs: Long) : SendStep
        data object Skipped : SendStep
    }

    private fun sendRecord(record: QueuedBatchRecord): SendStep {
        val file = store.batchFile(record.batchId)
        if (!file.exists()) {
            store.markLocalCorrupt(record.batchId, "Local batch file missing")
            return SendStep.Skipped
        }
        return when (val outcome = sendFile(file)) {
            BatchSendOutcome.Sent -> {
                lastSentElapsedMs[record.batchId] = elapsedNowMs()
                val attempts = store.recordAttempt(record.batchId)
                consecutiveFailures = 0
                SendStep.Sent(attempts)
            }
            BatchSendOutcome.NoPhone -> {
                val delay = backoffDelayMs()
                nextAllowedAtMs = elapsedNowMs() + delay
                SendStep.AbortWithDelay(delay)
            }
            is BatchSendOutcome.TransientFailure -> {
                onDiagnostic("batch ${record.batchId.take(8)} send failed: ${outcome.reason}", true)
                val delay = backoffDelayMs()
                nextAllowedAtMs = elapsedNowMs() + delay
                SendStep.AbortWithDelay(delay)
            }
            is BatchSendOutcome.UnreadableFile -> {
                store.markLocalCorrupt(record.batchId, outcome.reason)
                SendStep.Skipped
            }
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
    private val streamIo = Executors.newCachedThreadPool { Thread(it, "vescape-wear-stream").apply { isDaemon = true } }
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
    fun start(context: Context) {
        val appContext = context.applicationContext
        StandaloneClockSync.attach(appContext)
        worker.execute {
            val s = store(appContext)
            ensureRecoveredLocked(s)
            publishSnapshot(s.snapshot())
            drainLocked(appContext, force = false)
        }
        StandaloneClockSync.syncIfDue(appContext)
    }

    @AnyThread
    fun onPhoneReachable(context: Context) {
        val appContext = context.applicationContext
        StandaloneClockSync.attach(appContext)
        StandaloneClockSync.syncIfDue(appContext)
        worker.execute {
            val s = store(appContext)
            ensureRecoveredLocked(s)
            controller(appContext).resetBackoff()
            drainLocked(appContext, force = true)
        }
    }

    @AnyThread
    fun kick(context: Context, resetBackoff: Boolean = false) {
        val appContext = context.applicationContext
        worker.execute {
            val s = store(appContext)
            ensureRecoveredLocked(s)
            val controller = controller(appContext)
            if (resetBackoff) controller.resetBackoff()
            drainLocked(appContext, force = resetBackoff)
        }
    }

    @AnyThread
    fun onBatchAck(context: Context, ack: BatchAck) {
        val appContext = context.applicationContext
        worker.execute {
            val s = store(appContext)
            ensureRecoveredLocked(s)
            val snapshot = s.applyAck(ack)
            publishSnapshot(snapshot)
            if (snapshot.pendingCount > 0 || snapshot.stagedCount > 0) drainLocked(appContext, force = false)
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
            val s = store(appContext)
            ensureRecoveredLocked(s)
            val snapshot = s.retryBatch(batchId)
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
    fun discardQuarantinedPartial(context: Context, id: String) {
        val appContext = context.applicationContext
        worker.execute {
            val snapshot = store(appContext).discardQuarantinedPartial(id)
            publishSnapshot(snapshot)
        }
    }

    @AnyThread
    fun publishSnapshot(snapshot: StandaloneQueueSnapshot) {
        WatchDiagnostics.post {
            StandaloneQueueState.snapshot.value = snapshot
            StandaloneRideService.onQueueSnapshotChanged(snapshot)
        }
    }

    @WorkerThread
    private fun ensureRecoveredLocked(store: StandaloneBatchStore) {
        if (recoveredOnce) return
        recoveredOnce = true
        store.recoverPartials()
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
        val s = store(appContext)
        s.pruneExpiredCarryover()
        val delayMs = controller(appContext).drainPending(force)
        publishSnapshot(s.snapshot())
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
        val nodeId = resolvePhoneNodeId(appContext, CHANNEL_TIMEOUT_S, "sync") ?: return BatchSendOutcome.NoPhone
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
            copyFileToOutputWithTimeout(
                file = file,
                output = output,
                timeoutMs = CHANNEL_WRITE_TIMEOUT_MS,
                ioExecutor = streamIo,
                onTimeout = { closeChannelQuietly(channelClient, channel) },
            )
        } catch (error: Exception) {
            BatchSendOutcome.TransientFailure(error.message ?: error.javaClass.simpleName)
        } finally {
            closeChannelQuietly(channelClient, channel)
        }
    }

    @WorkerThread
    private fun closeChannelQuietly(channelClient: com.google.android.gms.wearable.ChannelClient, channel: com.google.android.gms.wearable.ChannelClient.Channel) {
        try {
            Tasks.await(channelClient.close(channel), CHANNEL_CLOSE_TIMEOUT_S, TimeUnit.SECONDS)
        // intentional-suppression: closing an already-closed Wear channel is best effort
        } catch (_: Exception) {
        }
    }
}
