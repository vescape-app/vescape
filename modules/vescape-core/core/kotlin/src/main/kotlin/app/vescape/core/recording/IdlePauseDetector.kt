package app.vescape.core.recording

import androidx.annotation.MainThread

/**
 * @parity /modules/vescape-core/core/swift/recording/IdlePauseDetector.swift `IDLE_PAUSE_POLL_INTERVAL_MS`
 */
const val IDLE_PAUSE_POLL_INTERVAL_MS = 1_000L

/**
 * @parity /modules/vescape-core/core/swift/recording/IdlePauseDetector.swift `IdlePauseTransition`
 */
enum class IdlePauseTransition { Paused, Resumed }

/**
 * @parity /modules/vescape-core/core/swift/recording/IdlePauseDetector.swift `isRefloatEngaged`
 */
fun isRefloatEngaged(state: Int): Boolean = (state and 0x0f) in 1..3

/**
 * @parity /modules/vescape-core/core/swift/recording/IdlePauseDetector.swift `effectivePollIntervalMs`
 */
fun effectivePollIntervalMs(
    configuredPollIntervalMs: Long,
    idlePaused: Boolean,
    appVisible: Boolean,
    imuSeriesFocused: Boolean,
): Long {
    val configured = configuredPollIntervalMs.coerceAtLeast(0L)
    if (!idlePaused || (appVisible && imuSeriesFocused)) return configured
    return maxOf(IDLE_PAUSE_POLL_INTERVAL_MS, configured)
}

/**
 * @parity /modules/vescape-core/core/swift/recording/IdlePauseDetector.swift `IdlePauseDetector`
 */
@MainThread
class IdlePauseDetector {
    private var paused = false

    val isPaused: Boolean get() = paused

    fun onSample(state: Int): IdlePauseTransition? {
        val nextPaused = !isRefloatEngaged(state)
        if (nextPaused == paused) return null
        paused = nextPaused
        return if (paused) IdlePauseTransition.Paused else IdlePauseTransition.Resumed
    }

    fun reset() {
        paused = false
    }
}
