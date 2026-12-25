package expo.modules.vescapecore.watch

import android.content.Context
import android.net.Uri
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch

private const val SEND_TIMEOUT_S = 5L

/** @parity /modules/vescape-core/ios/watch/WatchSessionMessages.swift */
internal object WatchSessionMessages {
  @OptIn(ExperimentalCoroutinesApi::class)
  private val lane = Dispatchers.IO.limitedParallelism(1)

  @AnyThread
  fun send(context: Context, nodeId: String, path: String, payload: ByteArray, onNotSent: () -> Unit = {}) {
    val appContext = context.applicationContext
    BoardSessionHost.appDataScope.launch(lane) {
      if (!WearableApi.sendMessage(appContext, nodeId, path, payload, SEND_TIMEOUT_S)) BoardSessionHost.onMain(onNotSent)
    }
  }

  @AnyThread
  fun replayStored(context: Context) {
    val appContext = context.applicationContext
    BoardSessionHost.appDataScope.launch(lane) {
      if (!WearableApi.available(appContext)) return@launch
      try {
        val uri = Uri.Builder().scheme("wear").authority("*").path(StandaloneWirePaths.SESSION_PATH).build()
        val items = Tasks.await(Wearable.getDataClient(appContext).getDataItems(uri))
        try {
          items.forEach { onStored(appContext, it) }
        } finally {
          items.release()
        }
      } catch (error: CancellationException) {
        throw error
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
