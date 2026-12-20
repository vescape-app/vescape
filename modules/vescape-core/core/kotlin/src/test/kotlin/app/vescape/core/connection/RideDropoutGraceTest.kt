package app.vescape.core.connection

import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/connection/RideDropoutGraceTests.swift
 */
class RideDropoutGraceTest {
    @Test
    fun `keeps riding during grace window and fires expiry callback after grace`() {
        val scheduler = TestScheduler()
        var now = 10_000L
        var expired = 0
        var demandChanges = 0
        val grace = RideDropoutGrace(
            scheduler = scheduler,
            nowMs = { now },
            onGraceExpired = { expired++ },
            onDemandChanged = { demandChanges++ },
        )

        assertTrue(grace.isRidingThroughDropout(now))
        grace.setLinkLost(true)
        assertEquals(10_000L, grace.linkLostAtMs)
        assertEquals(1, demandChanges)
        assertTrue(grace.isRidingThroughDropout(now + RIDE_DROPOUT_GRACE_MS - 1))
        assertFalse(grace.isRidingThroughDropout(now + RIDE_DROPOUT_GRACE_MS))

        now += RIDE_DROPOUT_GRACE_MS - 1
        scheduler.advance(RIDE_DROPOUT_GRACE_MS - 1)
        assertEquals(0, expired)

        now += 1
        scheduler.advance(1)
        assertEquals(1, expired)
        assertEquals(2, demandChanges)
    }

    @Test
    fun `restoring link or clearing cancels pending grace timer`() {
        val scheduler = TestScheduler()
        var expired = 0
        var demandChanges = 0
        val grace = RideDropoutGrace(
            scheduler = scheduler,
            nowMs = { 5_000L },
            onGraceExpired = { expired++ },
            onDemandChanged = { demandChanges++ },
        )

        grace.setLinkLost(true)
        grace.setLinkLost(true)
        assertEquals(1, demandChanges)
        grace.setLinkLost(false)
        assertNull(grace.linkLostAtMs)
        assertEquals(2, demandChanges)
        scheduler.advance(RIDE_DROPOUT_GRACE_MS * 2)
        assertEquals(0, expired)

        grace.setLinkLost(true)
        grace.clear()
        assertNull(grace.linkLostAtMs)
        scheduler.advance(RIDE_DROPOUT_GRACE_MS * 2)
        assertEquals(0, expired)
    }
}
