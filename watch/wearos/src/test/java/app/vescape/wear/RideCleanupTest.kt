package app.vescape.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RideCleanupTest {
    private val released = mutableListOf<String>()
    private val failed = mutableListOf<String>()
    private val cleanup = RideCleanup { step, _ -> failed += step }

    @Test
    fun `a start that fails halfway releases what it took, newest first`() {
        assertFalse(cleanup.pending)
        cleanup.add("foreground") { released += "foreground" }
        cleanup.add("wake lock") { released += "wake lock" }
        assertTrue(cleanup.pending)
        cleanup.run()
        assertEquals(listOf("wake lock", "foreground"), released)
        assertFalse(cleanup.pending)
        cleanup.run()
        assertEquals(2, released.size)
    }

    @Test
    fun `a release that throws is recorded and cannot leak the rest`() {
        cleanup.add("foreground") { released += "foreground" }
        cleanup.add("player") { throw IllegalStateException("gone") }
        cleanup.add("link") { released += "link" }
        cleanup.run()
        assertEquals(listOf("link", "foreground"), released)
        assertEquals(listOf("player"), failed)
    }
}
