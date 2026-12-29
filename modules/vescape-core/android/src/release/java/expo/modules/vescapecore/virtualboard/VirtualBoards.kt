package expo.modules.vescapecore.virtualboard

import android.content.Context
import android.os.Handler
import app.vescape.core.connection.SessionTransportListener
import expo.modules.vescapecore.replay.ReplayLocation

internal object VirtualBoards {
    private val unavailable = VirtualHubSettings(available = false, url = null, defaultUrl = null, overrideUrl = null)

    @Suppress("UNUSED_PARAMETER")
    fun settings(context: Context): VirtualHubSettings = unavailable

    @Suppress("UNUSED_PARAMETER")
    fun setMetroHost(context: Context, host: String?): VirtualHubSettings = unavailable

    @Suppress("UNUSED_PARAMETER")
    fun setOverrideUrl(context: Context, url: String?): VirtualHubSettings? = unavailable

    @Suppress("UNUSED_PARAMETER")
    fun create(
        context: Context,
        deviceId: String,
        handler: Handler,
        listener: SessionTransportListener,
        dispatchListener: ((() -> Unit) -> Unit),
    ): VirtualBoardLink? = null

    @Suppress("UNUSED_PARAMETER")
    fun scan(
        context: Context,
        handler: Handler,
        onDevice: (VirtualHubDevice) -> Unit,
        onDeviceLost: (String) -> Unit,
    ): VirtualHubScan? = null

    fun companionAddress(bleId: String): String = bleId

    @Suppress("UNUSED_PARAMETER")
    fun world(
        context: Context,
        handler: Handler,
        onState: (VirtualWorldState) -> Unit,
        onLocation: (ReplayLocation) -> Unit,
        onHeading: (Double?) -> Unit,
    ): VirtualWorldHandle? = null
}
