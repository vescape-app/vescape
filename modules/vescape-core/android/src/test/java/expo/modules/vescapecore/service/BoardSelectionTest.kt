package expo.modules.vescapecore.service

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Test

class BoardSelectionTest {
    @Test
    fun `a late write of an earlier choice does not replace the newer one`() = runBlocking {
        val stored = mutableListOf<String?>()
        val selection = BoardSelection { stored += it }
        val first = selection.nextTicket()
        val second = selection.nextTicket()

        selection.store(second, "B")
        selection.store(first, "A")

        assertEquals(listOf<String?>("B"), stored)
    }

    @Test
    fun `a choice made during a write is stored after it`() = runBlocking {
        val stored = mutableListOf<String?>()
        val writing = CompletableDeferred<Unit>()
        val selection = BoardSelection {
            if (it == "A") writing.await()
            stored += it
        }
        val first = selection.nextTicket()
        launch { selection.store(first, "A") }
        yield()
        val second = selection.nextTicket()
        val last = launch { selection.store(second, "B") }
        yield()
        writing.complete(Unit)
        last.join()

        assertEquals(listOf<String?>("A", "B"), stored)
    }
}
