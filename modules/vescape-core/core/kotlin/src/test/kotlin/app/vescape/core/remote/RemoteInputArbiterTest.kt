package app.vescape.core.remote

import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.BOARD_MOVE_INPUT_MAX
import app.vescape.core.protocol.BoardMoveGeneration
import app.vescape.core.protocol.REMOTE_TILT_CENTER
import app.vescape.core.protocol.buildBoardMoveCommand
import app.vescape.core.protocol.buildRemoteTiltCommand
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/remote/RemoteInputArbiterTests.swift
 */
class RemoteInputArbiterTest {
    private val scheduler = TestScheduler()
    private val sent = mutableListOf<ByteArray>()
    private var transport: BoardTransport? = BoardTransport.Direct
    private var canMove = true

    private val tilt = RemoteTiltController(
        scheduler = scheduler,
        transport = { transport },
        send = { payload, _ -> sent.add(payload); true },
    )
    private val move = BoardMoveController(
        scheduler = scheduler,
        transport = { transport },
        canMove = { canMove },
        generation = { BoardMoveGeneration.Remote },
        send = { payload, _ -> sent.add(payload); true },
    )
    private var sensorBound = false
    private val arbiter = RemoteInputArbiter(
        tilt = tilt,
        move = move,
        nowMs = { scheduler.currentTimeMs },
        sensorBound = { sensorBound },
    )

    private fun tiltPacket(value: Int) = buildRemoteTiltCommand(BoardTransport.Direct, value)

    private fun movePacket(input: Int) =
        buildBoardMoveCommand(BoardTransport.Direct, BoardMoveGeneration.Remote, input)

    private fun settleSensorAt(target: Int) {
        repeat(12) {
            arbiter.sensorDrive(target)
            scheduler.advance(100)
        }
        assertEquals(target, arbiter.sensorCommand)
    }

    @Test
    fun sensorRampsToItsTargetInsteadOfSteppingToIt() {
        arbiter.sensorDrive(255)
        val first = arbiter.sensorCommand
        assertTrue("first command must leave neutral", first > REMOTE_TILT_CENTER)
        assertTrue("first command must not be the full swing", first < 255)

        settleSensorAt(255)
    }

    @Test
    fun sensorFollowsItsReadingsOnceRamped() {
        settleSensorAt(200)

        scheduler.advance(100)
        arbiter.sensorDrive(198)
        assertEquals(198, arbiter.sensorCommand)
    }

    @Test
    fun manualTiltIsRefusedWhileTheSensorIsDriving() {
        settleSensorAt(200)
        val before = sent.size

        assertFalse(arbiter.manualHold(40))
        assertFalse(arbiter.manualLock(40))
        assertFalse(arbiter.manualRelease(40, 1_000))
        assertEquals("a refused manual command writes nothing", before, sent.size)
        assertEquals(RemoteInputOwner.SENSOR, arbiter.owner)
    }

    @Test
    fun sensorIsRefusedWhileBoardMoveHoldsTheSlot() {
        assertTrue(arbiter.startMove(BOARD_MOVE_INPUT_MAX))
        sent.clear()

        assertFalse(arbiter.sensorDrive(255))
        assertEquals(RemoteInputOwner.MOVE, arbiter.owner)

        scheduler.advance(300)
        assertTrue(sent.isNotEmpty())
        assertTrue(sent.all { it.contentEquals(movePacket(BOARD_MOVE_INPUT_MAX)) })
    }

    @Test
    fun boardMoveIsNotOverwrittenByAPendingSensorDecay() {
        settleSensorAt(255)
        arbiter.sensorRelease()
        assertEquals(RemoteTiltPhase.Decaying, tilt.phase)

        sent.clear()
        assertTrue(arbiter.startMove(-BOARD_MOVE_INPUT_MAX))
        assertEquals(RemoteInputOwner.MOVE, arbiter.owner)

        assertArrayEquals(tiltPacket(REMOTE_TILT_CENTER), sent.first())
        scheduler.advance(600)
        val afterHandover = sent.drop(1)
        assertTrue(afterHandover.isNotEmpty())
        assertTrue(
            "a pending decay must not keep writing over Board Move",
            afterHandover.all { it.contentEquals(movePacket(-BOARD_MOVE_INPUT_MAX)) },
        )
    }

