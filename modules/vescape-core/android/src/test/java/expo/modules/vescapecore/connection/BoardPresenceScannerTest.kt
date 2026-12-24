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

/** @parity /modules/vescape-core/ios/connection/BoardPresenceScannerTests.swift */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class BoardPresenceScannerTest {
    private val radio = FakeRadio(RuntimeEnvironment.getApplication())
    private val budget = ScanBudget()
    private val seen = mutableListOf<String>()
    private var blind = 0
    private lateinit var scanner: BoardPresenceScanner

    @Before
    fun setUp() {
        radio.setLocationGranted(true)
        scanner = BoardPresenceScanner(
            RuntimeEnvironment.getApplication(),
            Handler(Looper.getMainLooper()),
            budget,
            onSeen = { seen += it },
            onBlind = { blind += 1 },
        )
    }

    @After
    fun tearDown() = scanner.watch(emptySet())

    @Test
    fun `sightings report the watched id whatever its case`() {
        val watched = setOf(BOARD.lowercase(), "BB:BB:BB:BB:BB:BB")
        scanner.watch(watched)
        elapse(1)
        val callbacks = radio.callbacks

        radio.advertise(BOARD)
        radio.advertise("CC:CC:CC:CC:CC:CC")
        radio.advertise("BB:BB:BB:BB:BB:BB")
        assertEquals(watched.toList(), seen)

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
    }

    private fun elapse(seconds: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(seconds))

    private fun startsInWindow(): Int = ScanBudget::class.java.getDeclaredField("startsAtMs")
        .apply { isAccessible = true }
        .let { (it.get(budget) as ArrayDeque<*>).size }
}
