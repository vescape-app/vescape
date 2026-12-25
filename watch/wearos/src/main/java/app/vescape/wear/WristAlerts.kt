package app.vescape.wear

import androidx.annotation.MainThread
import app.vescape.core.alerts.FiredAlert
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler
import expo.modules.vescapecore.alerts.AlertSeverity
import expo.modules.vescapecore.alerts.geigerIntervalMs
import expo.modules.vescapecore.alerts.geigerSlot
import expo.modules.vescapecore.alerts.parseSlotAlertSound
import expo.modules.vescapecore.alerts.parseTtsAlertSound
import expo.modules.vescapecore.alerts.parseVoiceAlertSound

internal const val WRIST_GEIGER_HAPTIC_FLOOR_MS = 400L

/** @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `ALERT_BEEP_SPACING_MS` */
private const val WRIST_BEEP_SPACING_MS = 350L

internal data class WristGeigerStep(val intervalMs: Long, val pulseMs: Long, val amplitude: Int)

/**
 * TODO(watchOS parity): watchOS steps its Geiger haptics with the standalone host (#839).
 */
internal fun wristGeigerStep(rangeDepth: Double): WristGeigerStep = when {
    rangeDepth >= 1.0 -> WristGeigerStep(WRIST_GEIGER_HAPTIC_FLOOR_MS, pulseMs = 90, amplitude = 255)
    rangeDepth >= 2.0 / 3.0 -> WristGeigerStep(500, pulseMs = 60, amplitude = 210)
    rangeDepth >= 1.0 / 3.0 -> WristGeigerStep(700, pulseMs = 45, amplitude = 160)
    else -> WristGeigerStep(1_000, pulseMs = 30, amplitude = 110)
}

internal enum class WristPattern(vararg val timingsMs: Long) {
    WARNING(0, 220, 140, 220),
    CONNECTION_LOST(0, 90, 90, 90, 90, 750),
    CRITICAL(0, 450, 110, 450, 110, 450, 110, 450);

    val durationMs: Long get() = timingsMs.sum()
}

@MainThread
internal interface WristAlertOutput {
    fun playClip(slot: String)
    fun vibratePattern(pattern: WristPattern)
    fun vibratePulse(step: WristGeigerStep)
}

@MainThread
internal class WristAlerts(
    private val scheduler: Scheduler,
    private val elapsedMs: () -> Long,
    private val output: WristAlertOutput,
) {
    private var pattern: WristPattern? = null
    private var patternUntilMs = 0L
    private var pendingLoss: Cancellable? = null
    private val beeps = mutableListOf<Cancellable>()
    private var geigerSpec: String? = null
    private var geigerDepth = 0.0
    private var click: Cancellable? = null
    private var pulse: Cancellable? = null
    private var step: WristGeigerStep? = null
    private var lastPulseAtMs: Long? = null

    fun deliver(fired: List<FiredAlert>) {
        val geiger = fired.filter { it.rangeDepth != null }.maxByOrNull { it.rangeDepth ?: 0.0 }
        if (geiger == null) stopGeiger() else updateGeiger(geiger.spec, geiger.rangeDepth ?: 0.0)
        val sounds = fired.filter { it.rangeDepth == null }.map(::beepFor)
        sounds.maxByOrNull { it.pattern }?.let(::sound)
    }

    fun connectionLost() {
        cancelPendingLoss()
        if (start(WristPattern.CONNECTION_LOST)) return
        pendingLoss = scheduler.postDelayed(patternUntilMs - elapsedMs(), ::connectionLost)
    }

    fun linkRestored() = cancelPendingLoss()

    private fun cancelPendingLoss() {
        pendingLoss?.cancel()
        pendingLoss = null
    }

    fun stopGeiger() {
        geigerSpec = null
        step = null
        click?.cancel()
        click = null
        pulse?.cancel()
        pulse = null
    }

    fun stop() {
        stopGeiger()
        cancelBeeps()
        cancelPendingLoss()
    }

    private data class Beep(val pattern: WristPattern, val slot: String, val count: Int)

    private fun beepFor(alert: FiredAlert): Beep {
        val spoken = parseTtsAlertSound(alert.spec)?.severity ?: parseVoiceAlertSound(alert.spec)?.severity
        val slot = parseSlotAlertSound(alert.spec)
        val critical = (spoken ?: slot.severity) == AlertSeverity.CRITICAL
        return Beep(
            pattern = if (critical) WristPattern.CRITICAL else WristPattern.WARNING,
            slot = (if (critical) AlertSeverity.CRITICAL else AlertSeverity.WARNING).slot,
            count = if (spoken == null) slot.count else 1,
        )
    }

    private fun sound(beep: Beep) {
        if (!start(beep.pattern)) return
        cancelBeeps()
        output.playClip(beep.slot)
        for (index in 1 until beep.count) {
            beeps += scheduler.postDelayed(index * WRIST_BEEP_SPACING_MS) { output.playClip(beep.slot) }
        }
    }

    private fun cancelBeeps() {
        beeps.forEach { it.cancel() }
        beeps.clear()
    }

    private fun start(next: WristPattern): Boolean {
        val nowMs = elapsedMs()
        if (nowMs < patternUntilMs && next < (pattern ?: next)) return false
        pattern = next
        patternUntilMs = nowMs + next.durationMs
        output.vibratePattern(next)
        return true
    }

    private fun updateGeiger(spec: String, depth: Double) {
        val started = geigerSpec == null
        geigerSpec = spec
        geigerDepth = depth
        if (started) clickNow()
        val next = wristGeigerStep(depth)
        if (next == step) return
        step = next
        schedulePulse(next)
    }

    private fun clickNow() {
        output.playClip(geigerSlot(geigerSpec ?: return))
        click = scheduler.postDelayed(geigerIntervalMs(geigerDepth), ::clickNow)
    }

    private fun schedulePulse(next: WristGeigerStep) {
        pulse?.cancel()
        val dueAtMs = maxOf((lastPulseAtMs ?: Long.MIN_VALUE / 2) + next.intervalMs, patternUntilMs)
        pulse = scheduler.postDelayed(maxOf(0L, dueAtMs - elapsedMs())) {
            val current = step ?: return@postDelayed
            if (elapsedMs() >= patternUntilMs) {
                lastPulseAtMs = elapsedMs()
                output.vibratePulse(current)
            }
            schedulePulse(current)
        }
    }
}
