package app.vescape.wear

import androidx.annotation.WorkerThread
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.StandaloneWirePaths
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService

/**
 * TODO(watchOS parity): watchOS standalone message handling arrives with #843.
 */
class WatchStandaloneWearListenerService : WearableListenerService() {
    @WorkerThread
    override fun onMessageReceived(event: MessageEvent) {
        when (event.path) {
            StandaloneWirePaths.BATCH_ACK_PATH -> {
                val ack = try {
                    StandaloneMessageCodec.decodeBatchAck(event.data)
                } catch (error: StandaloneWireException) {
                    WatchDiagnostics.post { recordStandalone("invalid batch ack: ${error.message}", warn = true) }
                    return
                }
                StandaloneSyncRuntime.onBatchAck(applicationContext, ack)
            }
            StandaloneWirePaths.CLOCK_PONG_PATH -> {
                val pong = try {
                    StandaloneMessageCodec.decodeClockPong(event.data)
                } catch (error: StandaloneWireException) {
                    WatchDiagnostics.post { recordStandalone("invalid clock pong: ${error.message}", warn = true) }
                    return
                }
                StandaloneSyncRuntime.onClockPong(applicationContext, pong)
            }
        }
    }
}
