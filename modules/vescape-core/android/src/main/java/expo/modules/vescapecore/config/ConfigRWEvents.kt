package expo.modules.vescapecore.config

import app.vescape.core.protocol.BoardTransport

internal sealed class ConfigRWEvent {
    data class StartRead(
        val opId: String,
        val canId: Int?,
        val transport: BoardTransport,
        val wasPolling: Boolean,
        val appBoardId: String?,
        val fwVersion: String?,
        val refloatBaseVersion: String?,
        val cachedSchema: CachedRefloatSchema? = null,
    ) : ConfigRWEvent()

    data class StartWrite(
        val opId: String,
        val canId: Int?,
        val transport: BoardTransport,
        val wasPolling: Boolean,
        val intent: ConfigWriteIntent,
        val appBoardId: String?,
        val fwVersion: String?,
        val refloatBaseVersion: String?,
        val refloatVersion: String?,
        val writeBase: BoardConfigWriteBase?,
        val startedAtMs: Long = System.currentTimeMillis(),
    ) : ConfigRWEvent()

    data class XmlPayloadReceived(val payload: ByteArray) : ConfigRWEvent()

    data class InfoPayloadReceived(val payload: ByteArray) : ConfigRWEvent()

    data class ConfigBytesPayloadReceived(
        val payload: ByteArray,
        val capturedAtMs: Long,
    ) : ConfigRWEvent()

    data class RideStateReceived(
        val rideState: BoardRideState,
        val nowMs: Long,
    ) : ConfigRWEvent()

    data class SetConfigResponseReceived(val payload: ByteArray) : ConfigRWEvent()

    data class Timeout(val code: RefloatConfigErrorCode) : ConfigRWEvent()

    data class GattWriteFailed(val message: String) : ConfigRWEvent()

    data class SetConfigBlocked(
        val message: String,
        val code: RefloatConfigErrorCode = RefloatConfigErrorCode.BOARD_NOT_IDLE,
    ) : ConfigRWEvent()

    data class SessionTerminated(val reason: String) : ConfigRWEvent()
}
