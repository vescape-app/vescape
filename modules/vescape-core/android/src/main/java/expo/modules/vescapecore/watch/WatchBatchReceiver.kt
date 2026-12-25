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
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject

internal const val MAX_INCOMING_WATCH_BATCH_BYTES = 16L * 1024L * 1024L
private const val INCOMING_DIR = "incoming-watch-batches"
private const val CHANNEL_IO_TIMEOUT_S = 30L
private const val CHANNEL_CLOSE_TIMEOUT_S = 5L
private const val COPY_BUFFER_BYTES = 16 * 1024

internal sealed interface WatchBatchReceiveOutcome {
  data class Ack(val ack: BatchAck) : WatchBatchReceiveOutcome
  data class Failed(val reason: String, val error: Throwable? = null) : WatchBatchReceiveOutcome
}

@WorkerThread
internal suspend fun receiveWatchBatchStream(
  tempDir: File,
  openStream: () -> InputStream,
  takeTicket: suspend () -> String,
  ingest: suspend (ticket: String, batch: StandaloneRideBatch) -> BatchAck,
  maxBytes: Long = MAX_INCOMING_WATCH_BATCH_BYTES,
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
  try {
    val totalBytes = copyBounded(openStream, tempFile, maxBytes)
      ?: return WatchBatchReceiveOutcome.Failed("batch_too_large")
    if (totalBytes <= 0L) return WatchBatchReceiveOutcome.Failed("empty_batch")
    val bytes = tempFile.readBytes()
    val batch = try {
      StandaloneRideBatchCodec.decode(bytes)
    } catch (error: StandaloneWireException) {
      val batchId = extractBatchIdBestEffort(bytes)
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
  }
}

private fun copyBounded(openStream: () -> InputStream, target: File, maxBytes: Long): Long? {
  var total = 0L
  val buffer = ByteArray(COPY_BUFFER_BYTES)
  openStream().use { input ->
    FileOutputStream(target).use { output ->
      while (true) {
        val read = input.read(buffer)
        if (read < 0) break
        total += read
        if (total > maxBytes) return null
        output.write(buffer, 0, read)
      }
      output.flush()
    }
  }
  return total
}

private fun extractBatchIdBestEffort(bytes: ByteArray): String? = try {
  JSONObject(String(bytes, StandardCharsets.UTF_8))
    .optString("batchId", "")
    .takeIf { it.isNotBlank() }
} catch (_: JSONException) {
  // intentional-suppression: unreadable JSON simply has no extractable batchId for a REJECTED ack
  null
}

/**
 * TODO(watchOS parity): watchOS file transfer receive arrives with #843.
 */
internal object WatchBatchReceiver {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  @AnyThread
  fun receive(context: Context, channel: ChannelClient.Channel) {
    val appContext = context.applicationContext
    val channelClient = Wearable.getChannelClient(appContext)
    val nodeId = channel.nodeId
    scope.launch {
      try {
        val outcome = receiveWatchBatchStream(
          tempDir = File(appContext.cacheDir, INCOMING_DIR),
          openStream = {
            Tasks.await(channelClient.getInputStream(channel), CHANNEL_IO_TIMEOUT_S, TimeUnit.SECONDS)
          },
          takeTicket = { ExternalChunkIngest.transferTicket(appContext) },
          ingest = { ticket, batch -> ExternalChunkIngest.ingest(appContext, ticket, batch) },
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
