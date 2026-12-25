package app.vescape.wear

import android.content.Context
import android.os.SystemClock
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.ClockPong
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Wearable
import java.io.File
import java.io.IOException
import java.io.OutputStream
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicLong

private const val CHANNEL_TIMEOUT_S = 20L
private const val CHANNEL_STALL_TIMEOUT_MS = 60_000L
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
internal fun copyFileUntilStalled(
    file: File,
    output: OutputStream,
    stallTimeoutMs: Long,
    ioExecutor: ExecutorService,
    onStalled: () -> Unit,
): BatchSendOutcome {
    val copiedBytes = AtomicLong()
    val copy = ioExecutor.submit {
        output.use { out ->
            file.inputStream().use { input ->
                val buffer = ByteArray(STREAM_BUFFER_BYTES)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    out.write(buffer, 0, read)
                    copiedBytes.addAndGet(read.toLong())
                }
            }
            out.flush()
        }
    }
    return try {
        if (awaitWhileProgressing(copy, copiedBytes, stallTimeoutMs)) return BatchSendOutcome.Sent
        onStalled()
        try {
            output.close()
        // intentional-suppression: aborting a stalled channel output stream is best effort
        } catch (_: IOException) {
        }
        copy.cancel(true)
        BatchSendOutcome.TransientFailure("channel write stalled")
    } catch (error: ExecutionException) {
        val cause = error.cause ?: error
        BatchSendOutcome.TransientFailure(cause.message ?: cause.javaClass.simpleName)
    } catch (error: InterruptedException) {
        Thread.currentThread().interrupt()
        copy.cancel(true)
        BatchSendOutcome.TransientFailure("channel write interrupted")
    }
}

@WorkerThread
private fun awaitWhileProgressing(copy: Future<*>, copiedBytes: AtomicLong, stallTimeoutMs: Long): Boolean {
    var seenBytes = 0L
    while (true) {
        try {
            copy.get(stallTimeoutMs, TimeUnit.MILLISECONDS)
            return true
        // intentional-suppression: a timeout only means the copy is still running, progress decides below
        } catch (_: TimeoutException) {
        }
        val nowBytes = copiedBytes.get()
        if (nowBytes == seenBytes) return false
        seenBytes = nowBytes
    }
}

internal class ReceiverClose {
    private val closed = CompletableFuture<BatchSendOutcome>()

    @AnyThread
    fun onChannelClosed(closeReason: Int) {
        closed.complete(
            if (closeReason == ChannelClient.ChannelCallback.CLOSE_REASON_REMOTE_CLOSE) BatchSendOutcome.Sent
            else BatchSendOutcome.TransientFailure("channel closed before the phone finished ($closeReason)"),
        )
    }

    @WorkerThread
    fun await(timeoutMs: Long): BatchSendOutcome = try {
        closed.get(timeoutMs, TimeUnit.MILLISECONDS)
    // intentional-suppression: the timeout is reported as a failed send, which is retried
    } catch (_: TimeoutException) {
        BatchSendOutcome.TransientFailure("phone did not finish reading")
    } catch (error: InterruptedException) {
        Thread.currentThread().interrupt()
        BatchSendOutcome.TransientFailure("channel wait interrupted")
    }
}

