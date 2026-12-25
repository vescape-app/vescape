package expo.modules.vescapecore.watch

import android.content.Context
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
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
import org.json.JSONObject

private const val PENDING_ACKS_FILE = "pending-watch-batch-acks.json"
private const val MAX_PENDING_ACKS = 500
private const val ACK_SEND_TIMEOUT_S = 10L

internal data class PendingBatchAckEntry(
  val ack: BatchAck,
  val targetNodeId: String? = null,
)

internal fun shouldReplacePendingAck(existing: BatchAckStatus, incoming: BatchAckStatus): Boolean = when (existing) {
  BatchAckStatus.COMMITTED, BatchAckStatus.FENCED -> false
  BatchAckStatus.REJECTED -> incoming == BatchAckStatus.COMMITTED || incoming == BatchAckStatus.FENCED
  BatchAckStatus.BLOCKED -> incoming != BatchAckStatus.STAGED
  BatchAckStatus.STAGED -> true
}

internal fun isTerminalAckStatus(status: BatchAckStatus): Boolean =
  status == BatchAckStatus.COMMITTED || status == BatchAckStatus.FENCED || status == BatchAckStatus.REJECTED

private data class AckStoreState(
  val pending: LinkedHashMap<String, PendingBatchAckEntry>,
  val routes: LinkedHashMap<String, String>,
)

