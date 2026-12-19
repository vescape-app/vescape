package app.vescape.core.alerts

import kotlin.math.abs

/**
 * @parity /modules/vescape-core/core/swift/alerts/SpeedScaledAlertGain.swift `speedScaledAlertGain`
 */
fun speedScaledAlertGain(
    enabled: Boolean,
    minPercent: Int,
    minSpeedKmh: Int,
    maxSpeedKmh: Int,
    speedKmh: Double?,
): Float {
    if (!enabled) return 1f
    val minGain = minPercent.coerceIn(10, 90) / 100f
    if (speedKmh == null || !speedKmh.isFinite()) return minGain
    val speed = abs(speedKmh)
    if (speed <= minSpeedKmh) return minGain
    if (maxSpeedKmh <= minSpeedKmh || speed >= maxSpeedKmh) return 1f
    val fraction = ((speed - minSpeedKmh) / (maxSpeedKmh - minSpeedKmh)).toFloat().coerceIn(0f, 1f)
    return minGain + (1f - minGain) * fraction
}
