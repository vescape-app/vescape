package app.vescape.core.battery

import androidx.annotation.MainThread

private const val MAX_LOGGED_DEVICES = 100

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLog.swift `ExternalBatteryLog` */
fun interface ExternalBatteryLog {
    fun record(eventName: String, properties: Map<String, Any?>)
}

fun ByteArray.toLogHex(): String = joinToString("") { "%02x".format(it) }

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLog.swift `ExternalBatteryScanLog` */
@MainThread
class ExternalBatteryScanLog(private val log: ExternalBatteryLog) {
    private val seen = HashSet<Pair<String, String?>>()
    private var running = false

    fun started() {
        seen.clear()
        running = true
        log.record("external_battery_scan_started", emptyMap())
    }

    fun found(deviceId: String, name: String?, serviceUuids: List<String>, rssi: Int, typeId: String?) {
        if (!running || seen.size >= MAX_LOGGED_DEVICES) return
        if (name == null && serviceUuids.isEmpty()) return
        if (!seen.add(deviceId to name)) return
        log.record(
            "external_battery_scan_device",
            mapOf(
                "message" to (name ?: "(no name)"),
                "phase" to if (typeId == null) "ignored" else "matched",
                "bms_type" to typeId,
                "ble_id" to deviceId.takeIf { typeId != null },
                "services" to serviceUuids.joinToString(" "),
                "rssi" to rssi,
            ),
        )
    }

    fun failed(reason: String) {
        running = false
        log.record("external_battery_scan_failed", mapOf("message" to reason))
    }

    fun stopped() {
        if (!running) return
        running = false
        log.record("external_battery_scan_stopped", mapOf("message" to "${seen.size} devices"))
    }
}
