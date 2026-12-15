package app.vescape.core.battery

import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatterySessionTests.swift */
class ExternalBatterySessionTest {
    private val connects = mutableListOf<String>()
    private val scheduler = TestScheduler()
    private val session = ExternalBatterySession(
        scheduler = scheduler,
        nowMs = { scheduler.currentTimeMs },
        transportFor = { deviceId, _ ->
            object : ExternalBatteryTransport {
                override fun connect(listener: ExternalBatteryTransportListener) { connects += deviceId }
                override fun write(payload: ByteArray) = Unit
                override fun disconnect() = Unit
            }
        },
        log = { _, _ -> },
        onChanged = {},
    )

    private fun battery(id: String, boardId: String? = null, deviceId: String? = "device-$id", typeId: String = "ssbms") =
        ExternalBattery(id, "Battery $id", typeId, boardId, deviceId)

    private fun isConnecting(id: String) =
        (session.connection(id)?.link?.phase ?: ExternalBatteryPhase.IDLE) != ExternalBatteryPhase.IDLE

    @Test
    fun `connects only while watched or while its board is connected`() {
        session.setBatteries(listOf(battery("a", boardId = "board"), battery("b", boardId = "board"), battery("c")))
        assertTrue(connects.isEmpty())

        session.setBoardLink("board-device", null)
        assertTrue(connects.isEmpty())
        session.setBoardLink("board-device", "board")
        assertEquals(listOf("device-a", "device-b"), connects)

        session.setWatched(setOf("a", "c"))
        assertTrue(isConnecting("c"))
        session.setBoardLink(null, null)
        assertTrue(isConnecting("a"))
        assertFalse(isConnecting("b"))
        session.setWatched(emptySet())
        assertFalse(isConnecting("a"))
        assertFalse(isConnecting("c"))
    }

    @Test
    fun `going to the background keeps only batteries of the connected board`() {
        session.setBatteries(listOf(battery("a", boardId = "board"), battery("b")))
        session.setBoardLink("board-device", "board")
        session.setWatched(setOf("b"))
        assertTrue(session.startCandidate("new-device", "ssbms"))

        session.setVisible(false)
        assertTrue(isConnecting("a"))
        assertFalse(isConnecting("b"))
        assertNull(session.candidate)

        session.setVisible(true)
        assertTrue(isConnecting("b"))
    }

    @Test
    fun `opening the screen retries at once but a board change does not`() {
        session.setBatteries(listOf(battery("a", boardId = "board")))
        session.setBoardLink("board-device", "board")
        session.connection("a")?.link?.onTransportClosed(ExternalBatteryError.CONNECT_FAILED)

        session.setBoardLink("other-device", "board")
        assertEquals(1, connects.size)
        session.setWatched(setOf("a"))
        assertEquals(2, connects.size)
    }

    @Test
    fun `never opens a device the board link or another battery uses`() {
        session.setBatteries(listOf(battery("a")))
        session.setWatched(setOf("a"))
        assertFalse(session.startCandidate("device-a", "ssbms"))

        assertTrue(session.startCandidate("board-device", "ssbms"))
        session.setBoardLink("board-device", null)
        assertNull(session.candidate)
        assertFalse(session.startCandidate("board-device", "ssbms"))

        session.setBoardLink("device-a", null)
        assertFalse(isConnecting("a"))
    }

    @Test
    fun `unknown types and batteries without a device stay saved and unconnected`() {
        session.setBatteries(listOf(battery("a", typeId = "future"), battery("b", deviceId = null)))
        session.setWatched(setOf("a", "b"))
        assertEquals(2, session.batteries.size)
        assertTrue(connects.isEmpty())
        assertFalse(session.startCandidate("new-device", "future"))
    }

    @Test
    fun `saving a candidate keeps its connection`() {
        session.startCandidate("device-a", "ssbms")
        val link = session.candidate?.link
        session.setWatched(setOf("a"))
        session.adoptCandidate("a")
        session.setBatteries(listOf(battery("a")))

        assertNull(session.candidate)
        assertSame(link, session.connection("a")?.link)
        assertTrue(isConnecting("a"))
        assertEquals(listOf("device-a"), connects)
    }

    @Test
    fun `a removed or relinked battery drops its old connection`() {
        session.setBatteries(listOf(battery("a"), battery("b")))
        session.setWatched(setOf("a", "b"))
        val removed = session.connection("a")?.link
        val relinked = session.connection("b")?.link

        session.setBatteries(listOf(battery("b", deviceId = "replacement")))
        assertNull(session.connection("a"))
        assertEquals(ExternalBatteryPhase.IDLE, removed?.phase)
        assertEquals(ExternalBatteryPhase.IDLE, relinked?.phase)
        assertEquals("replacement", connects.last())
    }
}
