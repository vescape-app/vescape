package expo.modules.vescapecore.alerts

import expo.modules.vescapecore.RideHazardCues
import expo.modules.vescapecore.RideHazardKind
import expo.modules.vescapecore.RiderSignalKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/ios/alerts/EffectsPacksTests.swift */
class EffectsPacksTest {
    private val packSlots = setOf("severity.positive", "severity.info", "severity.warning", "severity.critical")

    private fun lookup(slot: String, overrides: Set<String> = emptySet()) =
        lookupSlot(slot, { it in overrides }) { it in packSlots }

    @Test
    fun missingOptionalSlotsFallBackToTheirSeveritySound() {
        assertEquals("severity.positive", lookup("cue.on"))
        assertEquals("severity.warning", lookup("cue.off"))
    }

    @Test
    fun overrideOnTheOptionalSlotWins() {
        assertEquals("cue.on", lookup("cue.on", setOf("cue.on", "severity.positive")))
    }

    @Test
    fun overrideOnTheFallbackSlotCoversTheMissingCue() {
        assertEquals("severity.positive", lookup("cue.on", setOf("severity.positive")))
    }

    @Test
    fun removedCuesPlayFixedSeverities() {
        assertEquals("severity.critical", appCueSlot("error"))
        assertEquals("severity.info", appCueSlot("rideTogether.riderJoined"))
        assertEquals("severity.warning", appCueSlot("rideTogether.riderLeft"))
        assertEquals("severity.warning", appCueSlot("rideTogether.lost"))
        assertEquals("severity.positive", appCueSlot("rideTogether.restored"))
    }

    @Test
    fun riderSignalCuesPlayTheirSeverityAtAdvisoryPriority() {
        assertEquals("severity.critical", appCueSlot("rideTogether.signal.serious"))
        assertEquals("severity.warning", appCueSlot("rideTogether.signal.minor"))
        assertEquals("severity.info", appCueSlot("rideTogether.signal.down"))
        assertEquals("severity.warning", appCueSlot("rideTogether.signal.board"))
        assertEquals("severity.info", appCueSlot("rideTogether.signal.wait"))
        assertEquals("severity.warning", appCueSlot("rideTogether.hazard.terrain"))
        assertEquals("severity.info", appCueSlot("rideTogether.hazard.sent"))
        assertNull(appCueSlot("rideTogether.hazard.lava"))
        assertEquals(AnnouncementPriority.ADVISORY, appCuePriority("rideTogether.hazard.water"))
        assertEquals("severity.positive", appCueSlot("rideTogether.signal.ok"))
        assertEquals("rideTogether.signal.wait", appCueVoiceKey("rideTogether.signal.wait"))
        assertEquals(AnnouncementPriority.ADVISORY, appCuePriority("rideTogether.signal.battery"))
        assertEquals(AnnouncementPriority.SOCIAL, appCuePriority("rideTogether.riderJoined"))
    }

    @Test
    fun everySignalAndHazardKindHasACueWithItsSeverity() {
        for (kind in RiderSignalKind.entries) {
            val cue = "rideTogether.signal.${kind.wire}"
            assertTrue(cue, cue in RIDE_TOGETHER_CUES)
            assertEquals(cue, "severity.${kind.severity.wire}", appCueSlot(cue))
        }
        for (kind in RideHazardKind.entries) {
            val cue = RideHazardCues.CUE_PREFIX + kind.wire
            assertTrue(cue, cue in RIDE_TOGETHER_CUES)
            assertEquals(cue, "severity.warning", appCueSlot(cue))
        }
    }
}
