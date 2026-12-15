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
    private val onChanged: () -> Unit,
) {
    var batteries: List<ExternalBattery> = emptyList()
        private set
    var candidate: ExternalBatteryConnection? = null
        private set

    private val connections = HashMap<String, ExternalBatteryConnection>()
    private var watched: Set<String> = emptySet()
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
        if (!visible) stopCandidate()
        refresh(retryNow = if (visible) watched else emptySet())
    }

    fun setBoardLink(deviceId: String?, connectedBoardId: String?) {
        if (boardDeviceId == deviceId && this.connectedBoardId == connectedBoardId) return
        boardDeviceId = deviceId
        this.connectedBoardId = connectedBoardId
        if (deviceId != null && candidate?.deviceId == deviceId) stopCandidate()
        refresh()
    }

    fun startCandidate(deviceId: String, typeId: String): Boolean {
        val driver = BmsDrivers.byTypeId(typeId) ?: return false
        if (!visible || isTaken(deviceId)) return false
        stopCandidate()
        val started = connect(deviceId, driver)
        candidate = started
        started.link.start()
        return true
    }

    fun stopCandidate() {
        val stopped = candidate ?: return
        candidate = null
        stopped.link.stop()
        onChanged()
    }

    fun adoptCandidate(batteryId: String) {
        val adopted = candidate ?: return
        candidate = null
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
        val boardConnected = battery.boardId != null && battery.boardId == connectedBoardId
        return boardConnected || (visible && battery.id in watched)
    }

    private fun connect(deviceId: String, driver: BmsDriver) = ExternalBatteryConnection(
        deviceId = deviceId,
        typeId = driver.typeId,
        link = ExternalBatteryLink(driver, transportFor(deviceId, driver.gatt), scheduler, nowMs, onChanged),
    )
}
