package app.vescape.core.alerts

import app.vescape.core.protocol.RefloatTelemetry
import kotlin.math.abs

/**
 * @parity /modules/vescape-core/src/index.ts `ALERT_REPEAT_MIN_SECONDS`
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `alertRepeatMinSeconds`
 */
const val ALERT_REPEAT_MIN_SECONDS = 3L

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `normalizedAlertRepeatSeconds`
 */
fun normalizedAlertRepeatSeconds(raw: Double?): Long? {
    if (raw == null || !raw.isFinite() || raw <= 0.0) return null
    return maxOf(ALERT_REPEAT_MIN_SECONDS, Math.round(raw))
}

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `AlertRule`
 */
data class AlertRule(
    val boardId: String,
    val id: String,
    val controlId: String,
    val threshold: Double,
    val thresholdMax: Double?,
    val thresholdKind: String = "fixed",
    val configFieldId: String? = null,
    val thresholdOffset: Double? = null,
    val thresholdMaxOffset: Double? = null,
    val enabled: Boolean,
    val spec: String,
    val createdAt: Long,
    val repeatEverySeconds: Long? = null,
)

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `FiredAlert`
 */
data class FiredAlert(
    val ruleId: String,
    val controlId: String,
    val value: Double,
    val threshold: Double,
    val thresholdMax: Double?,
    val spec: String,
    val rangeDepth: Double?,
    val firedAt: Long,
) {
    fun toMap(): Map<String, Any?> = mapOf(
        "ruleId" to ruleId,
        "controlId" to controlId,
        "value" to value,
        "threshold" to threshold,
        "thresholdMax" to thresholdMax,
        "spec" to spec,
        "rangeDepth" to rangeDepth,
        "firedAt" to firedAt,
    )
}

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `withLegalModeOverlay`
 */
fun withLegalModeOverlay(
    rules: List<AlertRule>,
    boardId: String,
    enabled: Boolean,
    warningSpeedKmh: Double?,
    limitSpeedKmh: Double?,
): List<AlertRule> {
    if (!enabled || warningSpeedKmh == null || limitSpeedKmh == null) return rules
    if (warningSpeedKmh <= 0.0 || limitSpeedKmh <= warningSpeedKmh) return rules

    return rules + AlertRule(
        boardId = boardId,
        id = "native:legal-mode:speed",
        controlId = "speed",
        threshold = warningSpeedKmh,
        thresholdMax = limitSpeedKmh,
        enabled = true,
        spec = "geiger:soft",
        createdAt = 0L,
    )
}

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `effectiveAlertThresholds`
 * @parity /src/modules/alerts/lib/resolvedAlertRules.ts `resolvedAlertRules`
 */
fun effectiveAlertThresholds(
    rule: AlertRule,
    refloatConfigValues: Map<String, Any>,
    motorConfigValues: Map<String, Any>,
): Pair<Double, Double?>? {
    if (rule.thresholdKind != "config-relative") return rule.threshold to rule.thresholdMax
    val base = resolveConfigRelativeBase(rule.configFieldId, refloatConfigValues, motorConfigValues) ?: return null
    return (base + (rule.thresholdOffset ?: return null)) to rule.thresholdMaxOffset?.let { base + it }
}

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `resolveFixedAlertRule`
 */
fun resolveFixedAlertRule(
    rule: AlertRule,
    refloatConfigValues: Map<String, Any>,
    motorConfigValues: Map<String, Any>,
): AlertRule? {
    if (!rule.enabled) return null
    val effective = effectiveAlertThresholds(rule, refloatConfigValues, motorConfigValues) ?: return null
    if (!effective.first.isFinite()) return null
    val maxThreshold = effective.second
    if (maxThreshold != null && !maxThreshold.isFinite()) return null
    return rule.copy(
        threshold = effective.first,
        thresholdMax = maxThreshold,
        thresholdKind = "fixed",
        configFieldId = null,
        thresholdOffset = null,
        thresholdMaxOffset = null,
    )
}

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `resolveFixedAlertRules`
 */
fun resolveFixedAlertRules(
    rules: List<AlertRule>,
    refloatConfigValues: Map<String, Any>,
    motorConfigValues: Map<String, Any>,
): List<AlertRule> = rules.mapNotNull { resolveFixedAlertRule(it, refloatConfigValues, motorConfigValues) }

/**
 * @parity /modules/vescape-core/core/swift/alerts/AlertEngine.swift `AlertEngine`
 */
class AlertEngine(private val nowMs: () -> Long = { System.currentTimeMillis() }) {
    private val lastFiredAt = HashMap<String, Long>()
    private val armedState = HashMap<String, Boolean>()
    private var configValues: Map<String, Any> = emptyMap()
    private var motorConfigValues: Map<String, Any> = emptyMap()

    fun updateBoardConfigValues(values: Map<String, Any>) { configValues = values }

    fun updateMotorConfigValues(values: Map<String, Any>) { motorConfigValues = values }

    fun resetAlertState() {
        lastFiredAt.clear()
        armedState.clear()
    }

