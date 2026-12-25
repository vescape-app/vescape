package app.vescape.wear

import org.junit.Assert.assertEquals
import org.junit.Test

class StandalonePermissionsTest {
    private val location = listOf("fine", "coarse")

    private fun ask(
        board: List<String> = listOf("scan", "connect"),
        boardGranted: Boolean = false,
        locationGranted: Boolean = false,
        locationAsked: Boolean = false,
    ) = permissionsToAsk(board, location, boardGranted, locationGranted, locationAsked)

    @Test
    fun `optional location is asked for once and never again after a refusal`() {
        assertEquals(listOf("scan", "connect", "fine", "coarse"), ask())
        assertEquals(listOf("fine", "coarse"), ask(boardGranted = true))
        assertEquals(emptyList<String>(), ask(boardGranted = true, locationAsked = true))
        assertEquals(listOf("scan", "connect"), ask(locationAsked = true))
    }

    @Test
    fun `location stays askable where Board scans require it`() {
        assertEquals(listOf("fine"), ask(board = listOf("fine"), locationAsked = true))
        assertEquals(listOf("fine", "coarse"), ask(board = listOf("fine")))
    }
}
