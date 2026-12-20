package app.vescape.core.location

import androidx.annotation.MainThread

/**
 * @parity /modules/vescape-core/core/swift/location/GpsSessionDiagnostics.swift `GpsSessionSummary`
 */
data class GpsSessionSummary(
    val fixCount: Int,
    val preciseFixCount: Int,
    val firstFixDelayMs: Long?,
    val firstPreciseFixDelayMs: Long?,
    val lastFixAgeMs: Long?,
    val durationMs: Long,
)

/**
 * @parity /modules/vescape-core/core/swift/location/GpsSessionDiagnostics.swift `GpsSessionDiagnostics`
 */
@MainThread
class GpsSessionDiagnostics {
    private var startedAtMs: Long? = null
    private var fixCount = 0
    private var preciseFixCount = 0
    private var firstFixAtMs: Long? = null
    private var firstPreciseFixAtMs: Long? = null
    private var lastFixAtMs: Long? = null

    val isActive: Boolean
        get() = startedAtMs != null

    fun begin(atMs: Long) {
        startedAtMs = atMs
        fixCount = 0
        preciseFixCount = 0
        firstFixAtMs = null
        firstPreciseFixAtMs = null
        lastFixAtMs = null
    }

    fun recordFix(precise: Boolean, atMs: Long) {
        if (startedAtMs == null) return
        fixCount += 1
        if (firstFixAtMs == null) firstFixAtMs = atMs
        lastFixAtMs = atMs
        if (precise) {
            preciseFixCount += 1
            if (firstPreciseFixAtMs == null) firstPreciseFixAtMs = atMs
        }
    }

    fun finish(endedAtMs: Long): GpsSessionSummary? {
        val started = startedAtMs ?: return null
        startedAtMs = null
        return GpsSessionSummary(
            fixCount = fixCount,
            preciseFixCount = preciseFixCount,
            firstFixDelayMs = firstFixAtMs?.minus(started),
            firstPreciseFixDelayMs = firstPreciseFixAtMs?.minus(started),
            lastFixAgeMs = lastFixAtMs?.let { endedAtMs - it },
            durationMs = endedAtMs - started,
        )
    }
}
