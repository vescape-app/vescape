package expo.modules.vescapecore.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class PendingServiceCommandsTest {
    private fun start(name: String): PendingStart = PendingStart(
        boardConfig = SessionConfig(
            appBoardId = "b1",
            deviceId = "d1",
            deviceName = name,
            transport = null,
            pollIntervalMs = 200L,
            recordingEnabled = false,
        ),
        onSuccess = {},
        onError = { _, _ -> },
    )

    @Test
    fun `replaces clears and claims pending start atomically`() {
        val pending = PendingServiceCommands()
        val first = start("first")
        val second = start("second")

        assertNull(pending.replacePendingStart(first))
        assertSame(first, pending.replacePendingStart(second))

        pending.clearPendingStartIfSame(first)
        assertSame(second, pending.claimPendingStart())
        assertNull(pending.claimPendingStart())

        pending.replacePendingStart(first)
        pending.clearPendingStartIfSame(first)
        assertNull(pending.claimPendingStart())
    }

    @Test
    fun `sets and claims stop gps ride together url and look around`() {
        val pending = PendingServiceCommands()
        val stop = PendingStop {}
        pending.setPendingStop(stop)
        assertSame(stop, pending.claimPendingStop())
        assertNull(pending.claimPendingStop())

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
