package expo.modules.vescapecore.service

import app.vescape.core.protocol.BoardTransport
import app.vescape.core.standalone.StandaloneRecordingIntent
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.replay.ReplayRecording
import expo.modules.vescapecore.virtualboard.isVirtualBoardId

internal const val ACTION_START_SESSION = "expo.modules.vescapecore.ACTION_START_SESSION"
internal const val ACTION_EXIT_FROM_NOTIFICATION = "expo.modules.vescapecore.ACTION_EXIT_FROM_NOTIFICATION"
internal const val ACTION_CONNECT_FROM_NOTIFICATION = "expo.modules.vescapecore.ACTION_CONNECT_FROM_NOTIFICATION"
internal const val ACTION_DISCONNECT_FROM_NOTIFICATION = "expo.modules.vescapecore.ACTION_DISCONNECT_FROM_NOTIFICATION"
internal const val ACTION_START_GPS_MONITORING = "expo.modules.vescapecore.ACTION_START_GPS_MONITORING"
internal const val ACTION_STOP_GPS_MONITORING = "expo.modules.vescapecore.ACTION_STOP_GPS_MONITORING"
internal const val ACTION_START_RIDE_TOGETHER_OBSERVE = "expo.modules.vescapecore.ACTION_START_RIDE_TOGETHER_OBSERVE"
internal const val ACTION_AUTO_CONNECT_ACCESSORIES = "expo.modules.vescapecore.ACTION_AUTO_CONNECT_ACCESSORIES"
internal const val ACTION_COMPANION_DEVICE_APPEARED = "expo.modules.vescapecore.ACTION_COMPANION_DEVICE_APPEARED"

internal data class SessionConfig(
    val appBoardId: String?,
    val deviceId: String?,
    val deviceName: String,
    val transport: BoardTransport?,
    val linkVersion: Int? = null,
    val hasBms: Boolean? = null,
    val vescFirmwareVersion: String? = null,
    val refloatVersion: String? = null,
    val refloatBaseVersion: String? = null,
    val controllerId: String? = null,
    val pollIntervalMs: Long,
    val recordingEnabled: Boolean,
    val recordingIntent: StandaloneRecordingIntent = StandaloneRecordingIntent.DEFAULT,
    val autoReconnect: Boolean = false,
    val linkAttemptId: Long? = null,
    val replay: ReplaySpec? = null,
    val batteryConfig: Map<String, Any?>? = null,
    val batteryConfigLoaded: Boolean = false,
    val appSettings: AppSettings? = null,
)

internal fun SessionConfig.virtualBoardId(): String? = deviceId?.takeIf { replay == null && isVirtualBoardId(it) }

/**
 * @parity /modules/vescape-core/ios/connection/BoardSessionController.swift `ReplaySpec`
 */
internal data class ReplaySpec(
    val recording: ReplayRecording,
    val warmupMs: Long,
    val loop: Boolean,
)

internal data class PendingStart(
    val boardConfig: SessionConfig,
    val onSuccess: () -> Unit,
    val onError: (String, String) -> Unit,
)
