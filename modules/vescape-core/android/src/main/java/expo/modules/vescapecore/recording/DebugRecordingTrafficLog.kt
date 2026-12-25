package expo.modules.vescapecore.recording

import androidx.annotation.AnyThread
import expo.modules.vescapecore.protocol.GattTrafficLog

@AnyThread
internal class DebugRecordingTrafficLog(private val recorder: () -> SessionRecorder?) : GattTrafficLog {
    override fun onConnectionState(newState: Int, status: Int) {
        recorder()?.recordState("gatt:$newState", mapOf("status" to status))
    }

    override fun onWritten(bytes: ByteArray) {
        recorder()?.recordChunk("tx", bytes)
    }
}
