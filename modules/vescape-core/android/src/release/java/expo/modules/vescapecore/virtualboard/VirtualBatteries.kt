package expo.modules.vescapecore.virtualboard

import android.content.Context
import android.os.Handler
import app.vescape.core.battery.ExternalBatteryTransport

internal object VirtualBatteries {
    @Suppress("UNUSED_PARAMETER")
    fun create(context: Context, handler: Handler, deviceId: String): ExternalBatteryTransport? = null

    @Suppress("UNUSED_PARAMETER")
    fun scan(context: Context, handler: Handler, onDevice: (VirtualHubDevice) -> Unit): VirtualHubScan? = null
}
