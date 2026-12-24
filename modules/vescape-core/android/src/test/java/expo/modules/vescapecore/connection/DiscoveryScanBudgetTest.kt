package expo.modules.vescapecore.connection

import android.bluetooth.le.ScanCallback
import android.os.Handler
import android.os.Looper
import expo.modules.vescapecore.accessory.AccessoryDiscovery
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DiscoveryScanBudgetTest {
    private val context = RuntimeEnvironment.getApplication()
    private val radio = FakeRadio(context)
    private val budget = ScanBudget.shared
    private val accessoryErrors = mutableListOf<Any?>()
    private val boards = BoardDiscovery(context, Handler(Looper.getMainLooper()), object : BoardDiscovery.Listener {
        override fun onDevice(device: Map<String, Any?>) = Unit
        override fun onDeviceLost(id: String) = Unit
        override fun onFailure(message: String) = Unit
        override fun onStateChanged() = Unit
    })

    @After
    fun tearDown() {
        boards.stop()
        AccessoryDiscovery.stopScan()
        elapse(0)
        AccessoryDiscovery.emit = null
        assertFalse(budget.discoveryActive)
    }

    @Test
    fun `the Add Board scan holds waiting back from start to stop and counts one start`() {
        boards.start()
        assertTrue(budget.discoveryActive)
        assertEquals(1, startsInWindow())

        boards.stop()
        assertFalse(budget.discoveryActive)
    }

    @Test
    fun `the Add Board scan keeps waiting back through its retries and lets go when it fails`() {
        boards.start()
        repeat(3) {
            radio.failScan(ScanCallback.SCAN_FAILED_APPLICATION_REGISTRATION_FAILED)
            assertTrue(budget.discoveryActive)
            elapse(3)
        }
        assertEquals(4, startsInWindow())

        radio.failScan(ScanCallback.SCAN_FAILED_APPLICATION_REGISTRATION_FAILED)
        assertFalse(budget.discoveryActive)
        assertEquals("error", boards.phase)
    }

    @Test
    fun `the Add Board scan lets go while Bluetooth is off`() {
        boards.start()
        radio.setBluetoothOn(false)
        assertFalse(budget.discoveryActive)
        radio.setBluetoothOn(true)
        assertTrue(budget.discoveryActive)
    }

    @Test
    @Config(shadows = [RefusingLeScanner::class])
    fun `a refused scan start lets go`() {
        boards.start()
        assertEquals("error", boards.phase)
        assertFalse(budget.discoveryActive)

        startAccessoryScan()
        assertEquals(listOf<Any?>("bluetooth-unavailable"), accessoryErrors)
        assertFalse(budget.discoveryActive)
    }

    @Test
    fun `a failed Accessory scan lets go`() {
        startAccessoryScan()
        assertTrue(budget.discoveryActive)

        radio.failScan()
        assertEquals(listOf<Any?>("scan-failed"), accessoryErrors)
        assertFalse(budget.discoveryActive)
    }

    private fun startAccessoryScan() {
        AccessoryDiscovery.emit = { event, payload ->
            if (event == "onAccessoryScanError") accessoryErrors += payload["error"]
        }
        AccessoryDiscovery.startScan(context)
        elapse(0)
    }

    private fun elapse(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))

    private fun startsInWindow(): Int = ScanBudget::class.java.getDeclaredField("startsAtMs")
        .apply { isAccessible = true }
        .let { (it.get(budget) as ArrayDeque<*>).size }
}
