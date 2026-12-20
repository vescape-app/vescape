package expo.modules.vescapecore.service

import expo.modules.vescapecore.connection.BoardSessionController
import org.junit.After
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class GpsServiceStartTest {
    @After
    fun tearDown() {
        BoardSessionHost.pending.setPendingGpsStart(false)
    }

    @Test
    fun `a start whose GPS demand is gone goes foreground before stopping`() {
        BoardSessionHost.pending.setPendingGpsStart(true)
        assertForegroundThenStopped()
    }

    @Test
    fun `a start cancelled before it arrives still goes foreground before stopping`() {
        assertForegroundThenStopped()
    }

    private fun assertForegroundThenStopped() {
        val service = Robolectric.buildService(CoreForegroundService::class.java).get()
        BoardSessionController(service).consumePendingGpsStart()
        val shadow = shadowOf(service)
        assertNotEquals(0, shadow.lastForegroundNotificationId)
        assertTrue(shadow.isForegroundStopped)
        assertTrue(shadow.isStoppedBySelf)
    }
}
