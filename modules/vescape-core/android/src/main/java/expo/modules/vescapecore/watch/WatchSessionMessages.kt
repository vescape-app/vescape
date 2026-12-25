package expo.modules.vescapecore.watch

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.VisibleForTesting
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.StandaloneWirePaths
import app.vescape.core.standalone.YIELD_RESEND_MS
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch

internal const val SESSION_SEND_TIMEOUT_MS = YIELD_RESEND_MS - 1_000
private const val STORED_READ_TIMEOUT_MS = 10_000L

internal class WatchSessionQueue(private val scope: CoroutineScope) {
  @OptIn(ExperimentalCoroutinesApi::class)
  private val sendLane = Dispatchers.IO.limitedParallelism(1)

  @AnyThread
  fun send(onNotSent: () -> Unit, send: () -> WearSend) {
    scope.launch(sendLane) {
      if (send() == WearSend.NOT_SENT) BoardSessionHost.onMain(onNotSent)
    }
  }

  @AnyThread
  fun read(readStored: () -> Unit) {
    scope.launch(Dispatchers.IO) { readStored() }
  }
}

internal typealias WatchMessageSend = (context: Context, nodeId: String, path: String, payload: ByteArray) -> WearSend

/** @parity /modules/vescape-core/ios/watch/WatchSessionMessages.swift */
internal object WatchSessionMessages {
  private val queue = WatchSessionQueue(BoardSessionHost.appDataScope)

  @Volatile
  @VisibleForTesting
  internal var deliver: WatchMessageSend = ::sendOverWear

  internal fun sendOverWear(context: Context, nodeId: String, path: String, payload: ByteArray): WearSend =
    WearableApi.sendMessage(context, nodeId, path, payload, SESSION_SEND_TIMEOUT_MS)

  @AnyThread
  fun send(context: Context, nodeId: String, path: String, payload: ByteArray, onNotSent: () -> Unit = {}) {
    val appContext = context.applicationContext
    queue.send(onNotSent) { deliver(appContext, nodeId, path, payload) }
  }

  @AnyThread
  fun replayStored(context: Context) {
    val appContext = context.applicationContext
    queue.read {
      try {
        if (!WearableApi.available(appContext, STORED_READ_TIMEOUT_MS)) return@read
        val uri = Uri.Builder().scheme("wear").authority("*").path(StandaloneWirePaths.SESSION_PATH).build()
        val items = Tasks.await(
          Wearable.getDataClient(appContext).getDataItems(uri),
          STORED_READ_TIMEOUT_MS,
          TimeUnit.MILLISECONDS,
        )
        try {
          items.forEach { onStored(appContext, it) }
        } finally {
          items.release()
        }
      } catch (error: Exception) {
        Log.w(VESC_SESSION_TAG, "Stored watch session read failed: ${error.message}")
      }
    }
  }

  @WorkerThread
  fun onStored(context: Context, item: DataItem) {
    val nodeId = item.uri.host ?: return
    val payload = DataMapItem.fromDataItem(item).dataMap.getByteArray(StandaloneWirePaths.CONFIG_DATA_KEY) ?: return
    onStatus(context, nodeId, payload, live = false)
  }

  @WorkerThread
  fun onStatus(context: Context, nodeId: String, payload: ByteArray, live: Boolean) = decoding(context, "session") {
    BoardConnects.get(context).watchStatus(nodeId, StandaloneMessageCodec.decodeWatchSessionStatus(payload), live)
  }

  @WorkerThread
  fun onYielded(context: Context, nodeId: String, payload: ByteArray) = decoding(context, "yielded") {
    BoardConnects.get(context).watchYielded(nodeId, StandaloneMessageCodec.decodeYieldedReply(payload))
  }

  private fun decoding(context: Context, message: String, handle: () -> Unit) {
    try {
      handle()
    } catch (error: StandaloneWireException) {
      Log.w(VESC_SESSION_TAG, "Watch $message message is invalid: ${error.message}")
      DiagnosticReporter.get(context).capture(
        "watch_session_message_invalid",
        mapOf("operation" to "watch", "message" to "$message: ${error.message}"),
      )
    }
  }
}
