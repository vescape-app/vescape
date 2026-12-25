package app.vescape.core.remote

import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.REMOTE_TILT_CENTER
import app.vescape.core.protocol.buildRemoteTiltCommand

import app.vescape.core.runtime.TestScheduler
import kotlin.math.roundToInt
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RemoteTiltControllerTest {
  private val scheduler = TestScheduler()
  private val sent = mutableListOf<ByteArray>()
  private var transport: BoardTransport? = BoardTransport.Direct
  private var speedKmh: Double? = 0.0

  private fun controller() =
    RemoteTiltController(
      scheduler = scheduler,
      transport = { transport },
      send = { payload, _ -> sent.add(payload); true },
      speedKmh = { speedKmh },
    )

  private fun tilt(value: Int) = buildRemoteTiltCommand(BoardTransport.Direct, value)

  private fun decayValue(from: Int, steps: Int, tick: Int): Int =
    if (tick >= steps) REMOTE_TILT_CENTER
    else (from + (REMOTE_TILT_CENTER - from) * (tick.toDouble() / steps)).roundToInt()

  @Test
  fun holdSendsImmediatelyThenRepeatsLatestValue() {
    val controller = controller()

    assertTrue(controller.hold(200))
    assertEquals(1, sent.size)
    assertArrayEquals(tilt(200), sent[0])

    scheduler.advance(100)
    assertEquals(2, sent.size)
    assertArrayEquals(tilt(200), sent[1])
  }

  @Test
  fun rapidHoldUpdatesCoalesceToLatestWithoutFloodingWrites() {
    val controller = controller()

    controller.hold(140)
    controller.hold(160)
    controller.hold(200)
    assertEquals(1, sent.size)

    scheduler.advance(100)
    assertEquals(2, sent.size)
    assertArrayEquals(tilt(200), sent[1])
  }

  @Test
  fun releaseEasesLinearlyToNeutralThenStops() {
    val controller = controller()
    val from = 255
    val steps = 4

    assertTrue(controller.release(from, 400))
    assertArrayEquals(tilt(from), sent[0])

    scheduler.advance(400)
    assertArrayEquals(tilt(decayValue(from, steps, 1)), sent[1])
    assertArrayEquals(tilt(REMOTE_TILT_CENTER), sent.last())
    assertEquals(5, sent.size)

    scheduler.advance(200)
    assertEquals(5, sent.size)
  }

  @Test
  fun holdThenReleaseEasesFromHeldValue() {
    val controller = controller()
    controller.hold(255)
    assertEquals(1, sent.size)

    controller.release(255, 400)
    assertEquals(1, sent.size)

    scheduler.advance(400)
    assertArrayEquals(tilt(REMOTE_TILT_CENTER), sent.last())
  }

  @Test
  fun releaseWithSubTickDurationSnapsToNeutral() {
    val controller = controller()
    controller.hold(200)
    sent.clear()

    assertTrue(controller.release(200, 50))
    assertEquals(1, sent.size)
    assertArrayEquals(tilt(REMOTE_TILT_CENTER), sent[0])

    scheduler.advance(200)
    assertEquals(1, sent.size)
  }

  @Test
  fun distanceReturnFollowsMetresRiddenAndWaitsWhileStoppedOrStale() {
    val controller = controller()
    assertTrue(controller.releaseOverDistance(255, 10.0, delayMs = 200))
    assertEquals(RemoteTiltPhase.Decaying, controller.phase)
    assertEquals(RemoteTiltDistanceProgress(200, 0.0, 10.0), controller.distanceProgress)

    speedKmh = 36.0
    scheduler.advance(200)
    assertEquals(255, controller.currentValue)

    scheduler.advance(300)
    assertEquals(3.0, controller.distanceProgress!!.travelledM, 1e-9)
    assertEquals(decayValue(255, 10, 3), controller.currentValue)

    for (paused in listOf(0.0, null)) {
      speedKmh = paused
      scheduler.advance(5_000)
      assertEquals(decayValue(255, 10, 3), controller.currentValue)
      assertArrayEquals(tilt(decayValue(255, 10, 3)), sent.last())
    }

    speedKmh = -36.0
    scheduler.advance(800)
    assertEquals(RemoteTiltPhase.Idle, controller.phase)
    assertEquals(null, controller.distanceProgress)
    assertArrayEquals(tilt(REMOTE_TILT_CENTER), sent.last())
  }

  @Test
  fun cancelReplacesADistanceReturnWithATimedOneWhileStopped() {
    val controller = controller()
    controller.releaseOverDistance(255, 100.0)
    scheduler.advance(1_000)

    assertTrue(controller.cancel())
    assertEquals(null, controller.distanceProgress)
    scheduler.advance(600)
    assertEquals(RemoteTiltPhase.Idle, controller.phase)
  }

  @Test
  fun distanceReturnBelowAMetreSnapsToNeutral() {
    val controller = controller()
    controller.hold(200)

    controller.releaseOverDistance(200, 0.5)
    assertEquals(RemoteTiltPhase.Idle, controller.phase)
    assertArrayEquals(tilt(REMOTE_TILT_CENTER), sent.last())
  }

  @Test
  fun stopSnapsToNeutralAndCancelsRepeat() {
    val controller = controller()
    controller.hold(200)
    sent.clear()

    assertTrue(controller.stop())
    assertEquals(1, sent.size)
    assertArrayEquals(tilt(REMOTE_TILT_CENTER), sent[0])

    scheduler.advance(200)
    assertEquals(1, sent.size)
  }

  @Test
  fun cancelEasesLockedTiltBackToNeutralInsteadOfSnapping() {
    val controller = controller()
    controller.lock(255)
    sent.clear()

    assertTrue(controller.cancel())
    assertTrue(sent.isEmpty())
    assertEquals(RemoteTiltPhase.Decaying, controller.phase)
    assertEquals(600L, controller.decayProgress?.totalMs)

    scheduler.advance(100)
    assertTrue(controller.currentValue in (REMOTE_TILT_CENTER + 1) until 255)

    scheduler.advance(500)
    assertArrayEquals(tilt(REMOTE_TILT_CENTER), sent.last())
    assertEquals(REMOTE_TILT_CENTER, controller.currentValue)
    assertNotEquals(RemoteTiltPhase.Locked, controller.phase)
    assertEquals(RemoteTiltPhase.Idle, controller.phase)
  }

  @Test
  fun cancelAtNeutralStopsImmediately() {
    val controller = controller()
    controller.lock(REMOTE_TILT_CENTER)
    sent.clear()

    assertTrue(controller.cancel())
    assertArrayEquals(tilt(REMOTE_TILT_CENTER), sent.single())
    assertEquals(RemoteTiltPhase.Idle, controller.phase)
  }

  @Test
  fun exposesCommandedValueAndLockState() {
    val controller = controller()
    assertEquals(REMOTE_TILT_CENTER, controller.currentValue)
    assertNotEquals(RemoteTiltPhase.Locked, controller.phase)

    controller.lock(200)
    assertEquals(200, controller.currentValue)
    assertEquals(RemoteTiltPhase.Locked, controller.phase)

    controller.hold(160)
    assertEquals(160, controller.currentValue)
    assertNotEquals(RemoteTiltPhase.Locked, controller.phase)

    controller.lock(255)
    assertEquals(RemoteTiltPhase.Locked, controller.phase)
    controller.release(255, 400)
    assertNotEquals(RemoteTiltPhase.Locked, controller.phase)
    scheduler.advance(200)
    assertTrue(controller.currentValue in REMOTE_TILT_CENTER until 255)

    scheduler.advance(400)
    assertEquals(REMOTE_TILT_CENTER, controller.currentValue)
    assertNotEquals(RemoteTiltPhase.Locked, controller.phase)
  }

  @Test
  fun stopClearsLockState() {
    val controller = controller()
    controller.lock(200)
    assertEquals(RemoteTiltPhase.Locked, controller.phase)

    controller.stop()
    assertNotEquals(RemoteTiltPhase.Locked, controller.phase)
    assertEquals(REMOTE_TILT_CENTER, controller.currentValue)
  }

  @Test
  fun holdReturnsFalseWhenNotStreamable() {
    transport = null
    val controller = controller()

    assertFalse(controller.hold(200))
    assertEquals(0, sent.size)
  }

  @Test
  fun repeatStopsWhenTransportIsLost() {
    val controller = controller()
    controller.hold(200)
    sent.clear()

    transport = null
    scheduler.advance(100)
    assertEquals(0, sent.size)

    transport = BoardTransport.Direct
    scheduler.advance(200)
    assertEquals(0, sent.size)
  }

  @Test
  fun switchingTheReturnKindMidwayStartsTheNewOneFromScratch() {
    val controller = controller()
    speedKmh = 36.0
    controller.releaseOverDistance(255, 10.0)
    scheduler.advance(500)
    val eased = controller.currentValue
    assertEquals(decayValue(255, 10, 5), eased)

    controller.release(eased, 1_000)
    assertEquals(null, controller.distanceProgress)
    assertEquals(RemoteTiltDecayProgress(0, 0, 1_000), controller.decayProgress)
    assertEquals(eased, controller.currentValue)
    scheduler.advance(500)
    assertEquals(decayValue(eased, 10, 5), controller.currentValue)

    controller.releaseOverDistance(255, 20.0)
    assertEquals(null, controller.decayProgress)
    assertEquals(RemoteTiltDistanceProgress(0, 0.0, 20.0), controller.distanceProgress)
    assertEquals(255, controller.currentValue)
  }

  @Test
  fun holdingOrLockingDuringADistanceReturnIgnoresMetresRidden() {
    for (grab in listOf(RemoteTiltController::hold, RemoteTiltController::lock)) {
      val controller = controller()
      speedKmh = 36.0
      controller.releaseOverDistance(255, 10.0)
      scheduler.advance(300)

      assertTrue(grab(controller, 200))
      assertEquals(null, controller.distanceProgress)
      scheduler.advance(5_000)
      assertEquals(200, controller.currentValue)
      assertArrayEquals(tilt(200), sent.last())
      controller.stop()
    }
  }

  @Test
  fun distanceReturnFromALockStartsAtZeroMetresAfterItsDelay() {
    val controller = controller()
    speedKmh = 36.0
    controller.lock(255)
    scheduler.advance(5_000)

    controller.releaseOverDistance(255, 10.0, delayMs = 200)
    assertEquals(RemoteTiltPhase.Decaying, controller.phase)
    scheduler.advance(200)
    assertEquals(RemoteTiltDistanceProgress(0, 0.0, 10.0), controller.distanceProgress)
    scheduler.advance(1_000)
    assertEquals(RemoteTiltPhase.Idle, controller.phase)
  }

  @Test
  fun switchingModesMidStreamNeverAddsASecondRepeat() {
    val controller = controller()
    speedKmh = 36.0
    controller.hold(200)
    controller.releaseOverDistance(200, 100.0)
    controller.lock(200)
    controller.release(200, 10_000)
    controller.releaseOverDistance(200, 100.0)
    sent.clear()

    scheduler.advance(1_000)
    assertEquals(10, sent.size)
  }

  @Test
  fun lostTransportEndsADistanceReturn() {
    val controller = controller()
    controller.releaseOverDistance(255, 10.0)
    transport = null
    scheduler.advance(100)
    assertEquals(RemoteTiltPhase.Idle, controller.phase)
    assertEquals(null, controller.distanceProgress)
  }
}
