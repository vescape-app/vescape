package expo.modules.vescapecore.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingServiceCommandsTest {
    @Test
    fun `sets and claims gps ride together url and look around`() {
        val pending = PendingServiceCommands()
        assertFalse(pending.isPendingGpsStart())
        pending.setPendingGpsStart(true)
        assertTrue(pending.isPendingGpsStart())
        assertTrue(pending.claimPendingGpsStart())
        assertFalse(pending.isPendingGpsStart())
        assertFalse(pending.claimPendingGpsStart())

        pending.setPendingRideTogetherUrl("wss://example.test/ws")
        assertEquals("wss://example.test/ws", pending.claimPendingRideTogetherUrl())
        assertNull(pending.claimPendingRideTogetherUrl())

        assertFalse(pending.isLookAroundRequested())
        pending.setLookAroundRequested(true)
        assertTrue(pending.isLookAroundRequested())
        pending.setLookAroundRequested(false)
        assertFalse(pending.isLookAroundRequested())
    }
}
