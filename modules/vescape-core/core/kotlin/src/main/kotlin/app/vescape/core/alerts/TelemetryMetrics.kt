package app.vescape.core.alerts

/**
 * @parity /modules/vescape-core/core/swift/alerts/TelemetryMetrics.swift
 */
data class TelemetryMetricDef(
    val controlId: String,
    val unit: String,
    val decimals: Int,
    val alertAbove: Boolean = true,
    val alertRearmMargin: Double,
)

private val TELEMETRY_METRIC_DEFS = listOf(
    TelemetryMetricDef("speed",           "km/h", 0, alertRearmMargin = 3.0),
    TelemetryMetricDef("battery",         "V",    1, alertAbove = false, alertRearmMargin = 10.0),
    TelemetryMetricDef("duty",            "%",    0, alertRearmMargin = 5.0),
    TelemetryMetricDef("motor-temp",      "°C",   0, alertRearmMargin = 3.0),
    TelemetryMetricDef("motor-current",   "A",    0, alertRearmMargin = 5.0),
    TelemetryMetricDef("controller-temp", "°C",   0, alertRearmMargin = 3.0),
    TelemetryMetricDef("batt-current",    "A",    0, alertRearmMargin = 5.0),
    TelemetryMetricDef("imu",             "°",    1, alertRearmMargin = 2.0),
)

val telemetryMetricByControlId: Map<String, TelemetryMetricDef> =
    TELEMETRY_METRIC_DEFS.associateBy { it.controlId }

fun TelemetryMetricDef.formatValue(value: Double): String = "%.${decimals}f".format(value)

fun TelemetryMetricDef.formatValueWithUnit(value: Double): String =
    "${formatValue(value)}$unit"