    @Test
    fun boardMoveIsRefusedWhileTheSensorIsCorrecting() {
        settleSensorAt(220)
        sent.clear()

        assertFalse(arbiter.startMove(BOARD_MOVE_INPUT_MAX))
        assertEquals(RemoteInputOwner.SENSOR, arbiter.owner)
        assertTrue(sent.none { it.contentEquals(movePacket(BOARD_MOVE_INPUT_MAX)) })
    }

    @Test
    fun sensorReleaseEasesOutOnceRatherThanRestartingEveryTick() {
        settleSensorAt(255)

        assertTrue(arbiter.sensorRelease())
        val total = tilt.decayProgress?.totalMs
        assertEquals(600L, total)

        scheduler.advance(200)
        assertFalse(arbiter.sensorRelease())
        assertEquals(total, tilt.decayProgress?.totalMs)

        scheduler.advance(400)
        assertEquals(RemoteTiltPhase.Idle, tilt.phase)
        assertEquals(RemoteInputOwner.NONE, arbiter.owner)
        assertArrayEquals(tiltPacket(REMOTE_TILT_CENTER), sent.last())
    }

    @Test
    fun aBindingArmingTakesBackALockedManualTilt() {
        assertTrue(arbiter.manualLock(255))
        assertEquals(RemoteInputOwner.MANUAL, arbiter.owner)

        assertTrue(arbiter.releaseManual())
        assertEquals(RemoteTiltPhase.Decaying, tilt.phase)
        scheduler.advance(600)
        assertEquals(RemoteInputOwner.NONE, arbiter.owner)

        assertTrue(arbiter.sensorDrive(200))
        assertEquals(RemoteInputOwner.SENSOR, arbiter.owner)
    }

    @Test
    fun manualReleaseHoldsItsValueBeforeEasing() {
        assertTrue(arbiter.manualRelease(255, 1_000))
        assertEquals(RemoteTiltDecayProgress(2_000, 0, 1_000), tilt.decayProgress)

        scheduler.advance(2_000)
        assertTrue(sent.all { it.contentEquals(tiltPacket(255)) })
        assertEquals(RemoteTiltDecayProgress(0, 0, 1_000), tilt.decayProgress)

        scheduler.advance(500)
        assertEquals(RemoteTiltDecayProgress(0, 500, 1_000), tilt.decayProgress)
        assertTrue(tilt.currentValue in (REMOTE_TILT_CENTER + 1) until 255)

        scheduler.advance(500)
        assertEquals(RemoteTiltPhase.Idle, tilt.phase)
        assertArrayEquals(tiltPacket(REMOTE_TILT_CENTER), sent.last())
    }

    @Test
    fun cancelDuringTheReleaseDelayEasesRightAway() {
        assertTrue(arbiter.manualRelease(255, 10_000))
        scheduler.advance(500)

        assertTrue(arbiter.cancelTilt())
        assertEquals(RemoteTiltDecayProgress(0, 0, 600), tilt.decayProgress)
        scheduler.advance(600)
        assertEquals(RemoteTiltPhase.Idle, tilt.phase)
    }

    @Test
    fun manualTiltKeepsItsSlotWhileNoSensorIsDriving() {
        assertTrue(arbiter.manualHold(200))
        assertEquals(RemoteInputOwner.MANUAL, arbiter.owner)
        assertTrue(arbiter.manualHold(210))
        assertArrayEquals(tiltPacket(200), sent.first())
    }

