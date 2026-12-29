package expo.modules.vescapecore.location

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/location/SimulatedGpsSourceTests.swift
 */
class SimulatedGpsSourceTest {
    @Test
    fun `replay always owns GPS even when world is active`() {
        assertEquals(
            SimulatedGpsSource.Replay,
            resolveSimulatedGpsSource(
                replayActive = true,
                virtualBoardActive = false,
                realBoardActive = false,
                worldGpsActive = true,
            ),
        )
    }

    @Test
    fun `real BLE board session always uses OS GPS even when hub world is active`() {
        assertEquals(
            SimulatedGpsSource.Os,
            resolveSimulatedGpsSource(
                replayActive = false,
                virtualBoardActive = false,
                realBoardActive = true,
                worldGpsActive = true,
            ),
        )
    }

    @Test
    fun `virtual board holds world GPS while world state is pending and releases on explicit false`() {
        assertEquals(
            SimulatedGpsSource.World,
            resolveSimulatedGpsSource(
                replayActive = false,
                virtualBoardActive = true,
                realBoardActive = false,
                worldGpsActive = null,
            ),
        )
        assertEquals(
            SimulatedGpsSource.Os,
            resolveSimulatedGpsSource(
                replayActive = false,
                virtualBoardActive = true,
                realBoardActive = false,
                worldGpsActive = false,
            ),
        )
    }

    @Test
    fun `idle app keeps world GPS when hub world is active and uses OS otherwise`() {
        assertEquals(
            SimulatedGpsSource.World,
            resolveSimulatedGpsSource(
                replayActive = false,
                virtualBoardActive = false,
                realBoardActive = false,
                worldGpsActive = true,
            ),
        )
        assertEquals(
            SimulatedGpsSource.Os,
            resolveSimulatedGpsSource(
                replayActive = false,
                virtualBoardActive = false,
                realBoardActive = false,
                worldGpsActive = null,
            ),
        )
        assertEquals(
            SimulatedGpsSource.Os,
            resolveSimulatedGpsSource(
                replayActive = false,
                virtualBoardActive = false,
                realBoardActive = false,
                worldGpsActive = false,
            ),
        )
    }

    @Test
    fun `virtual heading is suppressed during real board and replay sessions`() {
        assertEquals(
            null,
            resolveVirtualHeading(rawHeadingDeg = 90.0, replayActive = false, realBoardActive = true),
        )
        assertEquals(
            null,
            resolveVirtualHeading(rawHeadingDeg = 90.0, replayActive = true, realBoardActive = false),
        )
        assertEquals(
            90.0,
            resolveVirtualHeading(rawHeadingDeg = 90.0, replayActive = false, realBoardActive = false),
        )
    }
}
