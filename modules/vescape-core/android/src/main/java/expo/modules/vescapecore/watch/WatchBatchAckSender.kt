package expo.modules.vescapecore.watch

import android.content.Context
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.Wearable
import expo.modules.vescapecore.BuildConfig
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import expo.modules.vescapecore.telemetry.ExternalChunkIngest
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONException

private const val PENDING_ACKS_FILE = "pending-watch-batch-acks.json"
private const val MAX_PENDING_ACKS = 500
private const val ACK_SEND_TIMEOUT_S = 10L

internal class PendingBatchAckStore(
  private val file: File,
  private val maxEntries: Int = MAX_PENDING_ACKS,
  private val onError: (String, Throwable) -> Unit = { _, _ -> },
) {
  private val lock = Any()

  @WorkerThread
  fun put(ack: BatchAck) {
    synchronized(lock) {
      val map = readMapLocked()
      map.remove(ack.batchId)
      map[ack.batchId] = ack
      while (map.size > maxEntries) {
        val oldest = map.keys.firstOrNull() ?: break
        map.remove(oldest)
      }
      writeMapLocked(map)
    }
  }

  @WorkerThread
  fun remove(batchId: String) {
    synchronized(lock) {
      val map = readMapLocked()
      if (map.remove(batchId) != null) writeMapLocked(map)
    }
  }

  @WorkerThread
  fun all(): List<BatchAck> = synchronized(lock) { readMapLocked().values.toList() }

  private fun readMapLocked(): LinkedHashMap<String, BatchAck> {
    val result = LinkedHashMap<String, BatchAck>()
    val bytes = try {
      file.readBytes()
    } catch (_: FileNotFoundException) {
      // intentional-suppression: no pending ack file exists before the first deferred ack
      return result
    } catch (error: IOException) {
      onError("watch_pending_acks_read_failed", error)
      return result
    }
    val array = try {
      JSONArray(String(bytes, StandardCharsets.UTF_8))
    } catch (error: JSONException) {
      onError("watch_pending_acks_corrupt", error)
      return result
    }
    for (i in 0 until array.length()) {
      val item = array.optString(i, "")
      if (item.isEmpty()) continue
      val ack = try {
        StandaloneMessageCodec.decodeBatchAck(item.toByteArray(StandardCharsets.UTF_8))
      } catch (error: StandaloneWireException) {
        onError("watch_pending_ack_decode_failed", error)
        continue
      }
      result[ack.batchId] = ack
    }
    return result
  }

  private fun writeMapLocked(map: LinkedHashMap<String, BatchAck>) {
    try {
      if (map.isEmpty()) {
        if (file.exists() && !file.delete()) onError("watch_pending_acks_delete_failed", IOException("Could not delete $file"))
        return
      }
      val array = JSONArray()
      for (ack in map.values) {
        array.put(String(StandaloneMessageCodec.encodeBatchAck(ack), StandardCharsets.UTF_8))
      }
      file.parentFile?.mkdirs()
      val tmp = File(file.path + ".tmp")
      FileOutputStream(tmp).use { out ->
        out.write(array.toString().toByteArray(StandardCharsets.UTF_8))
        out.fd.sync()
      }
      if (!tmp.renameTo(file)) {
        if (file.exists() && !file.delete() || !tmp.renameTo(file)) {
          throw IOException("Could not replace $file")
        }
      }
    } catch (error: IOException) {
      onError("watch_pending_acks_write_failed", error)
    }
  }
}

internal class WatchBatchAckDelivery(
  private val store: PendingBatchAckStore,
  private val sendBytes: (nodeId: String?, path: String, payload: ByteArray) -> Boolean,
  private val onDeferred: (BatchAck) -> Unit = {},
) {
  private val mutex = Mutex()

  @WorkerThread
  suspend fun deliver(ack: BatchAck, preferredNodeId: String? = null): Boolean = mutex.withLock {
    store.put(ack)
    if (trySend(ack, preferredNodeId)) {
      store.remove(ack.batchId)
      true
    } else {
      onDeferred(ack)
      false
    }
  }

  @WorkerThread
  suspend fun flushPending(preferredNodeId: String? = null): Int = mutex.withLock {
    var delivered = 0
    for (ack in store.all()) {
      if (trySend(ack, preferredNodeId)) {
        store.remove(ack.batchId)
        delivered += 1
      } else {
        break
      }
    }
    delivered
  }

  private fun trySend(ack: BatchAck, preferredNodeId: String?): Boolean {
    val payload = StandaloneMessageCodec.encodeBatchAck(ack)
    return sendBytes(preferredNodeId, StandaloneWirePaths.BATCH_ACK_PATH, payload)
  }
}

