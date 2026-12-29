package expo.modules.vescapecore.connection

import android.os.Handler
import android.os.Looper
import java.time.Duration
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

private const val BOARD = "AA:AA:AA:AA:AA:AA"
private const val OTHER = "BB:BB:BB:BB:BB:BB"

/** @parity /modules/vescape-core/ios/connection/BoardPresenceScannerTests.swift */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class BoardPresenceScannerTest {
    private val radio = FakeRadio(RuntimeEnvironment.getApplication())
    private val budget = ScanBudget()
    private val seen = mutableListOf<String>()
    private var blind = 0
    private var bluetoothOff = 0
    private lateinit var scanner: BoardPresenceScanner

    @Before
    fun setUp() {
        radio.setLocationGranted(true)
        scanner = BoardPresenceScanner(
            RuntimeEnvironment.getApplication(),
            Handler(Looper.getMainLooper()),
            budget,
            object : BoardPresenceScanner.Listener {
                override fun onSeen(bleId: String, rssi: Int) {
                    seen += "$bleId $rssi"
                }

                override fun onWithdrawn(bleId: String) = Unit

                override fun onBluetoothOff() {
                    bluetoothOff += 1
                }

                override fun onBlind() {
                    blind += 1
                }
            },
        )
    }

    @After
    fun tearDown() = scanner.watch(emptySet())

    @Test
    fun `sightings report every watched Board whatever the case of its id`() {
        scanner.watch(setOf(BOARD.lowercase(), OTHER))
        elapse(1)
        val callbacks = radio.callbacks

        radio.advertise(BOARD)
        radio.advertise("CC:CC:CC:CC:CC:CC")
        radio.advertise(OTHER, rssi = -80)
        assertEquals(listOf("$BOARD -50", "$OTHER -80"), seen)

        scanner.watch(emptySet())
        radio.advertise(BOARD, callbacks)
        assertEquals(2, seen.size)
        assertEquals(0, radio.scans)
    }

    @Test
    fun `flapping visibility leaves scan starts for other scans`() {
        repeat(20) {
            scanner.watch(setOf(BOARD))
            elapse(1)
            scanner.watch(emptySet())
        }
        assertEquals(3, startsInWindow())

        scanner.watch(setOf(BOARD))
        elapse(1)
        assertEquals(0, radio.scans)
        elapse(30)
        assertEquals(1, radio.scans)
    }

    @Test
    fun `changing the watched Boards keeps the running scan`() {
        scanner.watch(setOf(BOARD))
        elapse(1)
        val running = radio.callbacks

        repeat(10) {
            scanner.watch(setOf(BOARD, OTHER))
            scanner.watch(setOf(OTHER))
            scanner.retry()
            elapse(1)
        }
        assertEquals(running, radio.callbacks)
        assertEquals(1, startsInWindow())
        radio.advertise(BOARD)
        radio.advertise(OTHER)
        assertEquals(listOf("$OTHER -50"), seen)
    }

    @Test
    fun `the scan gives way to a discovery scan and returns after it`() {
        scanner.watch(setOf(BOARD))
        elapse(1)

        budget.discoveryStarted(this)
        elapse(60)
        assertEquals(0, radio.scans)

        budget.discoveryStopped(this)
        elapse(1)
        assertEquals(1, radio.scans)
    }

    @Test
    fun `a missing scanner counts as a failed scan`() {
        scanner.watch(setOf(BOARD))
        radio.setScannerMissing(true)
        elapse(20)
        assertEquals(1, blind)
        radio.setScannerMissing(false)
    }

    @Test
    fun `old scan starts are forgotten`() {
        repeat(20) {
            budget.recordStart()
            elapse(10)
        }
        assertEquals(3, startsInWindow())
    }

    @Test
    fun `the scan renews before Android downgrades it`() {
        scanner.watch(setOf(BOARD))
        elapse(1)
        val first = radio.callbacks

        elapse(9 * 60)
        assertEquals(1, radio.scans)
        assertEquals(false, first == radio.callbacks)
    }

    @Test
    fun `a renewal without scan budget keeps the old scan until it can start a new one`() {
        scanner.watch(setOf(BOARD))
        elapse(1)
        val first = radio.callbacks
        elapse(8 * 60 - 2)
        repeat(3) { budget.recordStart() }

        repeat(25) {
            elapse(1)
            assertEquals(first, radio.callbacks)
        }
        elapse(10)
        assertEquals(1, radio.scans)
        assertEquals(false, first == radio.callbacks)
    }

    @Test
    fun `Bluetooth going off is reported and the scan returns with it`() {
        scanner.watch(setOf(BOARD))
        elapse(1)
        radio.setBluetoothOn(false)
        assertEquals(1, bluetoothOff)
        assertEquals(0, radio.scans)

        radio.setBluetoothOn(true)
        elapse(1)
        assertEquals(1, radio.scans)
    }

    @Test
    fun `Location going off while another scan runs is blind at once`() {
        val discovery = Any()
        scanner.watch(setOf(BOARD))
        elapse(1)
        budget.discoveryStarted(discovery)
        assertEquals(0, radio.scans)

        radio.setLocationOn(false)
        assertEquals(1, blind)

        radio.setLocationOn(true)
        budget.discoveryStopped(discovery)
        elapse(1)
        assertEquals(1, radio.scans)
    }

    @Test
    fun `a scan that keeps failing is blind`() {
        scanner.watch(setOf(BOARD))
        elapse(1)
        repeat(2) {
            radio.failScan()
            assertEquals(0, blind)
            elapse(30)
            assertEquals(1, radio.scans)
        }
        radio.failScan()
        assertEquals(1, blind)
        elapse(60)
        assertEquals(0, radio.scans)

        scanner.retry()
        elapse(1)
        assertEquals(1, radio.scans)
    }

    private fun elapse(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))

    private fun startsInWindow(): Int = ScanBudget::class.java.getDeclaredField("startsAtMs")
        .apply { isAccessible = true }
        .let { (it.get(budget) as ArrayDeque<*>).size }
}
