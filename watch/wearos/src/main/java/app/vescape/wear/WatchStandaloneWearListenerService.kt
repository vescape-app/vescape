package app.vescape.wear

import androidx.annotation.WorkerThread
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.wearable.CapabilityInfo
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService

internal fun handlePhoneCapabilityChanged(
    capabilityName: String,
    hasReachableNodes: Boolean,
    onReachable: () -> Unit,
): Boolean {
    if (capabilityName != PHONE_APP_CAPABILITY || !hasReachableNodes) return false
    onReachable()
    return true
}

/**
 * TODO(watchOS parity): watchOS standalone message handling arrives with #843.
 */
class WatchStandaloneWearListenerService : WearableListenerService() {
    @WorkerThread
    override fun onCapabilityChanged(capabilityInfo: CapabilityInfo) {
        handlePhoneCapabilityChanged(
            capabilityName = capabilityInfo.name,
            hasReachableNodes = capabilityInfo.nodes.isNotEmpty(),
            onReachable = { StandaloneSyncRuntime.onPhoneReachable(applicationContext) },
        )
    }

    @WorkerThread
    override fun onMessageReceived(event: MessageEvent) {
        when (event.path) {
            StandaloneWirePaths.BATCH_ACK_PATH -> decoded("batch ack", { StandaloneMessageCodec.decodeBatchAck(event.data) }) {
                StandaloneSyncRuntime.onBatchAck(applicationContext, it)
            }
            StandaloneWirePaths.CLOCK_PONG_PATH -> decoded("clock pong", { StandaloneMessageCodec.decodeClockPong(event.data) }) {
                StandaloneSyncRuntime.onClockPong(applicationContext, it)
            }
            StandaloneWirePaths.SESSION_PATH -> StandaloneHandoverRuntime.onStatusRequest(applicationContext)
            StandaloneWirePaths.YIELD_PATH -> decoded("yield", { StandaloneMessageCodec.decodeYieldRequest(event.data) }) {
                StandaloneHandoverRuntime.onYieldRequest(applicationContext, event.sourceNodeId, it)
            }
            StandaloneWirePaths.TAKEOVER_COMPLETE_PATH ->
                decoded("takeover complete", { StandaloneMessageCodec.decodeTakeoverComplete(event.data) }) {
                    StandaloneHandoverRuntime.onTakeoverComplete(applicationContext, it)
                }
        }
    }

    private fun <T> decoded(message: String, decode: () -> T, handle: (T) -> Unit) {
        val value = try {
            decode()
        } catch (error: StandaloneWireException) {
            WatchDiagnostics.post { recordStandalone("invalid $message: ${error.message}", warn = true) }
            return
        }
        handle(value)
    }
}