    @Test
    fun cancelReleasesWhoeverHeldTheSlot() {
        settleSensorAt(255)

        assertTrue(arbiter.cancelTilt())
        assertEquals(RemoteTiltPhase.Decaying, tilt.phase)
        assertEquals(REMOTE_TILT_CENTER, arbiter.sensorCommand)
        scheduler.advance(100)
        val eased = tilt.currentValue
        assertTrue("the cancel must have eased some of the tilt off", eased in 1 until 255)
        assertTrue(arbiter.sensorDrive(255))
        assertTrue("re-engaging must resume from the eased value, never step", arbiter.sensorCommand >= eased)
        assertNotEquals(255, arbiter.sensorCommand)
    }

    @Test
    fun aSensorReEngagingMidReleaseResumesFromTheStreamRatherThanNeutral() {
        settleSensorAt(255)
        assertTrue(arbiter.sensorRelease())
        scheduler.advance(200)
        val eased = tilt.currentValue
        assertTrue("the release must have eased some of the tilt off", eased in 1 until 255)

        sent.clear()
        assertTrue(arbiter.sensorDrive(255))
        scheduler.advance(100)
        assertTrue("re-engage must not step down to neutral", arbiter.sensorCommand >= eased)
        assertTrue(sent.isNotEmpty())
        assertTrue(
            "no packet may drop the commanded tilt back toward neutral",
            sent.none { it.contentEquals(tiltPacket(REMOTE_TILT_CENTER)) },
        )
    }

    @Test
    fun manualTiltIsRefusedWhileABindingIsBoundEvenWithTheSlotFree() {
        sensorBound = true
        assertEquals(RemoteInputOwner.NONE, arbiter.owner)

        assertFalse(arbiter.manualHold(200))
        assertFalse(arbiter.manualLock(200))
        assertFalse(arbiter.manualRelease(200, 1_000))
        assertTrue("a refused manual command writes nothing", sent.isEmpty())
        assertEquals(RemoteInputOwner.NONE, arbiter.owner)

        assertTrue(arbiter.sensorDrive(200))
        assertEquals(RemoteInputOwner.SENSOR, arbiter.owner)
    }

    @Test
    fun resetLeavesNothingStreamingOnEitherChannel() {
        settleSensorAt(255)
        arbiter.reset()

        assertEquals(RemoteInputOwner.NONE, arbiter.owner)
        assertArrayEquals(tiltPacket(REMOTE_TILT_CENTER), sent[sent.size - 2])
        assertArrayEquals(movePacket(0), sent.last())

        scheduler.advance(1_000)
        val afterReset = sent.size
        scheduler.advance(1_000)
        assertEquals("nothing repeats after a reset", afterReset, sent.size)
    }

    @Test
    fun aLostTransportEndsTheSensorStreamRatherThanHoldingItsLastValue() {
        settleSensorAt(255)
        transport = null

        scheduler.advance(100)
        assertEquals(RemoteTiltPhase.Idle, tilt.phase)
        assertEquals(RemoteInputOwner.NONE, arbiter.owner)
    }

    @Test
    fun aBindingArmingTakesBackAReturnThatIsStillWaiting() {
        val returns = listOf(
            { arbiter.manualReleaseOverDistance(255, 100.0) },
            { arbiter.manualRelease(255, 600_000) },
        )
        for (start in returns) {
            sensorBound = false
            assertTrue(start())
            scheduler.advance(3_000)

            sensorBound = true
            repeat(6) {
                arbiter.releaseManual()
                scheduler.advance(100)
            }
            assertEquals(RemoteInputOwner.NONE, arbiter.owner)
            assertTrue(arbiter.sensorDrive(200))
            arbiter.reset()
        }
    }

    @Test
    fun boardMoveDropsADistanceReturn() {
        assertTrue(arbiter.manualReleaseOverDistance(255, 100.0))
        scheduler.advance(3_000)

        assertTrue(arbiter.startMove(BOARD_MOVE_INPUT_MAX))
        assertEquals(RemoteTiltPhase.Idle, tilt.phase)
        sent.clear()
        scheduler.advance(300)
        assertTrue(sent.isNotEmpty())
        assertTrue(sent.all { it.contentEquals(movePacket(BOARD_MOVE_INPUT_MAX)) })
        assertFalse(arbiter.manualReleaseOverDistance(255, 100.0))
    }
}
