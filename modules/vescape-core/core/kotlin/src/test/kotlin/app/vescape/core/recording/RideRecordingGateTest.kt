package app.vescape.core.recording

import app.vescape.core.standalone.StandaloneRecordingIntent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/recording/RideRecordingGateTests.swift
 */
class RideRecordingGateTest {
    private val gate = RideRecordingGate()

    private fun connect(boardId: String = "b1", startRequested: Boolean = false): Boolean =
        gate.beginBoardSession(boardId, startRequested)

    @Test
    fun autoRecordingStartsOnlyAtFirstBoardReady() {
        assertFalse(connect())
        assertFalse(gate.isRecording)
        assertTrue(gate.boardReady(autoRecording = true))
        gate.started("b1", 1_000L)
        assertFalse(gate.boardReady(autoRecording = true))
    }

    @Test
    fun autoRecordingStaysOffWhenDisabled() {
        connect()
        assertFalse(gate.boardReady(autoRecording = false))
        assertFalse(gate.boardReady(autoRecording = true))
    }

    @Test
    fun explicitStopBlocksAutoRecordingUntilNextBoardSession() {
        connect()
        gate.boardReady(autoRecording = false)
        gate.manualStart()
        gate.started("b1", 1_000L)
        assertEquals(RecordingSpan("b1", 1_000L), gate.manualStop())
        assertFalse(gate.boardReady(autoRecording = true))
        gate.endBoardSession()
        connect()
        assertTrue(gate.boardReady(autoRecording = true))
    }

    @Test
    fun recordingCarriesIntoANewSessionForTheSameBoard() {
        connect()
        gate.started("b1", 1_000L)
        assertTrue(connect("b1"))
        assertFalse(gate.isRecording)
        gate.started("b1", 2_000L)
        assertFalse(connect("b2"))
    }

    @Test
    fun startRequestOpensRecordingAtSessionBegin() {
        assertTrue(connect(startRequested = true))
    }

    @Test
    fun endBoardSessionReturnsTheSpanOnlyWhileRecording() {
        connect()
        assertNull(gate.endBoardSession())
        connect()
        gate.started("b1", 5_000L)
        assertEquals(RecordingSpan("b1", 5_000L), gate.endBoardSession())
        assertFalse(gate.isRecording)
    }

    @Test
    fun connectionLostMarkerIsWrittenOncePerDropout() {
        connect()
        assertNull(gate.connectionLostMarkerAt(1_000L))
        gate.started("b1", 500L)
        assertNull(gate.connectionLostMarkerAt(null))
        assertNull(gate.connectionLostMarkerAt(0L))
        assertEquals(1_000L, gate.connectionLostMarkerAt(1_000L))
        assertNull(gate.connectionLostMarkerAt(1_000L))
        gate.boardReady(autoRecording = false)
        assertEquals(1_000L, gate.connectionLostMarkerAt(1_000L))
        assertEquals(3_000L, gate.connectionLostMarkerAt(3_000L))
    }

    @Test
    fun recordingSurvivesReconnectWithoutANewBoardSession() {
        connect()
        gate.boardReady(autoRecording = true)
        gate.started("b1", 1_000L)
        gate.connectionLostMarkerAt(2_000L)
        assertTrue(gate.isRecording)
        assertFalse(gate.boardReady(autoRecording = true))
        assertTrue(gate.isRecording)
    }

    @Test
    fun storageFailureStopsRecording() {
        connect()
        gate.started("b1", 1_000L)
        gate.storageFailed()
        assertFalse(gate.isRecording)
        assertNull(gate.endBoardSession())
    }

    @Test
    fun aContinuedWatchRecordingStartsWithTheBoardSession() {
        assertTrue(gate.beginBoardSession("b1", startRequested = false, StandaloneRecordingIntent.CONTINUE))
        gate.started("b1", 1_000L)
        assertFalse(gate.boardReady(autoRecording = false))
    }

    @Test
    fun aRecordingStoppedOnTheWatchStaysStoppedUntilTheRiderStartsIt() {
        assertFalse(gate.beginBoardSession("b1", startRequested = true, StandaloneRecordingIntent.STOPPED))
        assertFalse(gate.boardReady(autoRecording = true))
        assertTrue(gate.manualStart())
        gate.endBoardSession()
        connect()
        assertTrue(gate.boardReady(autoRecording = true))
    }

    @Test
    fun aWatchRideWithoutAnIntentFollowsThePhoneSettings() {
        assertFalse(gate.beginBoardSession("b1", startRequested = false, StandaloneRecordingIntent.DEFAULT))
        assertTrue(gate.boardReady(autoRecording = true))
        assertTrue(gate.beginBoardSession("b1", startRequested = true, StandaloneRecordingIntent.DEFAULT))
    }
}