@WorkerThread
internal class StandaloneTransferController(
    private val store: StandaloneBatchStore,
    private val sendFile: (file: File) -> BatchSendOutcome,
    private val elapsedNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val wallNowMs: () -> Long = System::currentTimeMillis,
    private val stagedResendIntervalMs: Long = STAGED_RESEND_INTERVAL_MS,
    private val onDiagnostic: (String, Boolean) -> Unit = { _, _ -> },
) {
    private class Cooldown(val failures: Int, val untilElapsedMs: Long)

    private var phoneAway: Cooldown? = null
    private val failedSends = HashMap<String, Cooldown>()
    private val lastSentElapsedMs = HashMap<String, Long>()

    fun resetBackoff(batchId: String? = null) {
        phoneAway = null
        if (batchId != null) {
            lastSentElapsedMs.remove(batchId)
            failedSends.remove(batchId)
        } else {
            lastSentElapsedMs.clear()
            failedSends.clear()
        }
    }

    fun drainPending(force: Boolean = false): Long? {
        if (!force) phoneAway?.remainingMs()?.let { return it }
        val queued = store.pendingBatches() + store.stagedBatches()
        val queuedIds = queued.mapTo(HashSet()) { it.batchId }
        lastSentElapsedMs.keys.retainAll(queuedIds)
        failedSends.keys.retainAll(queuedIds)
        var nextDelayMs: Long? = null
        for (record in queued) {
            val delayMs = waitBeforeSendMs(record, force) ?: when (val step = sendRecord(record)) {
                is SendStep.RetryIn -> step.delayMs
                is SendStep.PhoneAway -> return minOf(nextDelayMs ?: step.delayMs, step.delayMs)
                SendStep.Dropped -> continue
            }
            nextDelayMs = minOf(nextDelayMs ?: delayMs, delayMs)
        }
        return nextDelayMs
    }

    private sealed interface SendStep {
        data class RetryIn(val delayMs: Long) : SendStep
        data class PhoneAway(val delayMs: Long) : SendStep
        data object Dropped : SendStep
    }

    private fun waitBeforeSendMs(record: QueuedBatchRecord, force: Boolean): Long? {
        val staged = record.state == QueuedBatchState.STAGED
        val sinceSentMs = lastSentElapsedMs[record.batchId]?.let { elapsedNowMs() - it }
        val stagedAgeMs = wallNowMs() - maxOf(record.lastAckAtMs ?: 0L, record.lastAttemptAtMs ?: 0L, record.createdAtMs)
        return listOfNotNull(
            if (staged && stagedAgeMs >= 0L) stagedResendIntervalMs - stagedAgeMs else null,
            if (staged && sinceSentMs != null) stagedResendIntervalMs - sinceSentMs else null,
            if (!staged && !force && sinceSentMs != null) batchRetryDelayMs(record.attempts) - sinceSentMs else null,
            if (!force) failedSends[record.batchId]?.remainingMs() else null,
        ).maxOrNull()?.takeIf { it > 0L }
    }

    private fun sendRecord(record: QueuedBatchRecord): SendStep {
        val batchId = record.batchId
        val file = store.batchFile(batchId)
        if (!file.exists()) {
            store.markLocalCorrupt(batchId, "Local batch file missing")
            return SendStep.Dropped
        }
        if (record.attempts > 0 && !store.verifyQueuedBatch(batchId)) return SendStep.Dropped
        return when (val outcome = sendFile(file)) {
            BatchSendOutcome.Sent -> {
                phoneAway = null
                failedSends.remove(batchId)
                lastSentElapsedMs[batchId] = elapsedNowMs()
                val attempts = store.recordAttempt(batchId)
                SendStep.RetryIn(
                    if (record.state == QueuedBatchState.STAGED) stagedResendIntervalMs else batchRetryDelayMs(attempts),
                )
            }
            BatchSendOutcome.NoPhone -> {
                val cooldown = nextCooldown(phoneAway)
                phoneAway = cooldown
                SendStep.PhoneAway(cooldown.untilElapsedMs - elapsedNowMs())
            }
            is BatchSendOutcome.TransientFailure -> {
                onDiagnostic("batch ${batchId.take(8)} send failed: ${outcome.reason}", true)
                val cooldown = nextCooldown(failedSends[batchId])
                failedSends[batchId] = cooldown
                SendStep.RetryIn(cooldown.untilElapsedMs - elapsedNowMs())
            }
            is BatchSendOutcome.UnreadableFile -> {
                store.markLocalCorrupt(batchId, outcome.reason)
                SendStep.Dropped
            }
        }
    }

    private fun nextCooldown(previous: Cooldown?): Cooldown {
        val failures = (previous?.failures ?: 0) + 1
        return Cooldown(failures, elapsedNowMs() + batchRetryDelayMs(failures))
    }

    private fun Cooldown.remainingMs(): Long? = (untilElapsedMs - elapsedNowMs()).takeIf { it > 0L }
}

/**
 * TODO(watchOS parity): watchOS file transfer and sync runtime arrive with #843.
 */
