package app.vescape.wear

import app.vescape.core.alerts.FiredAlert
import app.vescape.core.runtime.TestScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WristAlertsTest {
    private val scheduler = TestScheduler()
    private val clips = mutableListOf<Pair<Long, String>>()
    private val patterns = mutableListOf<Pair<Long, WristPattern>>()
    private val pulses = mutableListOf<Pair<Long, WristGeigerStep>>()
    private val alerts = WristAlerts(
        scheduler = scheduler,
        elapsedMs = { scheduler.currentTimeMs },
        output = object : WristAlertOutput {
            override fun playClip(slot: String) { clips += scheduler.currentTimeMs to slot }
            override fun vibratePattern(pattern: WristPattern) { patterns += scheduler.currentTimeMs to pattern }
            override fun vibratePulse(step: WristGeigerStep) { pulses += scheduler.currentTimeMs to step }
        },
    )

    private fun fired(spec: String, rangeDepth: Double? = null) = FiredAlert(
        ruleId = "$spec-$rangeDepth", controlId = "duty", value = 0.0, threshold = 0.0, thresholdMax = null,
        spec = spec, rangeDepth = rangeDepth, firedAt = 0L,
    )

    private fun hold(rangeDepth: Double, forMs: Long) {
        repeat((forMs / SAMPLE_MS).toInt()) {
            alerts.deliver(listOf(fired("geiger:mid", rangeDepth)))
            scheduler.advance(SAMPLE_MS)
        }
    }

    private fun pulseGapsMs() = pulses.map { it.first }.zipWithNext { a, b -> b - a }

    @Test
    fun `Geiger steps tighten with depth and never pass the haptic floor`() {
        val steps = listOf(0.0, 0.34, 0.67, 1.0).map(::wristGeigerStep)
        assertEquals(listOf(1_000L, 700L, 500L, 400L), steps.map { it.intervalMs })
        assertEquals(steps.map { it.amplitude }.sorted(), steps.map { it.amplitude })
        assertEquals(WRIST_GEIGER_HAPTIC_FLOOR_MS, wristGeigerStep(5.0).intervalMs)
        assertEquals(steps.first(), wristGeigerStep(-1.0))
    }

    @Test
    fun `Geiger haptics keep the step cadence while audio clicks faster`() {
        hold(rangeDepth = 0.0, forMs = 3_000)
        assertEquals(listOf(1_000L, 1_000L, 1_000L), pulseGapsMs())
        pulses.clear()
        clips.clear()
        hold(rangeDepth = 1.0, forMs = 4_000)
        assertTrue(pulseGapsMs().all { it == WRIST_GEIGER_HAPTIC_FLOOR_MS })
        assertTrue(clips.size > pulses.size * 3)
        assertEquals(setOf("geiger.mid"), clips.map { it.second }.toSet())
    }

    @Test
    fun `flapping at the range edge cannot beat the haptic floor`() {
        repeat(40) {
            alerts.deliver(listOf(fired("geiger:hard", 1.0)))
            scheduler.advance(SAMPLE_MS)
            alerts.deliver(emptyList())
            scheduler.advance(SAMPLE_MS)
        }
        assertTrue(pulses.isNotEmpty())
        assertTrue(pulseGapsMs().all { it >= WRIST_GEIGER_HAPTIC_FLOOR_MS })
    }

    @Test
    fun `leaving the range or stopping silences the Geiger`() {
        hold(rangeDepth = 0.5, forMs = 1_000)
        alerts.deliver(emptyList())
        val before = pulses.size to clips.size
        scheduler.advance(5_000)
        assertEquals(before, pulses.size to clips.size)
        assertEquals(0, scheduler.pendingCount)
    }

    @Test
    fun `a critical alert outranks a warning and holds Geiger pulses back`() {
        alerts.deliver(listOf(fired("alert:warning"), fired("alert:critical"), fired("geiger:mid", 1.0)))
        assertEquals(listOf(0L to WristPattern.CRITICAL), patterns)
        assertTrue(clips.contains(0L to "severity.critical"))
        assertTrue(clips.none { it.second == "severity.warning" })

        alerts.deliver(listOf(fired("alert:warning"), fired("geiger:mid", 1.0)))
        assertEquals(1, patterns.size)
        scheduler.advance(WristPattern.CRITICAL.durationMs + 1)
        assertTrue(pulses.all { it.first >= WristPattern.CRITICAL.durationMs })
        assertEquals(1, pulses.size)
    }

    @Test
    fun `losing the Board has its own pattern`() {
        alerts.connectionLost()
        assertEquals(listOf(WristPattern.CONNECTION_LOST), patterns.map { it.second })
        assertEquals(3, WristPattern.entries.map { it.timingsMs.toList() }.toSet().size)
    }

    @Test
    fun `a lost Board is announced once the critical pattern ends`() {
        alerts.deliver(listOf(fired("alert:critical")))
        scheduler.advance(500)
        alerts.connectionLost()
        assertEquals(1, patterns.size)
        scheduler.advance(10_000)
        assertEquals(
            listOf(0L to WristPattern.CRITICAL, WristPattern.CRITICAL.durationMs to WristPattern.CONNECTION_LOST),
            patterns,
        )
    }

    @Test
    fun `a held back connection lost is dropped when the link returns or the ride ends`() {
        for (cancel in listOf(alerts::linkRestored, alerts::stop)) {
            patterns.clear()
            alerts.deliver(listOf(fired("alert:critical")))
            alerts.connectionLost()
            cancel()
            scheduler.advance(10_000)
            assertEquals(listOf(WristPattern.CRITICAL), patterns.map { it.second })
        }
    }

    @Test
    fun `spoken alerts fall back to one beep of their severity`() {
        alerts.deliver(listOf(fired("tts(critical):Slow down")))
        scheduler.advance(10_000)
        alerts.deliver(listOf(fired("voice(warning):speed")))
        scheduler.advance(10_000)
        assertEquals(listOf(WristPattern.CRITICAL, WristPattern.WARNING), patterns.map { it.second })
        assertEquals(listOf("severity.critical", "severity.warning"), clips.map { it.second })
    }

    @Test
    fun `stopping cancels the beeps still to come`() {
        alerts.deliver(listOf(fired("alert(3):warning")))
        scheduler.advance(400)
        assertEquals(2, clips.size)
        alerts.stop()
        scheduler.advance(10_000)
        assertEquals(2, clips.size)
    }

    @Test
    fun `a more severe alert replaces the beeps still to come`() {
        alerts.deliver(listOf(fired("alert(5):warning")))
        alerts.deliver(listOf(fired("alert(2):critical")))
        scheduler.advance(10_000)
        assertEquals(listOf("severity.warning", "severity.critical", "severity.critical"), clips.map { it.second })
    }

    private companion object {
        const val SAMPLE_MS = 100L
    }
}
