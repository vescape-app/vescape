package expo.modules.vescapecore.service

import androidx.annotation.AnyThread
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `boardSelectionQueue`
 * @platform-diff Android writes from coroutines that can start out of order, so each choice takes a ticket and only the newest is stored.
 */
@AnyThread
internal class BoardSelection(private val write: suspend (boardId: String?) -> Unit) {
    private val lock = Mutex()
    private val lastTicket = AtomicLong()

    fun nextTicket(): Long = lastTicket.incrementAndGet()

    suspend fun store(ticket: Long, boardId: String?) = lock.withLock {
        if (ticket == lastTicket.get()) write(boardId)
    }
}
