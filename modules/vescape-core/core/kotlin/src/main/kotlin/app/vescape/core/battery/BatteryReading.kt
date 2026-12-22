package app.vescape.core.battery

/** @parity /modules/vescape-core/core/swift/battery/BatteryReading.swift */
data class BatteryReading(
    val capturedAtMs: Long,
    val cellVoltages: List<Double>,
)