internal class PendingBatchAckStore(
  private val file: File,
  private val maxEntries: Int = MAX_PENDING_ACKS,
  private val onError: (String, Throwable) -> Unit = { _, _ -> },
) {
  private val lock = Any()

  @WorkerThread
  fun rememberRoute(batchId: String, nodeId: String) {
    if (batchId.isBlank() || nodeId.isBlank()) return
    synchronized(lock) {
      val state = readStateLocked()
      state.routes.remove(batchId)
      state.routes[batchId] = nodeId
      trimRoutesLocked(state.routes)
      val existing = state.pending[batchId]
      if (existing != null && existing.targetNodeId != nodeId) {
        state.pending[batchId] = existing.copy(targetNodeId = nodeId)
      }
      writeStateLocked(state)
    }
  }

  @WorkerThread
  fun routeFor(batchId: String): String? = synchronized(lock) {
    val state = readStateLocked()
    state.routes[batchId] ?: state.pending[batchId]?.targetNodeId
  }

  @WorkerThread
  fun put(ack: BatchAck, targetNodeId: String? = null): Boolean = synchronized(lock) {
    val state = readStateLocked()
    val existing = state.pending[ack.batchId]
    if (existing != null && !shouldReplacePendingAck(existing.ack.status, ack.status)) {
      val resolved = targetNodeId ?: existing.targetNodeId ?: state.routes[ack.batchId]
      if (resolved != null && existing.targetNodeId != resolved) {
        state.pending[ack.batchId] = existing.copy(targetNodeId = resolved)
        state.routes[ack.batchId] = resolved
        trimRoutesLocked(state.routes)
        writeStateLocked(state)
      }
      return false
    }
    val resolvedNode = targetNodeId ?: existing?.targetNodeId ?: state.routes[ack.batchId]
    if (resolvedNode != null) {
      state.routes.remove(ack.batchId)
      state.routes[ack.batchId] = resolvedNode
      trimRoutesLocked(state.routes)
    }
    state.pending.remove(ack.batchId)
    state.pending[ack.batchId] = PendingBatchAckEntry(ack = ack, targetNodeId = resolvedNode)
    while (state.pending.size > maxEntries) {
      val oldest = state.pending.keys.firstOrNull() ?: break
      state.pending.remove(oldest)
    }
    writeStateLocked(state)
    true
  }

  @WorkerThread
  fun remove(batchId: String, deliveredStatus: BatchAckStatus? = null) {
    synchronized(lock) {
      val state = readStateLocked()
      var changed = false
      val existing = state.pending[batchId]
      if (existing != null && (deliveredStatus == null || existing.ack.status == deliveredStatus)) {
        state.pending.remove(batchId)
        changed = true
      }
      if (deliveredStatus == null || isTerminalAckStatus(deliveredStatus)) {
        if (state.routes.remove(batchId) != null) changed = true
      }
      if (changed) writeStateLocked(state)
    }
  }

  @WorkerThread
  fun allEntries(): List<PendingBatchAckEntry> = synchronized(lock) { readStateLocked().pending.values.toList() }

  @WorkerThread
  fun all(): List<BatchAck> = synchronized(lock) { readStateLocked().pending.values.map { it.ack } }

  private fun trimRoutesLocked(routes: LinkedHashMap<String, String>) {
    while (routes.size > maxEntries) {
      val oldest = routes.keys.firstOrNull() ?: break
      routes.remove(oldest)
    }
  }

  private fun readStateLocked(): AckStoreState {
    val pending = LinkedHashMap<String, PendingBatchAckEntry>()
    val routes = LinkedHashMap<String, String>()
    val bytes = try {
      file.readBytes()
    } catch (_: FileNotFoundException) {
      // intentional-suppression: no pending ack file exists before the first deferred ack
      return AckStoreState(pending, routes)
    } catch (error: IOException) {
      onError("watch_pending_acks_read_failed", error)
      return AckStoreState(pending, routes)
    }
    val raw = String(bytes, StandardCharsets.UTF_8).trim()
    if (raw.isEmpty()) return AckStoreState(pending, routes)
    if (raw.startsWith("[")) {
      val array = try {
        JSONArray(raw)
      } catch (error: JSONException) {
        onError("watch_pending_acks_corrupt", error)
        return AckStoreState(pending, routes)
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
        pending[ack.batchId] = PendingBatchAckEntry(ack = ack, targetNodeId = null)
      }
      return AckStoreState(pending, routes)
    }
    val root = try {
      JSONObject(raw)
    } catch (error: JSONException) {
      onError("watch_pending_acks_corrupt", error)
      return AckStoreState(pending, routes)
    }
    val routesObj = root.optJSONObject("routes")
    if (routesObj != null) {
      val keys = routesObj.keys()
      while (keys.hasNext()) {
        val batchId = keys.next()
        val nodeId = routesObj.optString(batchId, "")
        if (batchId.isNotBlank() && nodeId.isNotBlank()) routes[batchId] = nodeId
      }
    }
    val array = root.optJSONArray("pending")
    if (array != null) {
      for (i in 0 until array.length()) {
        val obj = array.optJSONObject(i) ?: continue
        val ackJson = obj.optString("ack", "")
        if (ackJson.isEmpty()) continue
        val ack = try {
          StandaloneMessageCodec.decodeBatchAck(ackJson.toByteArray(StandardCharsets.UTF_8))
        } catch (error: StandaloneWireException) {
          onError("watch_pending_ack_decode_failed", error)
          continue
        }
        val targetNodeId = obj.optString("targetNodeId", "").takeIf { it.isNotBlank() }
        pending[ack.batchId] = PendingBatchAckEntry(ack = ack, targetNodeId = targetNodeId)
      }
    }
    return AckStoreState(pending, routes)
  }

  private fun writeStateLocked(state: AckStoreState) {
    try {
      if (state.pending.isEmpty() && state.routes.isEmpty()) {
        if (file.exists() && !file.delete()) onError("watch_pending_acks_delete_failed", IOException("Could not delete $file"))
        return
      }
      val pendingArray = JSONArray()
      for (entry in state.pending.values) {
        pendingArray.put(
          JSONObject().apply {
            put("ack", String(StandaloneMessageCodec.encodeBatchAck(entry.ack), StandardCharsets.UTF_8))
            entry.targetNodeId?.let { put("targetNodeId", it) }
          },
        )
      }
      val routesObj = JSONObject()
      for ((batchId, nodeId) in state.routes) {
        routesObj.put(batchId, nodeId)
      }
      val root = JSONObject()
        .put("pending", pendingArray)
        .put("routes", routesObj)
      file.parentFile?.mkdirs()
      val tmp = File(file.path + ".tmp")
      FileOutputStream(tmp).use { out ->
        out.write(root.toString().toByteArray(StandardCharsets.UTF_8))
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
  suspend fun rememberSourceNode(batchId: String, nodeId: String) = mutex.withLock {
    store.rememberRoute(batchId, nodeId)
  }

  @WorkerThread
  suspend fun deliver(ack: BatchAck, preferredNodeId: String? = null): Boolean = mutex.withLock {
    val accepted = store.put(ack, preferredNodeId)
    if (!accepted) return@withLock false
    val targetNodeId = preferredNodeId ?: store.routeFor(ack.batchId)
    if (trySend(ack, targetNodeId)) {
      store.remove(ack.batchId, deliveredStatus = ack.status)
      true
    } else {
      onDeferred(ack)
      false
    }
  }

  @WorkerThread
  suspend fun flushPending(connectedNodeId: String? = null): Int = mutex.withLock {
    var delivered = 0
    val failedNodes = HashSet<String>()
    var failedBroadcast = false
    for (entry in store.allEntries()) {
      if (connectedNodeId != null && entry.targetNodeId != null && entry.targetNodeId != connectedNodeId) {
        continue
      }
      val target = entry.targetNodeId ?: connectedNodeId
      if (target != null && target in failedNodes) continue
      if (target == null && failedBroadcast) continue
      if (trySend(entry.ack, target)) {
        store.remove(entry.ack.batchId, deliveredStatus = entry.ack.status)
        delivered += 1
      } else {
        if (target != null) failedNodes.add(target) else failedBroadcast = true
      }
    }
    delivered
  }

  private fun trySend(ack: BatchAck, targetNodeId: String?): Boolean {
    val payload = StandaloneMessageCodec.encodeBatchAck(ack)
    return sendBytes(targetNodeId, StandaloneWirePaths.BATCH_ACK_PATH, payload)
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

  @WorkerThread
  suspend fun rememberSourceNode(context: Context, batchId: String, nodeId: String) {
    val appContext = context.applicationContext
    delivery(appContext).rememberSourceNode(batchId, nodeId)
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
      sendBytes = { targetNodeId, path, payload -> sendToWatch(appContext, targetNodeId, path, payload) },
      onDeferred = { ack ->
        Log.d(VESC_SESSION_TAG, "Deferred batch ack ${ack.batchId} (${ack.status.wire})")
      },
    ).also { delivery = it }
  }

  @WorkerThread
  private fun sendToWatch(
    appContext: Context,
    targetNodeId: String?,
    path: String,
    payload: ByteArray,
  ): Boolean {
    if (!WearableApi.available(appContext)) return false
    val messageClient = Wearable.getMessageClient(appContext)
    val targets = resolveTargetNodes(appContext, targetNodeId)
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
  private fun resolveTargetNodes(appContext: Context, targetNodeId: String?): List<String> {
    if (!targetNodeId.isNullOrBlank()) return listOf(targetNodeId)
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
