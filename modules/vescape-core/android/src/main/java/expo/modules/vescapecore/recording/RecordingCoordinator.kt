package expo.modules.vescapecore.recording

import expo.modules.vescapecore.riderprofiles.RiderStatsSender
import expo.modules.vescapecore.sync.SyncCoordinator
import expo.modules.vescapecore.telemetry.ExternalChunkIngest
import expo.modules.vescapecore.telemetry.MaintenanceRunner
import app.vescape.core.recording.RecordingSpan
import app.vescape.core.recording.RideRecordingGate
import app.vescape.core.location.LocationSnapshot
import android.content.Context
import expo.modules.vescapecore.service.SessionConfig
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.database.RECORDING_STOP_MARKER
import app.vescape.core.recording.TelemetryCapture
import app.vescape.core.standalone.StandaloneRecordingIntent
import expo.modules.vescapecore.telemetry.TelemetryRepository

// @parity /modules/vescape-core/ios/recording/RecordingCoordinator.swift
internal class RecordingCoordinator(
    private val context: Context,
    private val applyLiveSettings: (AppSettings) -> Unit,
    private val onRecordingFailure: () -> Unit,
) {
    private var recorder: SessionRecorder? = null
    private val gate = RideRecordingGate()
    private val store: TelemetryRepository by lazy {
        TelemetryRepository.get(context).also { it.observeRecordingFailure { onRecordingFailure() } }
    }

    val telemetryRecordingEnabled: Boolean
        get() = gate.isRecording

    companion object {
        @Volatile
        private var requestedTelemetryRecordingEnabled = false

        fun requestTelemetryRecording(enabled: Boolean) {
            requestedTelemetryRecordingEnabled = enabled
        }
    }

    fun currentRecorder(): SessionRecorder? = recorder

    fun beginBoardSession(config: SessionConfig) {
        recorder = if (config.recordingEnabled) try {
            SessionRecorder(context, config).also { it.start() }
        } catch (error: Exception) {
            expo.modules.vescapecore.diagnostics.UnexpectedNativeError.report(
                "debug_recording_open", "file_open_failed", error,
            )
            null
        } else null
        if (config.recordingIntent == StandaloneRecordingIntent.STOPPED) requestTelemetryRecording(false)
        val startRequested = config.linkAttemptId == null && requestedTelemetryRecordingEnabled
        if (gate.beginBoardSession(config.appBoardId, startRequested, config.recordingIntent)) startRecording(config)
    }

    fun markBoardReady(config: SessionConfig) {
        if (config.linkAttemptId != null) return
        val autoRecording = readSettings("auto_recording_settings_read")?.autoRecording ?: return
        if (gate.boardReady(autoRecording)) startRecording(config)
        recordMarker("connected", config)
    }

    fun finishBoardSession(status: String, markerType: String, config: SessionConfig?) {
        finishRecording(status)
        recordMarker(markerType, config)
        flushTelemetryBlocking(gate.endBoardSession())
    }

    fun finishDebugRecording(status: String) {
        finishRecording(status)
    }

    fun recordState(status: String, extra: Map<String, Any?> = emptyMap()) {
        recorder?.recordState(status, extra)
    }

    fun recordChunk(direction: String, bytes: ByteArray) {
        recorder?.recordChunk(direction, bytes)
    }

    fun recordLocation(snapshot: LocationSnapshot) {
        recorder?.recordLocation(snapshot)
    }

    fun recordTelemetry(capture: TelemetryCapture) {
        if (gate.isRecording) store.recordTelemetry(capture)
    }

    fun recordGpsFix(location: LocationSnapshot) {
        if (gate.isRecording) store.recordGpsFix(location, gate.boardId)
    }

    fun recordIdlePauseMarker(config: SessionConfig?) {
        recordMarker("auto_pause", config, "Recording paused (idle)")
    }

    fun recordError(config: SessionConfig?, message: String) {
        recordState("error", mapOf("message" to message))
        recordMarker("error", config, message)
    }

    /**
     * @parity /modules/vescape-core/ios/recording/RecordingCoordinator.swift `recordConnectionLost`
     */
    fun recordConnectionLost(config: SessionConfig, lastTelemetryAtMs: Long?, reason: String) {
        val markerAtMs = gate.connectionLostMarkerAt(lastTelemetryAtMs) ?: return
        store.recordMarker(
            type = "connection_lost",
            boardId = config.appBoardId,
            message = reason,
            occurredAtMs = markerAtMs,
        )
    }

    fun enableTelemetryRecording(config: SessionConfig) {
        if (gate.manualStart() && startRecording(config)) recordMarker("connected", config)
    }

    fun disableTelemetryRecording(config: SessionConfig?) {
        recordMarker(RECORDING_STOP_MARKER, config, "Recording stopped")
        flushTelemetryBlocking(gate.manualStop())
    }

    fun applySettings(settings: AppSettings) {
        if (gate.isRecording) store.applySettings(settings)
    }

    fun handleStorageFailure() {
        gate.storageFailed()
        requestedTelemetryRecordingEnabled = false
        SyncCoordinator.get(context).setRidingSamples(false)
        MaintenanceRunner.onRecordingEnded()
    }

    private fun finishRecording(status: String) {
        recorder?.finish(status = status)
        recorder = null
    }

    private fun flushTelemetryBlocking(span: RecordingSpan?) {
        span ?: return
        store.flushBlocking()
        SyncCoordinator.get(context).setRidingSamples(false)
        MaintenanceRunner.onRecordingEnded()
        ExternalChunkIngest.requestDrain(context)
        val boardId = span.boardId ?: return
        RiderStatsSender.get(context).recordingEnded(boardId, span.startedAtMs)
    }

    private fun startRecording(config: SessionConfig): Boolean {
        if (config.linkAttemptId != null) return false
        if (RecordingStorageFailure.value() != null) return false
        val settings = readSettings("recording_settings_read") ?: return false
        val zones = try {
            kotlinx.coroutines.runBlocking {
                AppDataRepository.get(context).getEnabledPrivacyZones()
            }
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            RecordingStorageFailure.reportRead("recording_privacy_zones_read", e)
            return false
        }
        applyLiveSettings(settings)
        store.applySettings(settings)
        store.reloadPrivacyZones(zones)
        gate.started(config.appBoardId, System.currentTimeMillis())
        SyncCoordinator.get(context).setRidingSamples(true)
        return true
    }

    private fun readSettings(operation: String): AppSettings? = try {
        kotlinx.coroutines.runBlocking { AppDataRepository.get(context).getTypedSettings() }
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        RecordingStorageFailure.reportRead(operation, e)
        null
    }

    private fun recordMarker(type: String, config: SessionConfig?, message: String? = null) {
        if (gate.isRecording) store.recordMarker(type, config?.appBoardId, message)
    }
}
