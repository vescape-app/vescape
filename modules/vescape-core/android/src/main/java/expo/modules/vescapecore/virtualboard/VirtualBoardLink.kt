package expo.modules.vescapecore.virtualboard

import app.vescape.core.connection.SessionTransport
import expo.modules.vescapecore.reconnect.ReconnectBlePort

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `virtualBoardIdPrefix`
 */
internal const val VIRTUAL_BOARD_ID_PREFIX = "vb:"

internal fun isVirtualBoardId(deviceId: String?): Boolean = deviceId?.startsWith(VIRTUAL_BOARD_ID_PREFIX) == true

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `virtualBatteryIdPrefix`
 */
internal const val VIRTUAL_BATTERY_ID_PREFIX = "vbat:"

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualBoardError`
 */
internal object VirtualBoardError {
    const val UNAVAILABLE = "VIRTUAL_BOARD_UNAVAILABLE"
    const val UNAVAILABLE_MESSAGE = "Virtual Boards need a debug build"
    const val GONE = "VIRTUAL_BOARD_GONE"
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualHubSettings`
 * @parity /modules/vescape-core/src/index.ts `VirtualHubSettings`
 */
internal data class VirtualHubSettings(
    val available: Boolean,
    val url: String?,
    val defaultUrl: String?,
    val overrideUrl: String?,
) {
    fun toBridge(): Map<String, Any?> = mapOf(
        "available" to available,
        "url" to url,
        "defaultUrl" to defaultUrl,
        "overrideUrl" to overrideUrl,
    )
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualHubDevice`
 */
internal data class VirtualHubDevice(
    val id: String,
    val name: String,
    val rssi: Int,
)

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift
 */
internal interface VirtualBoardLink : SessionTransport, ReconnectBlePort

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualHubScan`
 */
internal interface VirtualHubScan {
    fun stop()
}

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualWorldState`
 */
internal data class VirtualWorldState(
    val gpsActive: Boolean,
    val headingDeg: Double?,
)

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualWorldHandle`
 */
internal interface VirtualWorldHandle {
    val isReachable: Boolean
    fun reconnect()
    fun stop(notify: Boolean = true)
}
