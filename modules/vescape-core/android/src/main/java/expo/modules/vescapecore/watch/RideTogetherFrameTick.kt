package expo.modules.vescapecore.watch

import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler

/**
 * @parity /modules/vescape-core/ios/watch/RideTogetherFrameTick.swift `RIDE_TOGETHER_FRAME_INTERVAL_MS`
 */
internal const val RIDE_TOGETHER_FRAME_INTERVAL_MS = 1_000L

/**
 * @parity /modules/vescape-core/ios/watch/RideTogetherFrameTick.swift `RideTogetherFrameTick`
 */
internal class RideTogetherFrameTick(
    private val scheduler: Scheduler,
    private val canPushWatchFrame: () -> Boolean,
    private val wakeLevel: () -> WatchMirrorWakeLevel,
    private val frame: () -> RideTogetherFrame?,
    private val push: (ByteArray) -> Unit,
) {
    private var handle: Cancellable? = null
    private var running = false
    private var generation = 0L

    fun start() {
        if (running) return
        running = true
        generation++
        schedule()
    }

    fun stop() {
        running = false
        generation++
        handle?.cancel()
        handle = null
    }

    private fun schedule() {
        val currentGeneration = generation
        handle = scheduler.postDelayed(RIDE_TOGETHER_FRAME_INTERVAL_MS) {
            if (!running || generation != currentGeneration) return@postDelayed
            if (wakeLevel() == WatchMirrorWakeLevel.ACTIVE && canPushWatchFrame()) {
                frame()?.let { push(RideTogetherFrameCodec.encode(it)) }
            }
            if (running && generation == currentGeneration) schedule()
        }
    }
}
