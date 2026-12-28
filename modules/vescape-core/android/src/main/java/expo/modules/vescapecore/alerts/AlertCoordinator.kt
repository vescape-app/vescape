package expo.modules.vescapecore.alerts

import android.os.SystemClock
import app.vescape.core.alerts.AlertEngine
import app.vescape.core.alerts.AlertRule
import app.vescape.core.alerts.FiredAlert
import app.vescape.core.connection.BoardLinkCue
import app.vescape.core.protocol.RefloatTelemetry
import expo.modules.vescapecore.database.AppSettings

internal interface AlertFeedbackSink {
    val presetVoiceEnabled: Boolean
    fun prepare(Specs: List<String>, criticalTts: Boolean = false)
    fun updateSessionSpeed(speedKmh: Double?)
    fun updateGeiger(
        ruleId: String,
        spec: String,
        rangeDepth: Double,
        requestedAt: Long = SystemClock.uptimeMillis(),
    )
    fun stopGeiger(ruleId: String)
    fun speakVoice(
        announcement: VoiceAnnouncement,
        slot: String = announcement.severity.slot,
        requestedAt: Long = SystemClock.uptimeMillis(),
        ignoreSpeedScale: Boolean = false,
        onDone: PlaybackDone = {},
    )
    fun speakAfterSeverity(
        severity: AlertSeverity,
        text: String,
        requestedAt: Long = SystemClock.uptimeMillis(),
        ignoreSpeedScale: Boolean = false,
        onDone: PlaybackDone = {},
    )
    fun speakAdvisory(announcement: VoiceAnnouncement, onDone: PlaybackDone = {})
    fun playSingle(spec: String, requestedAt: Long = SystemClock.uptimeMillis(), onDone: PlaybackDone = {})
    fun vibrate(rangeDepth: Double?)
    fun boardLinkCue(cue: BoardLinkCue, playCue: Boolean)
    fun playAppCue(cue: String, onDone: PlaybackDone = {})
    fun wake()
    fun goIdle()
    fun setSoundSettings(settings: AppSettings)
    fun preview(spec: String)
    fun release()
}

