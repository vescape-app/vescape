package expo.modules.vescapecore.accessory

import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.BOARD_MOVE_INPUT_MAX
import app.vescape.core.protocol.BoardMoveGeneration
import app.vescape.core.protocol.REMOTE_TILT_CENTER
import app.vescape.core.protocol.buildBoardMoveCommand
import app.vescape.core.protocol.buildRemoteTiltCommand
import app.vescape.core.remote.BoardMoveController
import app.vescape.core.remote.RemoteInputArbiter
import app.vescape.core.remote.RemoteInputOwner
import app.vescape.core.remote.RemoteTiltController
import app.vescape.core.remote.RemoteTiltPhase
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/accessory/BoardGroundClearanceBindingTests.swift
 */
class BoardGroundClearanceBindingTest {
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
    fun aBoundBindingKeepsReleasingAManualTiltItDidNotCatchWhenItArmed() {
        assertTrue(arbiter.manualLock(255))
        assertEquals(RemoteInputOwner.MANUAL, arbiter.owner)
        sensorBound = true

        val binding = BoardGroundClearanceBinding(
            remoteInput = arbiter,
            boundInput = { true },
            tiltInput = { GroundClearanceInput.Drive(1.0, 5.0) },
        )
        val board = BoardGroundClearanceBinding.BoardInput(commandsTrusted = true, telemetryFresh = true)

        binding.tick(board)
        assertEquals("manual-tilt", binding.state()["release"])
        assertEquals(RemoteTiltPhase.Decaying, tilt.phase)
        val total = tilt.decayProgress?.totalMs

        scheduler.advance(200)
        binding.tick(board)
        assertEquals(total, tilt.decayProgress?.totalMs)

        scheduler.advance(600)
        binding.tick(board)
        assertEquals("the binding takes the slot once the ease finishes", RemoteInputOwner.SENSOR, arbiter.owner)
        assertNull(binding.state()["release"])
    }

    @Test
    fun correctionMapsOntoThePadsOwnScaleAndSaturates() {
        assertEquals(REMOTE_TILT_CENTER, GroundClearance.tiltCommand(0.0))
        assertEquals(255, GroundClearance.tiltCommand(1.0))
        assertEquals(1, GroundClearance.tiltCommand(-1.0))
        assertEquals(255, GroundClearance.tiltCommand(4.0))
        assertEquals(1, GroundClearance.tiltCommand(-4.0))
        assertEquals(REMOTE_TILT_CENTER, GroundClearance.tiltCommand(Double.NaN))
    }

    @Test
    fun boardBindingOwnsTickCancellationAndBoardReasonPrecedence() {
        var sourceReads = 0
        val binding = BoardGroundClearanceBinding(
            remoteInput = arbiter,
            boundInput = { sourceReads += 1; true },
            tiltInput = { GroundClearanceInput.Drive(1.0, 5.0) },
        )
        fun schedule(tick: () -> Unit) =
            scheduler.postDelayed(BoardGroundClearanceBinding.TICK_MS, tick)

        binding.start(::schedule) {
            BoardGroundClearanceBinding.BoardInput(commandsTrusted = false, telemetryFresh = false)
        }
        scheduler.advance(BoardGroundClearanceBinding.TICK_MS)
        assertEquals("board trust wins over stale telemetry and a valid sensor", "board-untrusted", binding.state()["release"])
        assertEquals(RemoteInputOwner.NONE, arbiter.owner)

        binding.stop()
        val readsAfterStop = sourceReads
        binding.start(::schedule) {
            BoardGroundClearanceBinding.BoardInput(commandsTrusted = true, telemetryFresh = false)
        }
        scheduler.advance(BoardGroundClearanceBinding.TICK_MS)
        assertEquals("board-stale", binding.state()["release"])
        assertEquals(readsAfterStop + 1, sourceReads)

        binding.stop()
        binding.start(::schedule) {
            BoardGroundClearanceBinding.BoardInput(commandsTrusted = true, telemetryFresh = true)
        }
        scheduler.advance(BoardGroundClearanceBinding.TICK_MS * 2)
        assertEquals(RemoteInputOwner.SENSOR, arbiter.owner)
        binding.stop()
        assertEquals(REMOTE_TILT_CENTER, arbiter.sensorCommand)
        assertEquals(RemoteTiltPhase.Decaying, tilt.phase)
        val finalReads = sourceReads
        scheduler.advance(BoardGroundClearanceBinding.TICK_MS * 2)
        assertEquals("a stopped session cannot receive its old callback", finalReads, sourceReads)
    }
}
