package expo.modules.vescapecore

import app.vescape.core.connection.BoardPhase
import expo.modules.vescapecore.service.SessionConfig

import expo.modules.vescapecore.location.GpsPhase
import expo.modules.vescapecore.location.GpsPowerMode
import app.vescape.core.location.LocationSnapshot

import expo.modules.vescapecore.database.AppSettings
import app.vescape.core.runtime.LinkIntegrity
import app.vescape.core.remote.RemoteInputOwner
import app.vescape.core.remote.RemoteTiltDecayProgress
import app.vescape.core.remote.RemoteTiltDistanceProgress
import app.vescape.core.remote.RemoteTiltPhase
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.recording.RecordingStorageFailureKind
import expo.modules.vescapecore.recording.recordingFailureState

internal data class VescLiveStateSnapshot(
    val boardPhase: BoardPhase,
    val boardConfig: SessionConfig?,
    val boardError: String?,
    val connectionSeq: Long,
    val lastTelemetryAt: Long?,
    val recentTelemetry: List<Map<String, Any?>>,
    val gpsPhase: GpsPhase,
    val gpsMode: GpsPowerMode,
    val gpsTrailGeneration: Long = 0L,
    val latestLocation: LocationSnapshot?,
    val latestPreciseLocation: LocationSnapshot?,
    val recentLocations: List<Map<String, Any?>>,
    val gpsError: String?,
    val recordingEnabled: Boolean,
    val recordingPaused: Boolean,
    val remoteTiltValue: Int,
    val remoteTiltPhase: RemoteTiltPhase,
    val remoteTiltDecay: RemoteTiltDecayProgress?,
    val remoteTiltDistance: RemoteTiltDistanceProgress?,
    val remoteTiltOwner: RemoteInputOwner,
    val linkIntegrity: LinkIntegrity,
    val powerOffSupported: Boolean = false,
    val settings: AppSettings,
)

internal fun remoteTiltWire(
    value: Int,
    phase: RemoteTiltPhase,
    decay: RemoteTiltDecayProgress?,
    distance: RemoteTiltDistanceProgress?,
    owner: RemoteInputOwner,
): Map<String, Any?>? {
    if (phase == RemoteTiltPhase.Idle) return null
    return buildMap {
        put("value", value)
        put("phase", phase.wireValue)
        put("owner", owner.wire)
        if (decay != null) {
            put(
                "decay",
                mapOf(
                    "delayMs" to decay.delayMs,
                    "elapsedMs" to decay.elapsedMs,
                    "totalMs" to decay.totalMs,
                ),
            )
        }
        if (distance != null) {
            put(
                "distanceDecay",
                mapOf(
                    "delayMs" to distance.delayMs,
                    "travelledM" to distance.travelledM,
                    "totalM" to distance.totalM,
                ),
            )
        }
    }
}

/**
 * @parity /modules/vescape-core/ios/LiveStateMapper.swift `buildLiveState`
 * @parity /modules/vescape-core/src/index.ts `LiveStateEvent`
 */
internal fun buildLiveState(snapshot: VescLiveStateSnapshot): Map<String, Any?> =
    mapOf(
        "board" to mapOf(
            "phase" to snapshot.boardPhase.wireValue,
            "selectedBoardId" to snapshot.settings.selectedBoardId,
            "connectedBoardId" to snapshot.boardConfig?.appBoardId,
            "bleId" to snapshot.boardConfig?.deviceId,
            "name" to snapshot.boardConfig?.deviceName,
            "connectionSeq" to snapshot.connectionSeq,
            "lastTelemetryAt" to snapshot.lastTelemetryAt,
            "recentTelemetry" to snapshot.recentTelemetry,
            "error" to snapshot.boardError,
            "autoConnect" to snapshot.settings.autoConnect,
            "linkIntegrity" to snapshot.linkIntegrity.wireValue,
            "powerOffSupported" to snapshot.powerOffSupported,
            "remoteTilt" to remoteTiltWire(
                snapshot.remoteTiltValue,
                snapshot.remoteTiltPhase,
                snapshot.remoteTiltDecay,
                snapshot.remoteTiltDistance,
                snapshot.remoteTiltOwner,
            ),
        ),
        "gps" to mapOf(
            "phase" to snapshot.gpsPhase.wireValue,
            "mode" to snapshot.gpsMode.slug,
            "trailGeneration" to snapshot.gpsTrailGeneration,
            "latestFix" to snapshot.latestPreciseLocation?.toMap(),
            "latestApproximateFix" to snapshot.latestLocation?.toMap(),
            "latestPreciseFix" to snapshot.latestPreciseLocation?.toMap(),
            "recentLocations" to snapshot.recentLocations,
            "error" to snapshot.gpsError,
        ),
        "scan" to mapOf(
            "phase" to "idle",
            "devices" to emptyList<Map<String, Any?>>(),
            "error" to null,
        ),
        "recording" to mapOf(
            "enabled" to snapshot.recordingEnabled,
            "paused" to snapshot.recordingPaused,
            "activeBoardId" to if (snapshot.recordingEnabled) snapshot.boardConfig?.appBoardId else null,
            "startedAt" to null,
            "failure" to RecordingStorageFailure.value()?.let(::recordingFailureState),
        ),
    )

internal fun liveStateWithStorageFailure(
    state: Map<String, Any?>,
    kind: RecordingStorageFailureKind,
): Map<String, Any?> {
    val recording = (state["recording"] as? Map<*, *>)?.entries
        ?.associate { it.key.toString() to it.value }.orEmpty()
    return state + ("recording" to (recording + ("failure" to recordingFailureState(kind))))
}
