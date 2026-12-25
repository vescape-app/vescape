package app.vescape.wear

import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.standalone.StandaloneBoard
import app.vescape.core.standalone.StandaloneColdState
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneSettings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class StandaloneConfigTest {
    private fun config(revision: Long, vararg batteries: Pair<String, StandaloneLastBattery?>) = StandaloneColdState(
        revision = revision,
        generatedAtMs = revision,
        selectedBoardId = null,
        settings = StandaloneSettings(),
        boards = batteries.map { (id, battery) ->
            StandaloneBoard(
                id = id,
                name = "$id r$revision",
                transport = BoardTransport.Direct,
                linkIdentity = LinkIdentity(),
                lastBattery = battery,
            )
        },
    )

    private fun battery(percent: Double, at: Long) = StandaloneLastBattery(percent = percent, at = at)
    private fun StandaloneColdState.battery(id: String) = boards.single { it.id == id }.lastBattery

    @Test
    fun `an older phone revision never replaces the stored one`() {
        val stored = config(5, "a" to battery(50.0, 100))
        assertSame(stored, mergeStandaloneConfig(stored, config(4, "a" to battery(90.0, 900))))
    }

    @Test
    fun `a newer revision replaces Boards but keeps the newest last battery of each`() {
        val stored = config(5, "a" to battery(50.0, 300), "b" to battery(60.0, 100), "gone" to battery(10.0, 999))
        val merged = mergeStandaloneConfig(
            stored,
            config(6, "a" to battery(80.0, 200), "b" to battery(70.0, 200), "new" to null),
        )
        assertEquals(listOf("a r6", "b r6", "new r6"), merged.boards.map { it.name })
        assertEquals(battery(50.0, 300), merged.battery("a"))
        assertEquals(battery(70.0, 200), merged.battery("b"))
        assertEquals(null, merged.battery("new"))
    }

    @Test
    fun `a ride reading only moves the last battery forward`() {
        val stored = config(5, "a" to battery(50.0, 300), "b" to null)
        assertEquals(battery(40.0, 301), withLastBattery(stored, "a", battery(40.0, 301)).battery("a"))
        assertEquals(battery(50.0, 300), withLastBattery(stored, "a", battery(40.0, 299)).battery("a"))
        assertEquals(null, withLastBattery(stored, "a", battery(40.0, 301)).battery("b"))
    }
}
