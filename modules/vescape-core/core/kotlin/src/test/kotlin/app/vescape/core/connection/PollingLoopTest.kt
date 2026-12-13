package app.vescape.core.connection

import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_BMS_GET_VALUES

import app.vescape.core.runtime.BoardSession
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/connection/PollingLoopTests.swift */
class PollingLoopTest {
    private val scheduler = TestScheduler()
    private val session = BoardSession(1)

    private fun loop() = PollingLoop(
        scheduler = scheduler,
        isCurrentSession = { true },
        sendPayloadWithRetry = { _, _ -> true },
        nowMs = { scheduler.currentTimeMs },
    )

    private fun cycle(loop: PollingLoop, roundTripMs: Long, floorMs: Long) {
        scheduler.advance(roundTripMs)
        loop.onResponse()
        scheduler.advance(floorMs - roundTripMs)
    }

    @Test
    fun rateUnknownUntilSecondPoll() {
        val loop = loop()
        assertNull(loop.measuredRateHz())

        loop.start(session, BoardTransport.Direct, hasBms = false, pollIntervalMs = pollIntervalMsForHz(20))
        assertNull(loop.measuredRateHz())
    }

    @Test
    fun rateTracksResponsePacedCadence() {
        val loop = loop()
        loop.start(session, BoardTransport.Direct, hasBms = false, pollIntervalMs = pollIntervalMsForHz(20))

        repeat(10) { cycle(loop, roundTripMs = 20, floorMs = 50) }

        assertEquals(20.0, loop.measuredRateHz()!!, 0.001)
    }

    @Test
    fun restartResetsRate() {
        val loop = loop()
        loop.start(session, BoardTransport.Direct, hasBms = false, pollIntervalMs = pollIntervalMsForHz(20))
        repeat(5) { cycle(loop, roundTripMs = 20, floorMs = 50) }
        assertEquals(20.0, loop.measuredRateHz()!!, 0.001)

        loop.start(BoardSession(2), BoardTransport.Direct, hasBms = false, pollIntervalMs = pollIntervalMsForHz(10))
        assertNull(loop.measuredRateHz())
    }

    @Test
    fun bmsCadenceFollowsElapsedTimeNotPollRate() {
        for ((hz, expectedBms) in listOf(20 to 10, 1 to 5)) {
            val sent = mutableListOf<ByteArray>()
            val loop = PollingLoop(
                scheduler = scheduler,
                isCurrentSession = { true },
                sendPayloadWithRetry = { payload, _ -> sent += payload; true },
                nowMs = { scheduler.currentTimeMs },
            )
            val floorMs = pollIntervalMsForHz(hz)
            loop.start(session, BoardTransport.Direct, hasBms = true, pollIntervalMs = floorMs)
            val polls = (5_000L / floorMs).toInt()
            repeat(polls - 1) { cycle(loop, roundTripMs = 10, floorMs = floorMs) }
            loop.stop()

            val bms = sent.count { it.size == 1 && it[0] == COMM_BMS_GET_VALUES.toByte() }
            assertEquals("$hz Hz", expectedBms, bms)
        }
    }

    @Test
    fun bmsPollingSurvivesBackwardClockStep() {
        val sent = mutableListOf<ByteArray>()
        var clockOffsetMs = 0L
        val loop = PollingLoop(
            scheduler = scheduler,
            isCurrentSession = { true },
            sendPayloadWithRetry = { payload, _ -> sent += payload; true },
            nowMs = { scheduler.currentTimeMs + clockOffsetMs },
        )
        val floorMs = pollIntervalMsForHz(1)
        loop.start(session, BoardTransport.Direct, hasBms = true, pollIntervalMs = floorMs)
        scheduler.advance(10)
        loop.onResponse()
        clockOffsetMs = -60_000L
        scheduler.advance(floorMs - 10)
        repeat(2) { cycle(loop, roundTripMs = 10, floorMs = floorMs) }
        loop.stop()

        assertEquals(4, sent.count { it.size == 1 && it[0] == COMM_BMS_GET_VALUES.toByte() })
    }
}
