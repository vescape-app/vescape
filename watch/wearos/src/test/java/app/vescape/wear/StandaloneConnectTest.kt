package app.vescape.wear

import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.standalone.StandaloneBoard
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StandaloneConnectTest {
    private val floatboard = board("a", "AA:BB:CC:DD:EE:01")
    private val spare = board("b", "aa:bb:cc:dd:ee:02")

    private fun board(id: String, bleId: String?) =
        StandaloneBoard(id = id, name = "Board $id", bleId = bleId, transport = BoardTransport.Direct, linkIdentity = LinkIdentity())

    private fun facts(
        nowMs: Long = 20_000,
        lastPhoneFrameAtMs: Long? = null,
        riding: Boolean = false,
        radio: StandaloneRadio = StandaloneRadio.READY,
        boards: List<StandaloneBoard> = listOf(floatboard),
        seenAtMs: Map<String, Long> = mapOf("AA:BB:CC:DD:EE:01" to 19_000L),
    ) = StandaloneConnectFacts(nowMs, watchingSinceMs = 10_000, lastPhoneFrameAtMs, riding, radio, boards, seenAtMs)

    @Test
    fun `offers the advertising Board once the phone has been silent`() {
        assertEquals(StandaloneOffer.Connect(listOf(floatboard)), standaloneOffer(facts()))
        assertEquals(StandaloneOffer.Hidden, standaloneOffer(facts(lastPhoneFrameAtMs = 20_001 - PHONE_SILENT_MS)))
        assertEquals(
            StandaloneOffer.Connect(listOf(floatboard)),
            standaloneOffer(facts(lastPhoneFrameAtMs = 20_000 - PHONE_SILENT_MS)),
        )
    }

    @Test
    fun `nothing is offered or scanned while the phone takes the Board over`() {
        val handingOver = facts().copy(handingOver = true)
        assertEquals(StandaloneOffer.Hidden, standaloneOffer(handingOver))
        assertTrue(handingOver.scanAddresses.isEmpty())
    }

    @Test
    fun `silence counts from when the watch started looking`() {
        val justOpened = facts(nowMs = 10_000 + PHONE_SILENT_MS - 1, lastPhoneFrameAtMs = 1_000)
        assertTrue(justOpened.scanAddresses.isEmpty())
        assertEquals(StandaloneOffer.Hidden, standaloneOffer(justOpened))
        assertEquals(setOf("AA:BB:CC:DD:EE:01"), justOpened.copy(nowMs = 10_000 + PHONE_SILENT_MS).scanAddresses)
    }

    @Test
    fun `a Board that stopped advertising is withdrawn`() {
        val seen = mapOf(bleAddress(floatboard.bleId)!! to 20_000 - BOARD_SEEN_MS)
        assertEquals(StandaloneOffer.Connect(listOf(floatboard)), standaloneOffer(facts(seenAtMs = seen)))
        assertEquals(StandaloneOffer.Hidden, standaloneOffer(facts(nowMs = 20_001, seenAtMs = seen)))
        assertEquals(StandaloneOffer.Hidden, standaloneOffer(facts(seenAtMs = emptyMap())))
    }

    @Test
    fun `several nearby Boards become a picker without the ones out of range or without an address`() {
        val boards = listOf(floatboard, spare, board("c", "AA:BB:CC:DD:EE:03"), board("d", null))
        val seen = listOf(floatboard, spare).associate { bleAddress(it.bleId)!! to 19_500L }
        assertEquals(
            StandaloneOffer.Connect(listOf(floatboard, spare)),
            standaloneOffer(facts(boards = boards, seenAtMs = seen)),
        )
    }

    @Test
    fun `a blocked radio asks for access instead of scanning`() {
        val blocked = facts(radio = StandaloneRadio.PERMISSION_MISSING, seenAtMs = emptyMap())
        assertTrue(blocked.scanAddresses.isEmpty())
        assertEquals(StandaloneOffer.Blocked(StandaloneRadio.PERMISSION_MISSING), standaloneOffer(blocked))
        assertEquals(StandaloneOffer.Hidden, standaloneOffer(blocked.copy(boards = listOf(board("d", null)))))
    }

    @Test
    fun `nothing is offered while a standalone ride is running`() {
        val riding = facts(riding = true)
        assertTrue(riding.scanAddresses.isEmpty())
        assertEquals(StandaloneOffer.Hidden, standaloneOffer(riding))
    }

    @Test
    fun `scans only for well formed addresses of configured Boards`() {
        assertEquals("AA:BB:CC:DD:EE:02", bleAddress("aa:bb:cc:dd:ee:02"))
        assertNull(bleAddress("4D2C9A3E-0000-1000-8000-00805F9B34FB"))
        assertNull(bleAddress("AA:BB:CC:DD:EE"))
        assertNull(bleAddress(null))

        val boards = listOf(floatboard, spare, board("c", "not-an-address"), board("d", null))
        assertEquals(setOf("AA:BB:CC:DD:EE:01", "AA:BB:CC:DD:EE:02"), facts(boards = boards).scanAddresses)
        assertTrue(facts(boards = boards.takeLast(2)).scanAddresses.isEmpty())
    }

    @Test
    fun `the scan follows the configuration without starting empty or beating the budget`() {
        val one = setOf("AA:BB:CC:DD:EE:01")
        val two = one + "AA:BB:CC:DD:EE:02"
        assertEquals(PresenceScanStep.STOP, presenceScanStep(running = null, wanted = emptySet(), budgetDelayMs = 0))
        assertEquals(PresenceScanStep.RESTART, presenceScanStep(running = null, wanted = one, budgetDelayMs = 0))
        assertEquals(PresenceScanStep.KEEP, presenceScanStep(running = one, wanted = one, budgetDelayMs = 0))
        assertEquals(PresenceScanStep.KEEP, presenceScanStep(running = one, wanted = two, budgetDelayMs = 5_000))
        assertEquals(PresenceScanStep.RESTART, presenceScanStep(running = one, wanted = two, budgetDelayMs = 0))
        assertEquals(PresenceScanStep.STOP, presenceScanStep(running = two, wanted = emptySet(), budgetDelayMs = 5_000))
    }
}
