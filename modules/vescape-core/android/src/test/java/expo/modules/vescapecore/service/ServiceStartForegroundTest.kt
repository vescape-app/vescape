package expo.modules.vescapecore.service

import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.LocationManager
import expo.modules.vescapecore.connection.BoardSessionController
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
class ServiceStartForegroundTest {
    @After
    fun tearDown() {
        BoardSessionHost.pending.setPendingGpsStart(false)
        BoardSessionHost.pending.setPendingStop(null)
    }

    @Test
    fun `a start whose GPS demand is gone goes foreground before stopping`() {
        BoardSessionHost.pending.setPendingGpsStart(true)
        assertForegroundThenStopped(Intent(ACTION_START_GPS_MONITORING))
    }

    @Test
    fun `a GPS start cancelled before it arrives still goes foreground before stopping`() {
        assertForegroundThenStopped(Intent(ACTION_START_GPS_MONITORING))
    }

    @Test
    fun `a sticky restart goes foreground before stopping`() {
        assertForegroundThenStopped(null)
    }

    @Test
    fun `notification Exit goes foreground before stopping`() {
        assertForegroundThenStopped(Intent(ACTION_EXIT_FROM_NOTIFICATION))
    }

    @Test
    fun `a companion appearance without an address goes foreground before stopping`() {
        assertForegroundThenStopped(Intent(ACTION_COMPANION_DEVICE_APPEARED))
    }

    @Test
    fun `a stop command whose stop was already handled stops the service`() {
        assertForegroundThenStopped(Intent(ACTION_STOP_SESSION))
    }

    @Test
    fun `a start command whose start was already handled stops an idle service`() {
        assertForegroundThenStopped(Intent(ACTION_START_SESSION))
    }

    @Test
    fun `a Ride Together observe start that is already gone stops an idle service`() {
        assertForegroundThenStopped(Intent(ACTION_START_RIDE_TOGETHER_OBSERVE))
    }

    @Test
    fun `notification Disconnect without a Board Session stops an idle service`() {
        assertForegroundThenStopped(Intent(ACTION_DISCONNECT_FROM_NOTIFICATION))
    }

    @Test
    fun `a stop command with active GPS demotes foreground type instead of keeping CONNECTED_DEVICE`() {
        val service = Robolectric.buildService(CoreForegroundService::class.java).get()
        val controller = BoardSessionController(service)
        CoreForegroundService::class.java.getDeclaredField("controller").apply { isAccessible = true }
            .set(service, controller)
        val gpsMonitor = BoardSessionController::class.java.getDeclaredMethod("getGpsMonitor")
            .apply { isAccessible = true }
            .invoke(controller)!!
        gpsMonitor.javaClass.getDeclaredField("locationManager").apply { isAccessible = true }
            .set(gpsMonitor, service.getSystemService(LocationManager::class.java))
        var stopCompleted = false
        BoardSessionHost.pending.setPendingStop(PendingStop { stopCompleted = true })

        service.onStartCommand(Intent(ACTION_STOP_SESSION), 0, 1)

        val shadow = shadowOf(service)
        assertTrue(stopCompleted)
        assertFalse(shadow.isStoppedBySelf)
        assertFalse(shadow.isForegroundStopped)
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION, service.foregroundServiceType)
    }

    private fun assertForegroundThenStopped(intent: Intent?) {
        val service = Robolectric.buildService(CoreForegroundService::class.java).get()
        CoreForegroundService::class.java.getDeclaredField("controller").apply { isAccessible = true }
            .set(service, BoardSessionController(service))
        service.onStartCommand(intent, 0, 1)
        val shadow = shadowOf(service)
        assertNotEquals(0, shadow.lastForegroundNotificationId)
        assertTrue(shadow.isForegroundStopped)
        assertTrue(shadow.isStoppedBySelf)
    }
}