    fun evaluate(
        rules: List<AlertRule>,
        t: RefloatTelemetry,
        batteryPercent: Double? = null,
    ): List<FiredAlert> = evaluateRules(rules, batteryPercent) { extractAlertValue(it, t) }

    fun evaluateValues(
        rules: List<AlertRule>,
        values: Map<String, Double>,
        batteryPercent: Double? = null,
    ): List<FiredAlert> = evaluateRules(rules, batteryPercent) { values[it] }

    private fun evaluateRules(
        rules: List<AlertRule>,
        batteryPercent: Double?,
        valueFor: (String) -> Double?,
    ): List<FiredAlert> {
        if (rules.isEmpty()) return emptyList()
        val now = nowMs()
        val fired = mutableListOf<FiredAlert>()

        for (rule in rules) {
            val effective = effectiveThresholds(rule) ?: continue
            val value = valueFor(rule.controlId) ?: continue
            val compareValue = if (rule.controlId == "battery" && batteryPercent != null) batteryPercent else value
            val aboveDir = alertDirectionIsAbove(rule.controlId)
            val triggered = if (aboveDir) compareValue >= effective.first else compareValue <= effective.first

            val ceiling = effective.second
            if (ceiling != null && if (aboveDir) ceiling > effective.first else ceiling < effective.first) {
                if (!triggered) continue
                fired.add(rule.toFiredAlert(
                    value = value,
                    rangeDepth = alertRangeDepth(compareValue, effective.first, ceiling, aboveDir),
                    now = now,
                    effective = effective,
                ))
                continue
            }

            val armed = armedState[rule.id] ?: true
            if (!triggered) {
                if (!armed && hasRearmed(compareValue, rule, effective.first, aboveDir)) {
                    armedState[rule.id] = true
                    lastFiredAt.remove(rule.id)
                }
                continue
            }
            if (!armed) {
                val repeatMs = (rule.repeatEverySeconds ?: continue) * 1_000L
                if (now - (lastFiredAt[rule.id] ?: 0L) < repeatMs) continue
            }
            armedState[rule.id] = false
            lastFiredAt[rule.id] = now
            fired.add(rule.toFiredAlert(value = value, rangeDepth = null, now = now, effective = effective))
        }

        return coalesceByControl(
            fired.sortedWith(
                compareBy<FiredAlert> { if (it.rangeDepth != null) 0 else 1 }
                    .thenByDescending {
                        if (alertDirectionIsAbove(it.controlId)) it.threshold else -it.threshold
                    }
            )
        )
    }

    private fun coalesceByControl(sorted: List<FiredAlert>): List<FiredAlert> {
        val announced = HashSet<String>()
        return sorted.filter { alert ->
            alert.rangeDepth != null || announced.add(alert.controlId)
        }
    }

    private fun AlertRule.toFiredAlert(value: Double, rangeDepth: Double?, now: Long, effective: Pair<Double, Double?>) = FiredAlert(
        ruleId = id,
        controlId = controlId,
        value = value,
        threshold = effective.first,
        thresholdMax = effective.second,
        spec = spec,
        rangeDepth = rangeDepth,
        firedAt = now,
    )

    private fun effectiveThresholds(rule: AlertRule): Pair<Double, Double?>? =
        effectiveAlertThresholds(rule, configValues, motorConfigValues)

    private fun hasRearmed(compareValue: Double, rule: AlertRule, effectiveThreshold: Double, aboveDir: Boolean): Boolean {
        val margin = alertRearmMargin(rule.controlId, effectiveThreshold)
        return if (aboveDir) compareValue < effectiveThreshold - margin else compareValue > effectiveThreshold + margin
    }

    private fun alertRearmMargin(controlId: String, threshold: Double): Double =
        telemetryMetricByControlId[controlId]?.alertRearmMargin ?: (abs(threshold) * 0.02)

    private fun alertDirectionIsAbove(controlId: String): Boolean =
        telemetryMetricByControlId[controlId]?.alertAbove ?: true

    private fun alertRangeDepth(
        value: Double,
        threshold: Double,
        thresholdMax: Double,
        aboveDir: Boolean,
    ): Double? {
        if (thresholdMax == threshold) return null
        val span = if (aboveDir) thresholdMax - threshold else threshold - thresholdMax
        if (span <= 0.0) return null
        val depth = if (aboveDir) value - threshold else threshold - value
        return (depth / span).coerceIn(0.0, 1.0)
    }

    private fun extractAlertValue(controlId: String, t: RefloatTelemetry): Double? = when (controlId) {
        "speed"           -> abs(t.speed)
        "battery"         -> t.batteryVoltage
        "duty"            -> abs(t.dutyCycle) * 100.0
        "motor-temp"      -> t.tempMotor?.takeIf { it > 0 }
        "motor-current"   -> t.motorCurrent
        "controller-temp" -> t.tempMosfet
        "batt-current"    -> t.batteryCurrent
        "imu"             -> t.pitch
        "footpad"         -> t.adc1
        else              -> null
    }
}
