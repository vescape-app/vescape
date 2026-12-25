package app.vescape.core.recording

import app.vescape.core.standalone.StandaloneRecordingIntent

/**
 * @parity /modules/vescape-core/core/swift/recording/RideRecordingGate.swift `RecordingSpan`
 */
data class RecordingSpan(val boardId: String?, val startedAtMs: Long)

/**
 * @parity /modules/vescape-core/core/swift/recording/RideRecordingGate.swift `RideRecordingGate`
 */
class RideRecordingGate {
    var isRecording = false
        private set
    var boardId: String? = null
        private set
    private var startedAtMs: Long? = null
    private var explicitlyStopped = false
    private var boardReadySeen = false
    private var connectionLostMarkerAtMs: Long? = null

    fun beginBoardSession(
        boardId: String?,
        startRequested: Boolean,
        recordingIntent: StandaloneRecordingIntent = StandaloneRecordingIntent.DEFAULT,
    ): Boolean {
        val keepRecording = isRecording && this.boardId == boardId
        explicitlyStopped = recordingIntent == StandaloneRecordingIntent.STOPPED
        boardReadySeen = false
        connectionLostMarkerAtMs = null
        clear()
        return when (recordingIntent) {
            StandaloneRecordingIntent.CONTINUE -> true
            StandaloneRecordingIntent.STOPPED -> false
            StandaloneRecordingIntent.DEFAULT -> startRequested || keepRecording
        }
    }

    fun boardReady(autoRecording: Boolean): Boolean {
        val firstReady = !boardReadySeen
        boardReadySeen = true
        connectionLostMarkerAtMs = null
        return autoRecording && firstReady && !isRecording && !explicitlyStopped
    }

    fun manualStart(): Boolean {
        explicitlyStopped = false
        return !isRecording
    }

    fun started(boardId: String?, nowMs: Long) {
        isRecording = true
        this.boardId = boardId
        startedAtMs = nowMs
    }

    fun manualStop(): RecordingSpan? {
        explicitlyStopped = true
        connectionLostMarkerAtMs = null
        return stop()
    }

    fun endBoardSession(): RecordingSpan? {
        boardReadySeen = false
        connectionLostMarkerAtMs = null
        return stop()
    }

    fun storageFailed() {
        connectionLostMarkerAtMs = null
        clear()
    }

    fun connectionLostMarkerAt(lastTelemetryAtMs: Long?): Long? {
        if (!isRecording || lastTelemetryAtMs == null || lastTelemetryAtMs <= 0L) return null
        if (connectionLostMarkerAtMs == lastTelemetryAtMs) return null
        connectionLostMarkerAtMs = lastTelemetryAtMs
        return lastTelemetryAtMs
    }

    private fun stop(): RecordingSpan? {
        val span = startedAtMs?.takeIf { isRecording }?.let { RecordingSpan(boardId, it) }
        clear()
        return span
    }

    private fun clear() {
        isRecording = false
        startedAtMs = null
    }
}
