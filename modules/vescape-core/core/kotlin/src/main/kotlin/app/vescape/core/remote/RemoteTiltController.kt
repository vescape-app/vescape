package app.vescape.core.remote

import androidx.annotation.MainThread
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.REMOTE_TILT_CENTER
import app.vescape.core.protocol.buildRemoteTiltCommand

import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift `REMOTE_TILT_REPEAT_MS`
 */
private const val REMOTE_TILT_REPEAT_MS = 100L

/**
 * @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift `REMOTE_TILT_CANCEL_FULL_RANGE_MS`
 */
internal const val REMOTE_TILT_CANCEL_FULL_RANGE_MS = 600L

/**
 * @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift `REMOTE_TILT_RELEASE_DELAY_MS`
 */
internal const val REMOTE_TILT_RELEASE_DELAY_MS = 2_000L

/**
 * @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift `REMOTE_TILT_MIN_RETURN_M`
 */
private const val REMOTE_TILT_MIN_RETURN_M = 1.0

// @parity /modules/vescape-core/src/index.ts `RemoteTiltPhase`
// @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift `RemoteTiltPhase`
enum class RemoteTiltPhase(val wireValue: String) {
    Idle("idle"),
    Holding("holding"),
    Decaying("decaying"),
    Locked("locked"),
}

// @parity /modules/vescape-core/src/index.ts `RemoteTiltDecay`
// @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift `RemoteTiltDecayProgress`
data class RemoteTiltDecayProgress(
    val delayMs: Long,
    val elapsedMs: Long,
    val totalMs: Long,
)

// @parity /modules/vescape-core/src/index.ts `RemoteTiltDistanceDecay`
// @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift `RemoteTiltDistanceProgress`
data class RemoteTiltDistanceProgress(
    val delayMs: Long,
    val travelledM: Double,
    val totalM: Double,
)

/**
 * @parity /modules/vescape-core/core/swift/remote/RemoteTiltController.swift
 */
