package app.vescape.core.connection

import androidx.annotation.MainThread

/** @parity /modules/vescape-core/core/swift/connection/SessionTransport.swift `SessionTransportListener` */
@MainThread
interface SessionTransportListener {
    fun onTransportConnected()
    fun onTransportSubscribing()
    fun onTransportReady()
    fun onTransportDisconnected(intentional: Boolean, status: Int?, message: String?)
    fun onTransportFailure(code: String, message: String)
    fun onTransportBytes(chunk: ByteArray)
}

/**
 * @parity /modules/vescape-core/core/swift/connection/SessionTransport.swift `SessionTransport`
 * @platform-diff Android can drop a link without marking it intentional, so the next disconnect
 * callback still drives reconnect; iOS always disconnects intentionally.
 */
@MainThread
interface SessionTransport {
    fun connect(deviceId: String)
    fun disconnect(intentional: Boolean = true)
    fun close() {}
    fun sendPayload(payload: ByteArray, tag: String? = null): Boolean
    fun cancelQueuedPayloads(tag: String) {}
    fun sendRemoteInput(payload: ByteArray, urgent: Boolean = false): Boolean
}
