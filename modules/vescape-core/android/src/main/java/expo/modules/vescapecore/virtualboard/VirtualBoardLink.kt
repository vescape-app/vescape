package expo.modules.vescapecore.virtualboard

import expo.modules.vescapecore.protocol.SessionTransport
import expo.modules.vescapecore.reconnect.ReconnectBlePort

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift `VirtualBoardSpec`
 */
internal data class VirtualBoardSpec(
    val url: String,
    val token: String,
)

/**
 * @parity /modules/vescape-core/ios/virtualboard/VirtualBoardLink.swift
 */
internal interface VirtualBoardLink : SessionTransport, ReconnectBlePort {
    fun close()
}
