package expo.modules.vescapecore.appstatus

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.annotation.AnyThread
import androidx.annotation.BinderThread

/** @parity /modules/vescape-core/ios/appstatus/NetworkWatch.swift `watchNetwork` */
@AnyThread
internal fun watchNetwork(
    context: Context,
    onNewNetwork: () -> Unit,
    onChange: (() -> Unit)? = null,
): () -> Unit {
    val manager = context.getSystemService(ConnectivityManager::class.java) ?: return {}
    val callback = object : ConnectivityManager.NetworkCallback() {
        @Volatile private var current: Network? = manager.activeNetwork
        @Volatile private var lastWifi: Boolean = manager.getNetworkCapabilities(current)
            ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true

        @BinderThread
        override fun onAvailable(network: Network) {
            if (network == current) return
            current = network
            lastWifi = manager.getNetworkCapabilities(network)
                ?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) == true
            onNewNetwork()
        }

        @BinderThread
        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            if (network != current) return
            val wifi = networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
            if (wifi != lastWifi) {
                lastWifi = wifi
                onChange?.invoke()
            }
        }

        @BinderThread
        override fun onLost(network: Network) {
            if (network == current) {
                current = null
                lastWifi = false
                onChange?.invoke()
            }
        }
    }
    manager.registerDefaultNetworkCallback(callback)
    return { manager.unregisterNetworkCallback(callback) }
}
