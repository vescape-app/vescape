package expo.modules.vescapecore.externalbattery

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import app.vescape.core.battery.BmsDrivers
import app.vescape.core.battery.ExternalBattery
import app.vescape.core.battery.ExternalBatteryConnection
import app.vescape.core.battery.ExternalBatteryPhase
import app.vescape.core.battery.ExternalBatteryScanLog
import app.vescape.core.battery.ExternalBatterySession
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.diagnostics.DiagnosticReporter
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.runtime.HandlerScheduler
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.AppDataScope
import expo.modules.vescapecore.virtualboard.VirtualBatteries
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** @parity /modules/vescape-core/ios/externalbattery/ExternalBatterySessionController.swift */
@AnyThread
internal object ExternalBatterySessionManager {
    private var emit: ((String, Map<String, Any?>) -> Unit)? = null
    private var frontend: Any? = null

    private val handler = Handler(Looper.getMainLooper())
    private val storage = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private val scanner =
        ExternalBatteryScanner(handler, ExternalBatteryScanLog(::record), onFound = ::onFound, onError = ::onScanError)
    private val session = ExternalBatterySession(
        scheduler = HandlerScheduler(handler),
        nowMs = System::currentTimeMillis,
        transportFor = { deviceId, gatt ->
            val app = requireNotNull(appContext) { "ExternalBatterySessionManager used before load" }
            VirtualBatteries.create(app, handler, deviceId) ?: ExternalBatteryGatt(app, handler, deviceId, gatt, ::record)
        },
        log = ::record,
        onChanged = ::publish,
    )

    @Volatile private var appContext: Context? = null
    private var visible = true
    private var scanWanted = false

    fun load(context: Context) {
        val app = context.applicationContext
        appContext = app
        storage.launch {
            val batteries = try {
                store(app).batteries()
            } catch (error: Throwable) {
                RecordingStorageFailure.reportRead("external_battery_list", error)
                return@launch
            }
            handler.post { session.setBatteries(batteries) }
        }
    }

    fun setBoardLink(deviceId: String?, connectedBoardId: String?) {
        handler.post { session.setBoardLink(deviceId, connectedBoardId) }
    }

    fun setVisible(visible: Boolean) {
        handler.post {
            this.visible = visible
            session.setVisible(visible)
            updateScan()
            if (visible) publish()
        }
    }

    fun emitState() {
        handler.post { publish() }
    }

    fun setWatched(batteryIds: Set<String>) {
        handler.post { session.setWatched(batteryIds) }
    }

    /** @parity /modules/vescape-core/ios/externalbattery/ExternalBatterySessionController.swift `attachFrontend` */
    fun attachFrontend(frontend: Any, emit: (String, Map<String, Any?>) -> Unit) {
        handler.post {
            this.frontend = frontend
            this.emit = emit
        }
    }

    /** @parity /modules/vescape-core/ios/externalbattery/ExternalBatterySessionController.swift `detachFrontend` */
    fun detachFrontend(frontend: Any) {
        handler.post {
            if (this.frontend !== frontend) return@post
            this.frontend = null
            emit = null
            setScanning(false)
            setWatched(emptySet())
            stopCandidate()
        }
    }

    fun setScanning(scanning: Boolean) {
        handler.post {
            scanWanted = scanning
            updateScan()
        }
    }

    fun startCandidate(deviceId: String, typeId: String) {
        handler.post { session.startCandidate(deviceId, typeId) }
    }

    fun stopCandidate() {
        handler.post { session.stopCandidate() }
    }

    fun saveCandidate(name: String, boardId: String?, onResult: (String?) -> Unit) {
        keepCandidate(onResult) { candidate ->
            ExternalBattery(UUID.randomUUID().toString(), name, candidate.typeId, boardId, candidate.deviceId)
        }
    }

    fun linkCandidate(batteryId: String, onResult: (Boolean) -> Unit) {
        keepCandidate({ onResult(it != null) }) { candidate ->
            session.batteries.firstOrNull { it.id == batteryId && it.typeId == candidate.typeId }
        }
    }

    fun update(batteryId: String, name: String, boardId: String?, onResult: (Boolean) -> Unit) {
        change("external_battery_update", onResult) { store ->
            val current = store.batteries().firstOrNull { it.id == batteryId } ?: return@change false
            store.save(current.copy(name = name, boardId = boardId), System.currentTimeMillis())
            true
        }
    }

