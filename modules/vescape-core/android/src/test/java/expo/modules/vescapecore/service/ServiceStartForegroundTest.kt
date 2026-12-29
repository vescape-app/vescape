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
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ServiceStartForegroundTest {
    private var service: CoreForegroundService? = null

    @After
    fun tearDown() {
        BoardSessionHost.pending.setPendingGpsStart(false)
        service?.let(BoardSessionHost::detach)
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
    fun `an Auto start that was already refused goes foreground before stopping`() {
        assertForegroundThenStopped(Intent(ACTION_COMPANION_DEVICE_APPEARED))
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
    fun `a disconnect with active GPS demotes foreground type instead of keeping CONNECTED_DEVICE`() {
        val service = attachedService().also { service = it }
        val controller = service.controller
        val gpsMonitor = BoardSessionController::class.java.getDeclaredMethod("getGpsMonitor")
            .apply { isAccessible = true }
            .invoke(controller)!!
        gpsMonitor.javaClass.getDeclaredField("locationManager").apply { isAccessible = true }
            .set(gpsMonitor, service.getSystemService(LocationManager::class.java))

        service.onStartCommand(Intent(ACTION_DISCONNECT_FROM_NOTIFICATION), 0, 1)

        val shadow = shadowOf(service)
        assertFalse(shadow.isStoppedBySelf)
        assertFalse(shadow.isForegroundStopped)
        assertEquals(ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION, service.foregroundServiceType)
    }

    private fun assertForegroundThenStopped(intent: Intent?) {
        val service = attachedService().also { service = it }
        service.onStartCommand(intent, 0, 1)
        val shadow = shadowOf(service)
        assertNotEquals(0, shadow.lastForegroundNotificationId)
        assertTrue(shadow.isForegroundStopped)
        assertTrue(shadow.isStoppedBySelf)
    }
}