internal object StandaloneSyncRuntime {
    private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "vescape-wear-sync") }
    private val streamIo = Executors.newCachedThreadPool { Thread(it, "vescape-wear-stream").apply { isDaemon = true } }
    @Volatile private var storeInstance: StandaloneBatchStore? = null
    @Volatile private var controllerInstance: StandaloneTransferController? = null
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
            publishSnapshot(store(appContext).snapshot())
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
            controller(appContext).resetBackoff()
            drainLocked(appContext, force = true)
        }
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
            publishSnapshot(store(appContext).applyAck(ack))
            drainLocked(appContext, force = false)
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
            publishSnapshot(store(appContext).retryBatch(batchId))
            controller(appContext).resetBackoff(batchId)
            drainLocked(appContext, force = true)
        }
    }

    @AnyThread
    fun discardBatch(context: Context, batchId: String) {
        val appContext = context.applicationContext
        worker.execute {
            publishSnapshot(store(appContext).discardBatch(batchId))
            drainLocked(appContext, force = false)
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
        WatchDiagnostics.post { StandaloneQueueState.snapshot.value = snapshot }
    }

    @WorkerThread
    fun onRecorderQueueChanged(context: Context, snapshot: StandaloneQueueSnapshot) {
        publishSnapshot(snapshot)
        StandaloneSyncJob.reconcile(context.applicationContext, store(context).needsBackgroundSync())
    }

    @AnyThread
    fun syncInBackground(context: Context, onDone: () -> Unit) {
        val appContext = context.applicationContext
        worker.execute {
            try {
                drainLocked(appContext, force = false)
            } finally {
                onDone()
            }
        }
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
        val delayMs = try {
            drainOnce(appContext, force)
        } catch (error: RuntimeException) {
            WatchDiagnostics.post { recordStandaloneFailure("ride sync", error) }
            RETRY_BACKOFF_MS.last()
        }
        if (delayMs != null) {
            retryFuture = worker.schedule(
                { drainLocked(appContext, force = false) },
                delayMs,
                TimeUnit.MILLISECONDS,
            )
        }
    }

    @WorkerThread
    private fun drainOnce(appContext: Context, force: Boolean): Long? {
        val store = store(appContext)
        store.recoverPartials()
        StandaloneSyncJob.reconcile(appContext, store.needsBackgroundSync())
        val sendDelayMs = controller(appContext).drainPending(force)
        val pruneDelayMs = store.pruneExpiredCarryover()
        publishSnapshot(store.snapshot())
        StandaloneSyncJob.reconcile(appContext, store.needsBackgroundSync())
        return listOfNotNull(sendDelayMs, pruneDelayMs).minOrNull()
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
        val receiver = ReceiverClose()
        val callback = object : ChannelClient.ChannelCallback() {
            override fun onChannelClosed(channel: ChannelClient.Channel, closeReason: Int, appSpecificErrorCode: Int) =
                receiver.onChannelClosed(closeReason)
        }
        return try {
            Tasks.await(channelClient.registerChannelCallback(channel, callback), CHANNEL_TIMEOUT_S, TimeUnit.SECONDS)
            val output = Tasks.await(
                channelClient.getOutputStream(channel),
                CHANNEL_TIMEOUT_S,
                TimeUnit.SECONDS,
            )
            val copied = copyFileUntilStalled(
                file = file,
                output = output,
                stallTimeoutMs = CHANNEL_STALL_TIMEOUT_MS,
                ioExecutor = streamIo,
                onStalled = { closeChannelQuietly(channelClient, channel) },
            )
            if (copied == BatchSendOutcome.Sent) receiver.await(CHANNEL_STALL_TIMEOUT_MS) else copied
        } catch (error: Exception) {
            BatchSendOutcome.TransientFailure(error.message ?: error.javaClass.simpleName)
        } finally {
            channelClient.unregisterChannelCallback(channel, callback)
            closeChannelQuietly(channelClient, channel)
        }
    }

    @WorkerThread
    private fun closeChannelQuietly(channelClient: ChannelClient, channel: ChannelClient.Channel) {
        try {
            Tasks.await(channelClient.close(channel), CHANNEL_CLOSE_TIMEOUT_S, TimeUnit.SECONDS)
        // intentional-suppression: closing an already-closed Wear channel is best effort
        } catch (_: Exception) {
        }
    }
}