/**
 * TODO(watchOS parity): watchOS batch ack delivery arrives with #843.
 */
internal object WatchBatchAckSender {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  @Volatile private var delivery: WatchBatchAckDelivery? = null

  @AnyThread
  fun install(context: Context) {
    val appContext = context.applicationContext
    ExternalChunkIngest.onAck = { ack -> send(appContext, ack) }
  }

  @AnyThread
  fun installIfUnset(context: Context) {
    if (ExternalChunkIngest.onAck == null) install(context)
  }

  @AnyThread
  fun send(context: Context, ack: BatchAck, preferredNodeId: String? = null) {
    val appContext = context.applicationContext
    scope.launch {
      try {
        delivery(appContext).deliver(ack, preferredNodeId)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        report(appContext, "watch_batch_ack_send_failed", error)
      }
    }
  }

  @AnyThread
  fun flushPending(context: Context, preferredNodeId: String? = null) {
    val appContext = context.applicationContext
    scope.launch {
      try {
        delivery(appContext).flushPending(preferredNodeId)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        report(appContext, "watch_batch_ack_flush_failed", error)
      }
    }
  }

  private fun delivery(appContext: Context): WatchBatchAckDelivery = delivery ?: synchronized(this) {
    delivery ?: WatchBatchAckDelivery(
      store = PendingBatchAckStore(
        file = File(appContext.noBackupFilesDir, PENDING_ACKS_FILE),
        onError = { op, error -> report(appContext, op, error) },
      ),
      sendBytes = { preferredNodeId, path, payload -> sendToWatch(appContext, preferredNodeId, path, payload) },
      onDeferred = { ack ->
        Log.d(VESC_SESSION_TAG, "Deferred batch ack ${ack.batchId} (${ack.status.wire})")
      },
    ).also { delivery = it }
  }

  @WorkerThread
  private fun sendToWatch(
    appContext: Context,
    preferredNodeId: String?,
    path: String,
    payload: ByteArray,
  ): Boolean {
    if (!WearableApi.available(appContext)) return false
    val messageClient = Wearable.getMessageClient(appContext)
    val targets = resolveTargetNodes(appContext, preferredNodeId)
    if (targets.isEmpty()) return false
    var delivered = false
    for (nodeId in targets) {
      try {
        Tasks.await(messageClient.sendMessage(nodeId, path, payload), ACK_SEND_TIMEOUT_S, TimeUnit.SECONDS)
        delivered = true
      } catch (error: Exception) {
        Log.w(VESC_SESSION_TAG, "Batch ack send to $nodeId failed: ${error.message}")
      }
    }
    return delivered
  }

  @WorkerThread
  private fun resolveTargetNodes(appContext: Context, preferredNodeId: String?): List<String> {
    if (!preferredNodeId.isNullOrBlank()) return listOf(preferredNodeId)
    val capable = try {
      Tasks.await(
        Wearable.getCapabilityClient(appContext).getCapability(WATCH_MIRROR_CAPABILITY, CapabilityClient.FILTER_REACHABLE),
        ACK_SEND_TIMEOUT_S,
        TimeUnit.SECONDS,
      ).nodes.map { it.id }
    } catch (error: Exception) {
      Log.w(VESC_SESSION_TAG, "Watch capability query for ack failed: ${error.message}")
      emptyList()
    }
    if (capable.isNotEmpty()) return capable
    if (!BuildConfig.DEBUG) return emptyList()
    return try {
      Tasks.await(Wearable.getNodeClient(appContext).connectedNodes, ACK_SEND_TIMEOUT_S, TimeUnit.SECONDS).map { it.id }
    } catch (error: Exception) {
      Log.w(VESC_SESSION_TAG, "Connected watch nodes query for ack failed: ${error.message}")
      emptyList()
    }
  }

  private fun report(appContext: Context, operation: String, error: Throwable) {
    Log.w(VESC_SESSION_TAG, "$operation: ${error.message}", error)
    DiagnosticReporter.get(appContext).capture(
      operation,
      mapOf("operation" to "watch", "message" to (error.message ?: error.javaClass.simpleName)),
    )
  }
}