@MainThread
class RemoteTiltController(
    private val scheduler: Scheduler,
    private val transport: () -> BoardTransport?,
    private val send: (payload: ByteArray, urgent: Boolean) -> Boolean,
    private val speedKmh: () -> Double? = { null },
) {
    private sealed interface Stream {
        val value: Int
        val finished: Boolean

        fun advance(travelledM: Double): Stream

        data class Hold(override val value: Int) : Stream {
            override val finished = false

            override fun advance(travelledM: Double) = this
        }

        data class Decay(
            val from: Int,
            val delaySteps: Int,
            val steps: Int,
            val elapsedSteps: Int = 0,
        ) : Stream {
            override val finished get() = elapsedSteps >= steps
            override val value get() = easeToCenter(from, elapsedSteps.toDouble() / steps)

            override fun advance(travelledM: Double) =
                if (delaySteps > 0) copy(delaySteps = delaySteps - 1)
                else copy(elapsedSteps = elapsedSteps + 1)
        }

        data class DistanceDecay(
            val from: Int,
            val delaySteps: Int,
            val totalM: Double,
            val travelledM: Double = 0.0,
        ) : Stream {
            override val finished get() = travelledM >= totalM
            override val value get() = easeToCenter(from, travelledM / totalM)

            override fun advance(travelledM: Double) =
                if (delaySteps > 0) copy(delaySteps = delaySteps - 1)
                else copy(travelledM = this.travelledM + travelledM)
        }
    }

    private var stream: Stream? = null
    private var repeat: Cancellable? = null
    private var locked = false

    var isCancelling = false
        private set

    val currentValue: Int
        get() = stream?.value ?: REMOTE_TILT_CENTER

    val phase: RemoteTiltPhase
        get() = when {
            stream == null -> RemoteTiltPhase.Idle
            locked -> RemoteTiltPhase.Locked
            stream is Stream.Hold -> RemoteTiltPhase.Holding
            else -> RemoteTiltPhase.Decaying
        }

    val decayProgress: RemoteTiltDecayProgress?
        get() {
            val decay = stream as? Stream.Decay ?: return null
            return RemoteTiltDecayProgress(
                delayMs = decay.delaySteps * REMOTE_TILT_REPEAT_MS,
                elapsedMs = decay.elapsedSteps * REMOTE_TILT_REPEAT_MS,
                totalMs = decay.steps.toLong() * REMOTE_TILT_REPEAT_MS,
            )
        }

    val distanceProgress: RemoteTiltDistanceProgress?
        get() {
            val decay = stream as? Stream.DistanceDecay ?: return null
            return RemoteTiltDistanceProgress(
                delayMs = decay.delaySteps * REMOTE_TILT_REPEAT_MS,
                travelledM = decay.travelledM,
                totalM = decay.totalM,
            )
        }

    fun hold(value: Int): Boolean {
        val started = start(Stream.Hold(value.coerceIn(0, 255)))
        if (started) locked = false
        return started
    }

    fun lock(value: Int): Boolean {
        val started = start(Stream.Hold(value.coerceIn(0, 255)))
        locked = started
        return started
    }

    fun release(value: Int, durationMs: Long, delayMs: Long = 0): Boolean {
        val steps = (durationMs / REMOTE_TILT_REPEAT_MS).toInt()
        if (steps <= 0) return stop()
        val started = start(
            Stream.Decay(value.coerceIn(0, 255), (delayMs / REMOTE_TILT_REPEAT_MS).toInt(), steps),
        )
        if (started) locked = false
        return started
    }

    fun releaseOverDistance(value: Int, distanceM: Double, delayMs: Long = 0): Boolean {
        if (!distanceM.isFinite() || distanceM < REMOTE_TILT_MIN_RETURN_M) return stop()
        val started = start(
            Stream.DistanceDecay(value.coerceIn(0, 255), (delayMs / REMOTE_TILT_REPEAT_MS).toInt(), distanceM),
        )
        if (started) locked = false
        return started
    }

    fun cancel(): Boolean {
        val value = currentValue
        val distance = abs(value - REMOTE_TILT_CENTER)
        if (distance == 0) return stop()
        val durationMs =
            distance * REMOTE_TILT_CANCEL_FULL_RANGE_MS / (255 - REMOTE_TILT_CENTER)
        val started = release(value, durationMs)
        isCancelling = started && stream != null
        return started
    }

    fun stop(): Boolean {
        val wasActive = stream != null
        clear()

        transport()?.let { send(buildRemoteTiltCommand(it, REMOTE_TILT_CENTER), true) }
        return wasActive
    }

    private fun start(next: Stream): Boolean {
        val transport = transport() ?: return false

        val alreadyStreaming = repeat != null
        stream = next
        isCancelling = false
        if (alreadyStreaming) return true

        val sent = send(buildRemoteTiltCommand(transport, next.value), false)
        scheduleRepeat()
        return sent
    }

    private fun scheduleRepeat() {
        repeat = scheduler.postDelayed(REMOTE_TILT_REPEAT_MS) {
            val stream = stream
            val transport = transport()
            if (stream == null || transport == null) {
                clear()
                return@postDelayed
            }
            val next = stream.advance(metresPerStep())
            this.stream = next
            send(buildRemoteTiltCommand(transport, next.value), false)
            if (next.finished) {
                clear()
                return@postDelayed
            }
            scheduleRepeat()
        }
    }

    private fun metresPerStep(): Double =
        abs(speedKmh() ?: 0.0) / 3.6 * REMOTE_TILT_REPEAT_MS / 1000

    private fun clear() {
        stream = null
        locked = false
        isCancelling = false
        repeat?.cancel()
        repeat = null
    }
}

private fun easeToCenter(from: Int, progress: Double): Int =
    (from + (REMOTE_TILT_CENTER - from) * progress.coerceAtMost(1.0)).roundToInt()
