package expo.modules.vescapecore.connection

import expo.modules.vescapecore.connection.BoardLinkCues.Companion.PARKED_OFF_DELAY_MS
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** @parity /modules/vescape-core/ios/connection/BoardLinkCuesTests.swift */
class BoardLinkCuesTest {
    private val cues = BoardLinkCues()

    private fun connectedParked() {
        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.sample(engaged = false))
    }

    @Test
    fun `first connect announces, a repeat ready stays quiet`() {
        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.ready())
    }

    @Test
    fun `loss before any connect stays quiet`() {
        assertNull(cues.lost(0L))
        assertNull(cues.parkedOffDueAtMs)
    }

    @Test
    fun `parked flapping stays silent and engaging confirms the link once`() {
        connectedParked()
        repeat(5) { flap ->
            assertNull(cues.lost(flap * 5_000L))
            assertNull(cues.ready())
            assertNull(cues.sample(engaged = false))
        }

        assertEquals(BoardLinkCue.READY, cues.sample(engaged = true))
        assertNull(cues.sample(engaged = true))
    }

    @Test
    fun `engaging without a loss since the last connect stays quiet`() {
        connectedParked()
        assertNull(cues.sample(engaged = true))
    }

    @Test
    fun `loss while engaged announces at once, even after a silent loss`() {
        connectedParked()
        assertNull(cues.lost(0L))
        assertNull(cues.ready())
        assertNull(cues.sample(engaged = false))
        assertEquals(BoardLinkCue.READY, cues.sample(engaged = true))

        assertEquals(BoardLinkCue.OFF, cues.lost(10_000L))
        assertNull(cues.parkedOffDueAtMs)
        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.sample(engaged = true))
    }

    @Test
    fun `engaged loss right after a silent loss announces`() {
        connectedParked()
        assertNull(cues.lost(0L))
        assertNull(cues.ready())
        assertEquals(BoardLinkCue.READY, cues.sample(engaged = true))
        assertEquals(BoardLinkCue.OFF, cues.lost(1_000L))
    }

    @Test
    fun `parked link down past the delay announces once per parked stretch`() {
        connectedParked()
        assertNull(cues.lost(1_000L))
        assertEquals(1_000L + PARKED_OFF_DELAY_MS, cues.parkedOffDueAtMs)
        assertNull(cues.parkedOffDue(1_000L + PARKED_OFF_DELAY_MS - 1))
        assertEquals(BoardLinkCue.OFF, cues.parkedOffDue(1_000L + PARKED_OFF_DELAY_MS))
        assertNull(cues.parkedOffDue(1_000L + PARKED_OFF_DELAY_MS))

        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.sample(engaged = false))
        assertNull(cues.lost(100_000L))
        assertNull(cues.parkedOffDueAtMs)
        assertNull(cues.ready())

        assertEquals(BoardLinkCue.READY, cues.sample(engaged = true))
        assertNull(cues.sample(engaged = false))
        assertNull(cues.lost(200_000L))
        assertEquals(200_000L + PARKED_OFF_DELAY_MS, cues.parkedOffDueAtMs)
    }

    @Test
    fun `reconnect before the delay cancels the parked announcement`() {
        connectedParked()
        assertNull(cues.lost(0L))
        assertNull(cues.ready())
        assertNull(cues.parkedOffDueAtMs)
        assertNull(cues.parkedOffDue(PARKED_OFF_DELAY_MS))
    }

    @Test
    fun `stale timer from an earlier loss does not fire early for a later one`() {
        connectedParked()
        assertNull(cues.lost(0L))
        assertNull(cues.ready())
        assertNull(cues.lost(20_000L))
        assertNull(cues.parkedOffDue(PARKED_OFF_DELAY_MS))
        assertEquals(BoardLinkCue.OFF, cues.parkedOffDue(20_000L + PARKED_OFF_DELAY_MS))
    }

    @Test
    fun `reset starts a fresh session`() {
        connectedParked()
        assertNull(cues.lost(0L))
        cues.reset()

        assertNull(cues.parkedOffDueAtMs)
        assertNull(cues.sample(engaged = true))
        assertEquals(BoardLinkCue.ON, cues.ready())
    }
}
