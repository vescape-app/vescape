package app.vescape.core.runtime

// @parity /modules/vescape-core/core/swift/runtime/Scheduler.swift `Cancellable`
fun interface Cancellable {
    fun cancel()
}

// @parity /modules/vescape-core/core/swift/runtime/Scheduler.swift `Scheduler`
interface Scheduler {
    fun post(block: () -> Unit): Cancellable
    fun postDelayed(delayMs: Long, block: () -> Unit): Cancellable
}
