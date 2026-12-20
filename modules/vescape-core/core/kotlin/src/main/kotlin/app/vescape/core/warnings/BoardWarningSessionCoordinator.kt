package app.vescape.core.warnings

import androidx.annotation.MainThread
import app.vescape.core.config.BoardConfigNumberField
import app.vescape.core.protocol.BmsTelemetry

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningSessionCoordinator.swift `BoardWarningToggleAction`
 */
enum class BoardWarningToggleAction {
    NONE,
    EVALUATE_FRESH_CONFIG,
    SCHEDULE_CONFIG_READ,
}

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningSessionCoordinator.swift `BoardWarningSessionSink`
 */
@MainThread
interface BoardWarningSessionSink {
    fun onFinding(boardId: String, kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String)
    fun onConfigSafetyReport(boardId: String, report: ConfigSafetyReport, retiredWire: List<String>)
    fun onSessionEndClean(boardId: String, cleanKinds: List<BoardWarningKind>)
    fun onEvaluationFailure(site: String, error: Throwable)
}

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningSessionCoordinator.swift `BoardWarningSessionCoordinator`
 */
@MainThread
class BoardWarningSessionCoordinator(
    private val sink: BoardWarningSessionSink,
    private val cellSpreadDetector: CellSpreadDetector = CellSpreadDetector(),
    private val batteryConfigMismatchDetector: BatteryConfigMismatchDetector = BatteryConfigMismatchDetector(),
) {
    var enabled: Boolean = true
        private set

    fun beginSession() {
        cellSpreadDetector.reset()
        batteryConfigMismatchDetector.reset()
    }

    fun setEnabled(
        nextEnabled: Boolean,
        linkTrusted: Boolean,
        hasFreshBoardConfig: Boolean,
    ): BoardWarningToggleAction {
        val wasEnabled = enabled
        enabled = nextEnabled
        if (!wasEnabled && nextEnabled && linkTrusted) {
            return if (hasFreshBoardConfig) {
                BoardWarningToggleAction.EVALUATE_FRESH_CONFIG
            } else {
                BoardWarningToggleAction.SCHEDULE_CONFIG_READ
            }
        }
        return BoardWarningToggleAction.NONE
    }

    fun onManualClear(activeBoardId: String?, clearedBoardId: String, kindWire: String?) {
        if (activeBoardId != clearedBoardId) return
        if (kindWire == null || kindWire == BoardWarningKind.CELL_SPREAD.wire) {
            cellSpreadDetector.reset()
        }
        if (kindWire == null || kindWire == BoardWarningKind.BATTERY_CONFIG_MISMATCH.wire) {
            batteryConfigMismatchDetector.reset()
        }
    }

    fun onBms(boardId: String?, bms: BmsTelemetry, configuredSeriesCount: Int?) {
        if (!enabled || boardId == null) return
        guardEval("cell_spread") {
            val finding = cellSpreadDetector.onFrame(
                cellVoltages = bms.cellVoltages,
                balancing = bms.balancing,
                vCharge = bms.vCharge,
                atMs = bms.capturedAt,
            ) ?: return@guardEval
            sink.onFinding(boardId, BoardWarningKind.CELL_SPREAD, finding.severity, finding.payloadJson)
        }
        guardEval("battery_config_mismatch") {
            val payloadJson = batteryConfigMismatchDetector.onFrame(
                bmsCellCount = bms.cellVoltages.size,
                configuredSeries = configuredSeriesCount,
            ) ?: return@guardEval
            sink.onFinding(boardId, BoardWarningKind.BATTERY_CONFIG_MISMATCH, BoardWarningSeverity.WARN, payloadJson)
        }
    }

    fun evaluateConfigSafety(
        boardId: String?,
        readNumber: (BoardConfigNumberField) -> Double?,
        seriesCount: Int?,
        firmwareVersion: String?,
    ) {
        if (!enabled || boardId == null) return
        guardEval("config_safety") {
            val perCellSupported = ConfigSafetyDetector.supportsPerCellVoltage(firmwareVersion)
            val report = ConfigSafetyDetector.evaluate(readNumber, seriesCount, perCellSupported)
            sink.onConfigSafetyReport(boardId, report, BoardWarningKind.RETIRED_WIRE)
        }
    }

    fun endSession(boardId: String?) {
        val cleanKinds = mutableListOf<BoardWarningKind>()
        if (enabled && boardId != null) {
            if (cellSpreadDetector.sessionEndClean()) cleanKinds += BoardWarningKind.CELL_SPREAD
            if (batteryConfigMismatchDetector.sessionEndClean()) {
                cleanKinds += BoardWarningKind.BATTERY_CONFIG_MISMATCH
            }
            if (cleanKinds.isNotEmpty()) sink.onSessionEndClean(boardId, cleanKinds)
        }
        cellSpreadDetector.reset()
        batteryConfigMismatchDetector.reset()
    }

    private inline fun guardEval(site: String, block: () -> Unit) {
        try {
            block()
        } catch (error: Throwable) {
            sink.onEvaluationFailure(site, error)
        }
    }
}
