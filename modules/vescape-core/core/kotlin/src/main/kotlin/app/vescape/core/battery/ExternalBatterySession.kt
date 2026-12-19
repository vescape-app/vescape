package app.vescape.core.battery

import androidx.annotation.MainThread
import app.vescape.core.runtime.Scheduler

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatterySession.swift `ExternalBattery` */
data class ExternalBattery(
    val id: String,
    val name: String,
    val typeId: String,
    val boardId: String?,
    val deviceId: String?,
)

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatterySession.swift `ExternalBatteryConnection` */
class ExternalBatteryConnection(
    val deviceId: String,
    val typeId: String,
    val link: ExternalBatteryLink,
)

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatterySession.swift `ExternalBatterySession` */
@MainThread
class ExternalBatterySession(
    private val scheduler: Scheduler,
    private val nowMs: () -> Long,
    private val transportFor: (deviceId: String, gatt: BmsGattProfile) -> ExternalBatteryTransport,
    private val log: ExternalBatteryLog,
    private val onChanged: () -> Unit,
) {
    var batteries: List<ExternalBattery> = emptyList()
        private set
    var candidate: ExternalBatteryConnection? = null
        private set

    private val connections = HashMap<String, ExternalBatteryConnection>()
    private var watched: Set<String> = emptySet()
    private var pausedCandidate: Pair<String, String>? = null
    private var visible = true
    private var boardDeviceId: String? = null
    private var connectedBoardId: String? = null

    fun connection(batteryId: String): ExternalBatteryConnection? = connections[batteryId]

    fun setBatteries(next: List<ExternalBattery>) {
        batteries = next
        refresh()
        onChanged()
    }

    fun setWatched(batteryIds: Set<String>) {
        val opened = batteryIds - watched
        watched = batteryIds
        refresh(retryNow = opened)
    }

    fun setVisible(visible: Boolean) {
        if (this.visible == visible) return
        this.visible = visible
        if (!visible) {
            val paused = candidate?.let { it.deviceId to it.typeId }
            stopCandidate()
            pausedCandidate = paused
        }
        refresh(retryNow = if (visible) watched else emptySet())
        val resumed = pausedCandidate.takeIf { visible } ?: return
        pausedCandidate = null
        startCandidate(resumed.first, resumed.second)
    }

    fun setBoardLink(deviceId: String?, connectedBoardId: String?) {
        if (boardDeviceId == deviceId && this.connectedBoardId == connectedBoardId) return
        val boardCameOn = this.connectedBoardId != connectedBoardId
        boardDeviceId = deviceId
        this.connectedBoardId = connectedBoardId
        if (deviceId != null && candidate?.deviceId == deviceId) stopCandidate()
        refresh(
            retryNow = if (boardCameOn) batteries.filter(::isBoardConnected).map { it.id }.toSet() else emptySet(),
        )
    }

    fun startCandidate(deviceId: String, typeId: String): Boolean {
        val driver = BmsDrivers.byTypeId(typeId)
        if (driver == null || !visible || isTaken(deviceId)) {
            log.record(
                "external_battery_connect_refused",
                mapOf(
                    "ble_id" to deviceId,
                    "bms_type" to typeId,
                    "visible" to visible,
                    "used_by_board" to (deviceId == boardDeviceId),
                    "already_saved" to batteries.any { it.deviceId == deviceId },
                ),
            )
            return false
        }
        stopCandidate()
        val started = connect(deviceId, driver)
        candidate = started
        started.link.start()
        return true
    }

    fun stopCandidate() {
        pausedCandidate = null
        val stopped = candidate ?: return
        candidate = null
        stopped.link.stop()
        onChanged()
    }

    fun adoptCandidate(batteryId: String) {
        val adopted = candidate ?: return
        candidate = null
        watched = watched + batteryId
        connections.put(batteryId, adopted)?.link?.stop()
    }

    fun isTaken(deviceId: String): Boolean =
        deviceId == boardDeviceId || batteries.any { it.deviceId == deviceId }

    private fun refresh(retryNow: Set<String> = emptySet()) {
        val devices = batteries.associate { it.id to it.deviceId }
        val stale = connections.filter { (id, connection) -> devices[id] != connection.deviceId }
        stale.forEach { (id, connection) ->
            connections.remove(id)
            connection.link.stop()
        }
        batteries.forEach { battery ->
            if (!isWanted(battery)) {
                connections[battery.id]?.link?.stop()
                return@forEach
            }
            val deviceId = battery.deviceId ?: return@forEach
            val driver = BmsDrivers.byTypeId(battery.typeId) ?: return@forEach
            val link = connections.getOrPut(battery.id) { connect(deviceId, driver) }.link
            if (link.phase == ExternalBatteryPhase.IDLE || battery.id in retryNow) link.start()
        }
    }

    private fun isWanted(battery: ExternalBattery): Boolean {
        if (battery.deviceId != null && battery.deviceId == boardDeviceId) return false
        return isBoardConnected(battery) || (visible && battery.id in watched)
    }

    private fun isBoardConnected(battery: ExternalBattery): Boolean =
        battery.boardId != null && battery.boardId == connectedBoardId

    private fun connect(deviceId: String, driver: BmsDriver): ExternalBatteryConnection {
        val boardConnected = { batteries.any { it.deviceId == deviceId && isBoardConnected(it) } }
        return ExternalBatteryConnection(
            deviceId = deviceId,
            typeId = driver.typeId,
            link = ExternalBatteryLink(
                driver = driver,
                transport = transportFor(deviceId, driver.gatt),
                scheduler = scheduler,
                nowMs = nowMs,
                isBoardConnected = boardConnected,
                log = { eventName, properties ->
                    log.record(
                        eventName,
                        properties + mapOf(
                            "ble_id" to deviceId,
                            "bms_type" to driver.typeId,
                            "visible" to visible,
                            "board_connected" to boardConnected(),
                        ),
                    )
                },
                onChanged = onChanged,
            ),
        )
    }
}
