package expo.modules.vescapecore.virtualboard

import android.os.Handler
import expo.modules.vescapecore.protocol.VescGattListener
import expo.modules.vescapecore.replay.ReplayLocation

internal object VirtualBoards {
    const val AVAILABLE = false

    @Suppress("UNUSED_PARAMETER")
    fun create(
        spec: VirtualBoardSpec,
        handler: Handler,
        listener: VescGattListener,
        dispatchListener: ((() -> Unit) -> Unit),
        onLocation: (ReplayLocation) -> Unit,
    ): VirtualBoardLink? = null
}