internal class AlertCoordinator(
    private val feedback: () -> AlertFeedbackSink,
    private val vibrateSingles: Boolean = true,
) {
    // @parity /modules/vescape-core/ios/alerts/AlertCoordinator.swift
    var distanceUnit: String = "km"
    var temperatureUnit: String = "celsius"
    private val engine = AlertEngine()
    private var rules: List<AlertRule> = emptyList()
    private var activeGeigerRuleIds: Set<String> = emptySet()
    fun updateBoardConfigValues(values: Map<String, Any>) = engine.updateBoardConfigValues(values)

    fun updateMotorConfigValues(values: Map<String, Any>) = engine.updateMotorConfigValues(values)

    fun replaceRules(value: List<AlertRule>) {
        val geigerRuleIds = value
            .asSequence()
            .filter { it.thresholdMax != null }
            .mapTo(mutableSetOf()) { it.id }
        val stale = activeGeigerRuleIds - geigerRuleIds
        for (ruleId in stale) feedback().stopGeiger(ruleId)
        activeGeigerRuleIds = activeGeigerRuleIds.intersect(geigerRuleIds) - stale
        rules = value
        val criticalTts = value.any { (it.controlId == "speed" || it.controlId == "duty") && parseTtsAlertSound(it.spec) != null }
        feedback().prepare(value.map { it.spec }, criticalTts = criticalTts)
        engine.resetAlertState()
    }

    fun evaluate(
        telemetry: RefloatTelemetry,
        batteryPercent: Double?,
        allowGeiger: Boolean = true,
        onDiagnostic: (String, Map<String, Any?>) -> Unit,
    ): List<Map<String, Any?>> {
        feedback().updateSessionSpeed(telemetry.speed)
        val fired = engine.evaluate(rules, telemetry, batteryPercent)
        return deliver(
            fired = fired,
            batteryPercent = batteryPercent,
            batteryVoltage = telemetry.batteryVoltage,
            batteryCurrent = telemetry.batteryCurrent,
            allowGeiger = allowGeiger,
            onDiagnostic = onDiagnostic,
        )
    }

    fun evaluateValues(
        values: Map<String, Double>,
        batteryPercent: Double?,
        onDiagnostic: (String, Map<String, Any?>) -> Unit,
    ): List<Map<String, Any?>> {
        val fired = engine.evaluateValues(rules, values, batteryPercent)
        return deliver(fired, batteryPercent, values["battery"], null, true, onDiagnostic)
    }

    private fun deliver(
        fired: List<FiredAlert>,
        batteryPercent: Double?,
        batteryVoltage: Double?,
        batteryCurrent: Double?,
        allowGeiger: Boolean,
        onDiagnostic: (String, Map<String, Any?>) -> Unit,
    ): List<Map<String, Any?>> {
        for (alert in fired) {
            if (alert.controlId == "battery" && alert.rangeDepth == null) {
                onDiagnostic("battery_alert_fired", mapOf(
                    "rule_id" to alert.ruleId,
                    "used_ir_compensated_percent" to (batteryPercent != null),
                    "battery_percent" to batteryPercent,
                    "battery_voltage" to batteryVoltage,
                    "battery_current" to batteryCurrent,
                    "threshold" to alert.threshold,
                    "threshold_max" to alert.thresholdMax,
                ))
            }
        }
        val geiger = if (allowGeiger) fired.filter { it.rangeDepth != null } else emptyList()
        val ids = geiger.mapTo(HashSet()) { it.ruleId }
        for (ruleId in activeGeigerRuleIds - ids) feedback().stopGeiger(ruleId)
        activeGeigerRuleIds = ids
        for (alert in geiger) feedback().updateGeiger(alert.ruleId, alert.spec, alert.rangeDepth ?: 0.0)

        val single = fired.filter { it.rangeDepth == null }
        if (single.isNotEmpty()) {
            val mutedPresets = if (feedback().presetVoiceEnabled) emptySet() else single.filter {
                it.ruleId.startsWith(PRESET_RULE_PREFIX) && parseVoiceAlertSound(it.spec) != null
            }.mapTo(HashSet()) { it.ruleId }
            single.firstOrNull {
                it.thresholdMax == null && isSpokenSpec(it.spec) && it.ruleId !in mutedPresets
            }?.let { alert ->
                val voice = parseVoiceAlertSound(alert.spec)
                if (voice != null) {
                    val spoken = if (alert.controlId == "battery") batteryPercent ?: alert.threshold else alert.value
                    feedback().speakVoice(
                        voiceAnnouncement(voice, alert.controlId, spoken, batteryPercent != null, distanceUnit, temperatureUnit),
                    )
                    return@let
                }
                val tts = parseTtsAlertSound(alert.spec) ?: return@let
                val text = renderAlertMessageTemplate(tts.text, alert, batteryPercent, onDiagnostic, distanceUnit, temperatureUnit)
                if (text.isNotEmpty()) feedback().speakAfterSeverity(tts.severity, text)
            }
            for (alert in single) {
                if (!isSpokenSpec(alert.spec)) feedback().playSingle(alert.spec)
                else if (alert.ruleId in mutedPresets) {
                    feedback().playSingle("alert:${parseVoiceAlertSound(alert.spec)!!.severity.id}")
                }
            }
            if (vibrateSingles) feedback().vibrate(null)
        }
        return fired.filter { allowGeiger || it.rangeDepth == null }.map { it.toMap() }
    }

    fun stopAllGeiger() {
        for (ruleId in activeGeigerRuleIds) feedback().stopGeiger(ruleId)
        activeGeigerRuleIds = emptySet()
    }
}