    fun delete(batteryId: String, onResult: (Boolean) -> Unit) {
        change("external_battery_delete", onResult) { store ->
            store.delete(batteryId)
            true
        }
    }

    private fun keepCandidate(
        onResult: (String?) -> Unit,
        batteryFor: (ExternalBatteryConnection) -> ExternalBattery?,
    ) {
        handler.post {
            val candidate = session.candidate?.takeIf { it.link.reading != null }
            val battery = candidate?.let(batteryFor) ?: return@post onResult(null)
            val isNew = session.batteries.none { it.id == battery.id }
            change(
                operation = "external_battery_save",
                onResult = { saved -> onResult(battery.id.takeIf { saved }) },
                beforeApply = { if (session.candidate === candidate) session.adoptCandidate(battery.id) },
            ) { store ->
                val nowMs = System.currentTimeMillis()
                store.linkDevice(battery.id, candidate.deviceId, nowMs)
                if (isNew) store.save(battery, nowMs)
                true
            }
        }
    }

    private fun change(
        operation: String,
        onResult: (Boolean) -> Unit,
        beforeApply: () -> Unit = {},
        write: suspend (ExternalBatteryStore) -> Boolean,
    ) {
        val app = appContext ?: return onResult(false)
        storage.launch {
            val batteries = try {
                val store = store(app)
                if (write(store)) store.batteries() else null
            } catch (error: Throwable) {
                RecordingStorageFailure.report(operation, "write_failed", error)
                null
            }
            handler.post {
                record("external_battery_store", mapOf("phase" to operation, "message" to if (batteries != null) "saved" else "not saved"))
                if (batteries != null) {
                    beforeApply()
                    session.setBatteries(batteries)
                    AppDataRepository.notifyDataChanged(AppDataScope.SETTINGS)
                }
                onResult(batteries != null)
            }
        }
    }

    private fun record(eventName: String, properties: Map<String, Any?>) {
        val app = appContext ?: return
        DiagnosticReporter.get(app).capture(eventName, properties + mapOf("operation" to "external_battery"))
    }

    private fun store(context: Context) = ExternalBatteryStore(VescapeDatabase.get(context).vescapeDao())

    @MainThread
    private fun updateScan() {
        val app = appContext
        if (scanWanted && visible && app != null) scanner.start(app) else scanner.stop()
    }

    @MainThread
    /** @parity /modules/vescape-core/src/index.ts `ExternalBatteryDeviceEvent` */
    private fun onFound(found: ExternalBatteryAdvertisement) {
        if (session.isTaken(found.deviceId)) return
        emit?.invoke(
            "onExternalBatteryDevice",
            mapOf(
                "id" to found.deviceId,
                "name" to found.name,
                "type" to found.driver.typeId,
                "typeLabel" to found.driver.label,
                "rssi" to found.rssi,
            ),
        )
    }

    @MainThread
    private fun onScanError(error: String) {
        emit?.invoke("onExternalBatteryScanError", mapOf("error" to error))
    }

    @MainThread
    /** @parity /modules/vescape-core/src/index.ts `ExternalBatteryStateEvent` */
    private fun publish() {
        val state = mapOf(
            "batteries" to session.batteries.map { battery ->
                mapOf(
                    "id" to battery.id,
                    "name" to battery.name,
                    "typeLabel" to BmsDrivers.byTypeId(battery.typeId)?.label,
                    "type" to battery.typeId,
                    "boardId" to battery.boardId,
                    "linked" to (battery.deviceId != null),
                ) + describe(session.connection(battery.id))
            },
            "candidate" to session.candidate?.let {
                mapOf("deviceId" to it.deviceId, "type" to it.typeId) + describe(it)
            },
        )
        emit?.invoke("onExternalBatteryState", state)
    }

    /** @parity /modules/vescape-core/src/index.ts `ExternalBatteryConnection` */
    private fun describe(connection: ExternalBatteryConnection?): Map<String, Any?> = mapOf(
        "phase" to (connection?.link?.phase ?: ExternalBatteryPhase.IDLE).wire,
        "error" to connection?.link?.error?.wire,
        "reading" to connection?.link?.reading?.let {
            mapOf("capturedAtMs" to it.capturedAtMs, "cellVoltages" to it.cellVoltages)
        },
        "rssi" to connection?.link?.rssi,
    )
}
