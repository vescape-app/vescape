package app.vescape.core.runtime

// @parity /modules/vescape-core/core/swift/runtime/Scheduler.swift `postDelayedForSession`

fun Scheduler.postDelayedForSession(
    session: BoardSession,
    delayMs: Long,
    isCurrent: (BoardSession) -> Boolean,
    block: () -> Unit,
): Cancellable = postDelayed(delayMs) {
    if (session.isActive && isCurrent(session)) block()
}
