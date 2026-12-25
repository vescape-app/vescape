package expo.modules.vescapecore.watch

import android.content.Context
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.StandaloneRideBatch
import app.vescape.core.standalone.StandaloneRideBatchCodec
import app.vescape.core.standalone.StandaloneWireException
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Wearable
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import expo.modules.vescapecore.sync.SyncCoordinator
import expo.modules.vescapecore.telemetry.ExternalChunkIngest
import expo.modules.vescapecore.telemetry.MaintenanceRunner
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.InputStream
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

internal const val MAX_INCOMING_WATCH_BATCH_BYTES = 16L * 1024L * 1024L
private const val INCOMING_DIR = "incoming-watch-batches"
private const val CHANNEL_IO_TIMEOUT_S = 30L
private const val CHANNEL_STALL_TIMEOUT_MS = 90_000L
private const val CHANNEL_CLOSE_TIMEOUT_S = 5L
private const val COPY_BUFFER_BYTES = 16 * 1024
private const val PREFIX_INSPECT_BYTES = 64 * 1024
private val BATCH_ID_JSON_REGEX = Regex(""""batchId"\s*:\s*"((?:[^"\\]|\\.)+)"""")

internal sealed interface WatchBatchReceiveOutcome {
  data class Ack(val ack: BatchAck) : WatchBatchReceiveOutcome
  data class Failed(val reason: String, val error: Throwable? = null) : WatchBatchReceiveOutcome
}

@WorkerThread
internal fun sweepIncomingWatchBatchDir(dir: File, activeFileNames: Set<String> = emptySet()): Int {
  val files = dir.listFiles() ?: return 0
  var deleted = 0
  for (file in files) {
    if (!file.isFile || file.name in activeFileNames) continue
    if (file.delete()) {
      deleted += 1
    } else if (file.exists()) {
      Log.w(VESC_SESSION_TAG, "Could not sweep temp watch batch file ${file.name}")
    }
  }
  return deleted
}

@WorkerThread
internal suspend fun receiveWatchBatchStream(
  tempDir: File,
  openStream: () -> InputStream,
  takeTicket: suspend () -> String,
  ingest: suspend (ticket: String, batch: StandaloneRideBatch) -> BatchAck,
  maxBytes: Long = MAX_INCOMING_WATCH_BATCH_BYTES,
  onBatchDecoded: (suspend (batchId: String) -> Unit)? = null,
  activeFileNames: MutableSet<String>? = null,
  onBytesRead: (Int) -> Unit = {},
): WatchBatchReceiveOutcome {
  val ticket = try {
    takeTicket()
  } catch (error: CancellationException) {
    throw error
  } catch (error: Exception) {
    return WatchBatchReceiveOutcome.Failed("ticket_unavailable", error)
  }
  tempDir.mkdirs()
  val tempFile = File(tempDir, "batch-${UUID.randomUUID()}.tmp")
  activeFileNames?.add(tempFile.name)
  try {
    val totalBytes = copyBounded(openStream, tempFile, maxBytes, onBytesRead)
    if (totalBytes == null) {
      val batchId = extractBatchIdFromPrefix(tempFile)
      return if (batchId != null) {
        WatchBatchReceiveOutcome.Ack(
          BatchAck(
            batchId = batchId,
            status = BatchAckStatus.REJECTED,
            reason = "Batch exceeds size limit",
          ),
        )
      } else {
        WatchBatchReceiveOutcome.Failed("batch_too_large")
      }
    }
    if (totalBytes <= 0L) return WatchBatchReceiveOutcome.Failed("empty_batch")
    val bytes = tempFile.readBytes()
    val batch = try {
      StandaloneRideBatchCodec.decode(bytes)
    } catch (error: StandaloneWireException) {
      val batchId = parsedBatchId(bytes)
      return if (batchId != null) {
        WatchBatchReceiveOutcome.Ack(
          BatchAck(
            batchId = batchId,
            status = BatchAckStatus.REJECTED,
            reason = error.message ?: "malformed batch",
          ),
        )
      } else {
        WatchBatchReceiveOutcome.Failed("malformed_batch", error)
      }
    }
    onBatchDecoded?.invoke(batch.batchId)
    return try {
      WatchBatchReceiveOutcome.Ack(ingest(ticket, batch))
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      WatchBatchReceiveOutcome.Failed("ingest_failed", error)
    }
  } catch (error: CancellationException) {
    throw error
  } catch (error: Exception) {
    return WatchBatchReceiveOutcome.Failed("stream_failed", error)
  } finally {
    if (tempFile.exists() && !tempFile.delete()) {
      Log.w(VESC_SESSION_TAG, "Could not delete temp watch batch file ${tempFile.name}")
    }
    activeFileNames?.remove(tempFile.name)
  }
}

private fun copyBounded(
  openStream: () -> InputStream,
  target: File,
  maxBytes: Long,
  onBytesRead: (Int) -> Unit,
): Long? {
  var total = 0L
  val buffer = ByteArray(COPY_BUFFER_BYTES)
  openStream().use { input ->
    FileOutputStream(target).use { output ->
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        onBytesRead(read)
        val previous = total
        total += read
        if (total > maxBytes) {
          val remaining = (maxBytes - previous).toInt().coerceAtLeast(0)
          if (remaining > 0) output.write(buffer, 0, remaining)
          output.flush()
          return null
        }
        output.write(buffer, 0, read)
      }
      output.flush()
    }
  }
  return total
}

