package app.vescape.core.connection

import app.vescape.core.connection.BoardLinkCues.Companion.PARKED_OFF_DELAY_MS
import app.vescape.core.connection.BoardLinkCues.Companion.RECENTLY_ENGAGED_MS
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardLinkCuesTests.swift
 */
class BoardLinkCuesTest {
    private val cues = BoardLinkCues()
    private val laterMs = RECENTLY_ENGAGED_MS + 1_000L

    private fun connectedParked() {
        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.sample(engaged = false, nowMs = 0L))
    }

    private fun parkedOff(lostAtMs: Long) {
        assertNull(cues.lost(lostAtMs))
        assertEquals(BoardLinkCue.OFF, cues.parkedOffDue(lostAtMs + PARKED_OFF_DELAY_MS))
    }

    @Test
    fun `first connect announces, a repeat ready stays quiet`() {
        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.ready())
    }

    @Test
    fun `loss before any connect stays quiet`() {
        assertNull(cues.lost(laterMs))
        assertNull(cues.parkedOffDueAtMs)
        assertNull(cues.failed())
    }

    @Test
    fun `parked flapping stays silent and engaging confirms the link once`() {
        connectedParked()
        repeat(5) { flap ->
            assertNull(cues.lost(laterMs + flap * 5_000L))
            assertNull(cues.ready())
            assertNull(cues.sample(engaged = false, nowMs = laterMs + flap * 5_000L + 1))
        }

        assertEquals(BoardLinkCue.READY, cues.sample(engaged = true, nowMs = 100_000L))
        assertNull(cues.sample(engaged = true, nowMs = 100_100L))
    }

    @Test
    fun `engaging without a loss since the last connect stays quiet`() {
        connectedParked()
        assertNull(cues.sample(engaged = true, nowMs = laterMs))
    }

    @Test
    fun `loss while engaged announces at once, even after a silent loss`() {
        connectedParked()
        assertNull(cues.lost(laterMs))
        assertNull(cues.ready())
        assertEquals(BoardLinkCue.READY, cues.sample(engaged = true, nowMs = laterMs + 1_000L))

        assertEquals(BoardLinkCue.OFF, cues.lost(laterMs + 2_000L))
        assertNull(cues.parkedOffDueAtMs)
        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.sample(engaged = true, nowMs = laterMs + 3_000L))
    }

    @Test
    fun `loss shortly after stepping off still counts as riding`() {
        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.sample(engaged = true, nowMs = 10_000L))
        assertNull(cues.sample(engaged = false, nowMs = 11_000L))

        assertEquals(BoardLinkCue.OFF, cues.lost(10_000L + RECENTLY_ENGAGED_MS - 1))
        assertEquals(BoardLinkCue.ON, cues.ready())
        assertNull(cues.sample(engaged = false, nowMs = 50_000L))
        assertNull(cues.lost(10_000L + RECENTLY_ENGAGED_MS + 20_000L))
        assertEquals(10_000L + RECENTLY_ENGAGED_MS + 20_000L + PARKED_OFF_DELAY_MS, cues.parkedOffDueAtMs)
    }

    @Test
    fun `parked link down past the delay announces once, then stays quiet until engaged`() {
        connectedParked()
        assertNull(cues.lost(laterMs))
        assertEquals(laterMs + PARKED_OFF_DELAY_MS, cues.parkedOffDueAtMs)
        assertNull(cues.parkedOffDue(laterMs + PARKED_OFF_DELAY_MS - 1))
        assertEquals(BoardLinkCue.OFF, cues.parkedOffDue(laterMs + PARKED_OFF_DELAY_MS))
        assertNull(cues.parkedOffDue(laterMs + PARKED_OFF_DELAY_MS))

        assertNull(cues.ready())
        assertNull(cues.lost(200_000L))
        assertNull(cues.parkedOffDueAtMs)
        assertNull(cues.ready())
        assertNull(cues.lost(300_000L))
        assertNull(cues.failed())

        assertNull(cues.ready())
        assertEquals(BoardLinkCue.READY, cues.sample(engaged = true, nowMs = 400_000L))
        assertNull(cues.sample(engaged = false, nowMs = 401_000L))
        assertEquals(BoardLinkCue.OFF, cues.lost(402_000L))
    }

    @Test
    fun `engaging re-arms the parked announcement`() {
        connectedParked()
        parkedOff(laterMs)
        assertNull(cues.ready())
        assertEquals(BoardLinkCue.READY, cues.sample(engaged = true, nowMs = 100_000L))

        assertNull(cues.lost(100_000L + RECENTLY_ENGAGED_MS))
        assertEquals(100_000L + RECENTLY_ENGAGED_MS + PARKED_OFF_DELAY_MS, cues.parkedOffDueAtMs)
    }

    @Test
    fun `reconnect before the delay cancels the parked announcement`() {
        connectedParked()
        assertNull(cues.lost(laterMs))
        assertNull(cues.ready())
        assertNull(cues.parkedOffDueAtMs)
        assertNull(cues.parkedOffDue(laterMs + PARKED_OFF_DELAY_MS))
    }

    @Test
    fun `stale timer from an earlier loss does not fire early for a later one`() {
        connectedParked()
        assertNull(cues.lost(laterMs))
        assertNull(cues.ready())
        assertNull(cues.lost(laterMs + 20_000L))
        assertNull(cues.parkedOffDue(laterMs + PARKED_OFF_DELAY_MS))
        assertEquals(BoardLinkCue.OFF, cues.parkedOffDue(laterMs + 20_000L + PARKED_OFF_DELAY_MS))
    }

    @Test
    fun `a failed session announces an unannounced loss once`() {
        connectedParked()
        assertNull(cues.lost(laterMs))
        assertEquals(BoardLinkCue.OFF, cues.failed())
        assertNull(cues.parkedOffDueAtMs)
        assertNull(cues.failed())
    }

    @Test
    fun `controller schedules parked off timer and cancels on reset`() {
        val scheduler = TestScheduler()
        var now = 0L
        val emitted = mutableListOf<BoardLinkCue>()
        val controller = BoardLinkCueController(
            scheduler = scheduler,
            elapsedMs = { now },
            onCue = { emitted += it },
        )

        controller.ready()
        assertEquals(listOf(BoardLinkCue.ON), emitted)
        now = laterMs
        controller.lost()
        assertEquals(listOf(BoardLinkCue.ON), emitted)
        now += PARKED_OFF_DELAY_MS
        scheduler.advance(PARKED_OFF_DELAY_MS)
        assertEquals(listOf(BoardLinkCue.ON, BoardLinkCue.OFF), emitted)

        controller.reset()
        controller.ready()
        now += 1_000L
        controller.lost()
        controller.reset()
        now += PARKED_OFF_DELAY_MS
        scheduler.advance(PARKED_OFF_DELAY_MS)
        assertEquals(listOf(BoardLinkCue.ON, BoardLinkCue.OFF, BoardLinkCue.ON), emitted)
    }
}
