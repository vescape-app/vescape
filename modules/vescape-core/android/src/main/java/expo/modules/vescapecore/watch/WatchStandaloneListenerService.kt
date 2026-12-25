package expo.modules.vescapecore.watch

import androidx.annotation.WorkerThread
import app.vescape.core.standalone.ClockPong
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService

/**
 * @parity /modules/vescape-core/ios/watch/WatchStandaloneColdState.swift `handleStandaloneClockPing`
 */
internal fun handleStandaloneClockPing(
  bytes: ByteArray,
  nowMs: () -> Long = System::currentTimeMillis,
): ByteArray? {
  val ping = try {
    StandaloneMessageCodec.decodeClockPing(bytes)
  } catch (_: StandaloneWireException) {
    return null
  }
  return StandaloneMessageCodec.encodeClockPong(
    ClockPong(watchSentAtMs = ping.watchSentAtMs, phoneAtMs = nowMs()),
  )
}

/**
 * @parity /modules/vescape-core/ios/watch/WatchTelemetryPusher.swift `session(_:didReceiveMessage:replyHandler:)`
 */
class WatchStandaloneListenerService : WearableListenerService() {
  @WorkerThread
  override fun onRequest(nodeId: String, path: String, data: ByteArray): Task<ByteArray>? {
    if (path != StandaloneWirePaths.CLOCK_PATH) return null
    WatchBatchAckSender.installIfUnset(applicationContext)
    WatchBatchAckSender.flushPending(applicationContext, preferredNodeId = nodeId)
    val pong = handleStandaloneClockPing(data) ?: return null
    return Tasks.forResult(pong)
  }

  @WorkerThread
  override fun onMessageReceived(event: MessageEvent) {
    if (event.path != StandaloneWirePaths.CLOCK_PATH) return
    WatchBatchAckSender.installIfUnset(applicationContext)
    WatchBatchAckSender.flushPending(applicationContext, preferredNodeId = event.sourceNodeId)
    val pong = handleStandaloneClockPing(event.data) ?: return
    Wearable.getMessageClient(this).sendMessage(
      event.sourceNodeId,
      StandaloneWirePaths.CLOCK_PONG_PATH,
      pong,
    )
  }

  @WorkerThread
  override fun onChannelOpened(channel: ChannelClient.Channel) {
    if (channel.path != StandaloneWirePaths.BATCH_PATH) return
    WatchBatchAckSender.installIfUnset(applicationContext)
    WatchBatchAckSender.flushPending(applicationContext, preferredNodeId = channel.nodeId)
    WatchBatchReceiver.receive(applicationContext, channel)
  }
}
