package app.vescape.wear

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.StandaloneWirePaths
import app.vescape.core.standalone.TakeoverComplete
import app.vescape.core.standalone.WatchSessionStatus
import app.vescape.core.standalone.YieldRequest
import app.vescape.core.standalone.YieldedReply
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable
import expo.modules.vescapecore.runtime.HandlerScheduler
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

private const val HANDOVER_PREFS = "standalone-handover"
private const val KEY_LAST_STATUS = "lastStatus"
private const val KEY_LAST_REPLY = "lastReply"
private const val KEY_LAST_REPLY_ELAPSED_MS = "lastReplyElapsedMs"
private const val SEND_TIMEOUT_S = 5L

@MainThread
private class PrefsHandoverStore(private val prefs: SharedPreferences) : StandaloneHandoverStore {
    override var lastStatus: WatchSessionStatus? = read(KEY_LAST_STATUS, StandaloneMessageCodec::decodeWatchSessionStatus)
        set(value) {
            field = value
            write(KEY_LAST_STATUS, value?.let(StandaloneMessageCodec::encodeWatchSessionStatus))
        }

    override var lastReply: SentReply? = read(KEY_LAST_REPLY, StandaloneMessageCodec::decodeYieldedReply)
        ?.let { SentReply(it, prefs.getLong(KEY_LAST_REPLY_ELAPSED_MS, Long.MAX_VALUE)) }
        set(value) {
            field = value
            write(KEY_LAST_REPLY, value?.reply?.let(StandaloneMessageCodec::encodeYieldedReply)) {
                putLong(KEY_LAST_REPLY_ELAPSED_MS, value?.sentElapsedMs ?: Long.MAX_VALUE)
            }
        }

    private fun <T> read(key: String, decode: (ByteArray) -> T): T? {
        val stored = prefs.getString(key, null) ?: return null
        return try {
            decode(stored.toByteArray())
        } catch (error: StandaloneWireException) {
            WatchDiagnostics.recordStandalone("stored $key unreadable: ${error.message}", warn = true)
            null
        }
    }

    private fun write(key: String, value: ByteArray?, also: SharedPreferences.Editor.() -> Unit = {}) =
        prefs.edit().putString(key, value?.let(::String)).apply(also).apply()
}

/**
 * TODO(watchOS parity): the watchOS session status and yield arrive with #844.
 */
internal object StandaloneHandoverRuntime {
    private val handler = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "vescape-wear-handover") }
    private val replyWorker = Executors.newSingleThreadExecutor { Thread(it, "vescape-wear-yield-reply") }
    private var instance: StandaloneHandover? = null

    @MainThread
    fun get(context: Context): StandaloneHandover = instance ?: create(context.applicationContext).also {
        instance = it
        it.closeStale()
    }

    @AnyThread
    fun onStatusRequest(context: Context) = onMain(context) { it.statusRequested() }

    @AnyThread
    fun onYieldRequest(context: Context, nodeId: String, request: YieldRequest) =
        onMain(context) { it.yieldRequested(nodeId, request) }

    @AnyThread
    fun onTakeoverComplete(context: Context, message: TakeoverComplete) = onMain(context) { it.takeoverCompleted(message) }

    private fun onMain(context: Context, block: (StandaloneHandover) -> Unit) {
        val appContext = context.applicationContext
        handler.post { block(get(appContext)) }
    }

    @MainThread
    private fun create(appContext: Context) = StandaloneHandover(
        scheduler = HandlerScheduler(handler),
        nowMs = System::currentTimeMillis,
        elapsedNowMs = SystemClock::elapsedRealtime,
        newSessionId = { UUID.randomUUID().toString() },
        store = PrefsHandoverStore(appContext.getSharedPreferences(HANDOVER_PREFS, Context.MODE_PRIVATE)),
        host = Host(appContext),
    )

    @MainThread
    private class Host(private val appContext: Context) : StandaloneHandoverHost {
        override fun publish(status: WatchSessionStatus) {
            sendLive(status)
            val payload = StandaloneMessageCodec.encodeWatchSessionStatus(status)
            worker.execute { store(payload) }
        }

        override fun sendLive(status: WatchSessionStatus) {
            val payload = StandaloneMessageCodec.encodeWatchSessionStatus(status)
            worker.execute {
                resolvePhoneNodeId(appContext, SEND_TIMEOUT_S, "session status")
                    ?.let { send(it, StandaloneWirePaths.SESSION_PATH, payload) }
            }
        }

        override fun reply(nodeId: String, reply: YieldedReply) {
            val payload = StandaloneMessageCodec.encodeYieldedReply(reply)
            replyWorker.execute { send(nodeId, StandaloneWirePaths.YIELDED_PATH, payload) }
        }

        override fun cancelPendingConnect(boardId: String) = StandaloneRideService.cancelPendingConnect(boardId)

        override fun stopRide(onFinished: (StandaloneFinishSummary?) -> Unit) =
            StandaloneRideService.stopRide(endMarker = null, onFinished = onFinished)

        override fun syncedClockOffsetMs(): Long? = StandaloneClockSync.syncedOffsetMs(appContext)

        override fun showNotice(notice: StandaloneNotice?) {
            StandaloneRideState.notice.value = notice
        }

        override fun showFailure(failure: String) {
            StandaloneRideState.failure.value = failure
        }

        @WorkerThread
        private fun store(payload: ByteArray) {
            val item = PutDataMapRequest.create(StandaloneWirePaths.SESSION_PATH).apply {
                dataMap.putByteArray(StandaloneWirePaths.CONFIG_DATA_KEY, payload)
            }.asPutDataRequest().setUrgent()
            attempt("session status store") { Tasks.await(Wearable.getDataClient(appContext).putDataItem(item), SEND_TIMEOUT_S, TimeUnit.SECONDS) }
        }

        @WorkerThread
        private fun send(nodeId: String, path: String, payload: ByteArray) = attempt("send $path") {
            Tasks.await(Wearable.getMessageClient(appContext).sendMessage(nodeId, path, payload), SEND_TIMEOUT_S, TimeUnit.SECONDS)
        }

        @WorkerThread
        private fun attempt(operation: String, block: () -> Unit) {
            try {
                block()
            } catch (error: Exception) {
                WatchDiagnostics.post { recordStandalone("$operation failed: ${error.message}", warn = true) }
            }
        }
    }
}