internal suspend fun awaitStall(stallTimeoutMs: Long, progress: () -> Long) {
  var seen = progress()
  while (true) {
    delay(stallTimeoutMs)
    val now = progress()
    if (now == seen) return
    seen = now
  }
}

private fun extractBatchIdFromPrefix(file: File): String? {
  val size = file.length().coerceAtMost(PREFIX_INSPECT_BYTES.toLong()).toInt()
  if (size <= 0) return null
  val bytes = ByteArray(size)
  val read = try {
    FileInputStream(file).use { input ->
      var offset = 0
      while (offset < size) {
        val n = input.read(bytes, offset, size - offset)
        if (n <= 0) break
        offset += n
      }
      offset
    }
  } catch (error: Exception) {
    Log.w(VESC_SESSION_TAG, "Could not inspect oversized batch prefix: ${error.message}")
    return null
  }
  return scanBatchId(if (read == size) bytes else bytes.copyOf(read))
}

private fun parsedBatchId(bytes: ByteArray): String? = try {
  JSONObject(String(bytes, StandardCharsets.UTF_8)).optString("batchId", "").takeIf { it.isNotBlank() }
} catch (_: JSONException) {
  // intentional-suppression: a truncated stream has no trusted batchId, the caller reports it as retryable
  null
}

private fun scanBatchId(bytes: ByteArray): String? {
  val match = BATCH_ID_JSON_REGEX.find(String(bytes, StandardCharsets.UTF_8)) ?: return null
  val literal = match.groupValues[1]
  return try {
    JSONObject("""{"id":"$literal"}""").optString("id", "").takeIf { it.isNotBlank() }
  } catch (_: JSONException) {
    // intentional-suppression: invalid escape sequence in regex-matched batchId cannot be unescaped
    null
  }
}

/**
 * TODO(watchOS parity): watchOS file transfer receive arrives with #843.
 */
internal object WatchBatchReceiver {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private val activeTempFiles = ConcurrentHashMap.newKeySet<String>()

  @AnyThread
  fun sweepIncomingTempFiles(context: Context) {
    val appContext = context.applicationContext
    scope.launch {
      try {
        sweepIncomingWatchBatchDir(File(appContext.noBackupFilesDir, INCOMING_DIR), activeTempFiles)
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        Log.w(VESC_SESSION_TAG, "Watch temp batch sweep failed: ${error.message}", error)
      }
    }
  }

  @AnyThread
  fun receive(context: Context, channel: ChannelClient.Channel) {
    val appContext = context.applicationContext
    val channelClient = Wearable.getChannelClient(appContext)
    val nodeId = channel.nodeId
    scope.launch {
      val receivedBytes = AtomicLong()
      val watchdog = launch {
        awaitStall(CHANNEL_STALL_TIMEOUT_MS, receivedBytes::get)
        closeChannelQuietly(channelClient, channel)
      }
      try {
        val outcome = receiveWatchBatchStream(
          tempDir = File(appContext.noBackupFilesDir, INCOMING_DIR),
          openStream = {
            Tasks.await(channelClient.getInputStream(channel), CHANNEL_IO_TIMEOUT_S, TimeUnit.SECONDS)
          },
          takeTicket = { ExternalChunkIngest.transferTicket(appContext) },
          ingest = { ticket, batch -> ExternalChunkIngest.ingest(appContext, ticket, batch) },
          onBatchDecoded = { batchId -> WatchBatchAckSender.rememberSourceNode(appContext, batchId, nodeId) },
          activeFileNames = activeTempFiles,
          onBytesRead = { receivedBytes.addAndGet(it.toLong()) },
        )
        when (outcome) {
          is WatchBatchReceiveOutcome.Ack -> {
            WatchBatchAckSender.send(appContext, outcome.ack, preferredNodeId = nodeId)
            if (outcome.ack.status == BatchAckStatus.COMMITTED) {
              MaintenanceRunner.start(appContext)
              SyncCoordinator.get(appContext).start()
            }
          }
          is WatchBatchReceiveOutcome.Failed -> {
            Log.w(VESC_SESSION_TAG, "Watch batch receive failed (${outcome.reason})", outcome.error)
            DiagnosticReporter.get(appContext).capture(
              "watch_batch_receive_failed",
              mapOf(
                "operation" to "watch",
                "reason" to outcome.reason,
                "message" to (outcome.error?.message ?: outcome.reason),
              ),
            )
          }
        }
      } catch (error: CancellationException) {
        throw error
      } catch (error: Exception) {
        Log.w(VESC_SESSION_TAG, "Watch batch receive error: ${error.message}", error)
        DiagnosticReporter.get(appContext).capture(
          "watch_batch_receive_failed",
          mapOf("operation" to "watch", "message" to (error.message ?: error.javaClass.simpleName)),
        )
      } finally {
        watchdog.cancel()
        closeChannelQuietly(channelClient, channel)
      }
    }
  }

  @WorkerThread
  private fun closeChannelQuietly(channelClient: ChannelClient, channel: ChannelClient.Channel) {
    try {
      Tasks.await(channelClient.close(channel), CHANNEL_CLOSE_TIMEOUT_S, TimeUnit.SECONDS)
    // intentional-suppression: closing an already-closed or broken Wear channel is best effort
    } catch (_: Exception) {
    }
  }
}
