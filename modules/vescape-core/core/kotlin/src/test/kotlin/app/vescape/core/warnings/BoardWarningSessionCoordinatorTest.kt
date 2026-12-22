package app.vescape.core.warnings

import app.vescape.core.config.BoardConfigNumberField
import app.vescape.core.protocol.BmsTelemetry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningSessionCoordinatorTests.swift
 */
class BoardWarningSessionCoordinatorTest {
    private class RecordingSink : BoardWarningSessionSink {
        val findings = mutableListOf<Triple<String, BoardWarningKind, BoardWarningSeverity>>()
        val configReports = mutableListOf<Pair<String, ConfigSafetyReport>>()
        val cleanSessions = mutableListOf<Pair<String, List<BoardWarningKind>>>()
        val failures = mutableListOf<String>()

        override fun onFinding(
            boardId: String,
            kind: BoardWarningKind,
            severity: BoardWarningSeverity,
            payloadJson: String,
        ) {
            findings += Triple(boardId, kind, severity)
        }

        override fun onConfigSafetyReport(
            boardId: String,
            report: ConfigSafetyReport,
            retiredWire: List<String>,
        ) {
            configReports += boardId to report
        }

        override fun onSessionEndClean(boardId: String, cleanKinds: List<BoardWarningKind>) {
            cleanSessions += boardId to cleanKinds
        }

        override fun onEvaluationFailure(site: String, error: Throwable) {
            failures += site
        }
    }

    private fun bms(
        cells: List<Double>,
        atMs: Long,
    ): BmsTelemetry = BmsTelemetry(
        capturedAt = atMs,
        voltageTotal = cells.sum(),
        vCharge = 0.0,
        current = 0.0,
        currentIc = 0.0,
        ampHours = 0.0,
        wattHours = 0.0,
        soc = 0.8,
        soh = 1.0,
        cellVoltages = cells,
        balancing = List(cells.size) { false },
        temps = emptyList(),
        tempIc = 25.0,
        tempHum = 25.0,
        humidity = 0.0,
        tempMaxCell = 25.0,
        canId = null,
    )

    @Test
    fun `toggle-on routes fresh evaluation or config read only when link is trusted`() {
        val sink = RecordingSink()
        val coordinator = BoardWarningSessionCoordinator(sink)

        assertEquals(
            BoardWarningToggleAction.NONE,
            coordinator.setEnabled(nextEnabled = true, linkTrusted = true, hasFreshBoardConfig = true),
        )
        assertEquals(
            BoardWarningToggleAction.NONE,
            coordinator.setEnabled(nextEnabled = false, linkTrusted = true, hasFreshBoardConfig = true),
        )
        assertEquals(
            BoardWarningToggleAction.NONE,
            coordinator.setEnabled(nextEnabled = true, linkTrusted = false, hasFreshBoardConfig = true),
        )
        coordinator.setEnabled(nextEnabled = false, linkTrusted = false, hasFreshBoardConfig = false)
        assertEquals(
            BoardWarningToggleAction.EVALUATE_FRESH_CONFIG,
            coordinator.setEnabled(nextEnabled = true, linkTrusted = true, hasFreshBoardConfig = true),
        )
        coordinator.setEnabled(nextEnabled = false, linkTrusted = true, hasFreshBoardConfig = false)
        assertEquals(
            BoardWarningToggleAction.SCHEDULE_CONFIG_READ,
            coordinator.setEnabled(nextEnabled = true, linkTrusted = true, hasFreshBoardConfig = false),
        )
    }

    @Test
    fun `reports clean session end and resets detectors on manual clear`() {
        val sink = RecordingSink()
        val coordinator = BoardWarningSessionCoordinator(sink)
        coordinator.beginSession()

        val healthyCells = List(18) { 3.9 }
        repeat(3) { idx ->
            coordinator.onBms("b1", bms(healthyCells, atMs = 1_000L + idx * 500L), configuredSeriesCount = 18)
        }
        coordinator.endSession("b1")
        assertEquals(
            listOf("b1" to listOf(BoardWarningKind.CELL_SPREAD, BoardWarningKind.BATTERY_CONFIG_MISMATCH)),
            sink.cleanSessions,
        )

        coordinator.beginSession()
        val mismatchCells = List(16) { 3.9 }
        repeat(3) { idx ->
            coordinator.onBms("b1", bms(mismatchCells, atMs = 5_000L + idx * 500L), configuredSeriesCount = 18)
        }
        assertEquals(1, sink.findings.size)
        assertEquals(BoardWarningKind.BATTERY_CONFIG_MISMATCH, sink.findings.first().second)

        coordinator.onManualClear("b1", "b2", null)
        coordinator.onBms("b1", bms(mismatchCells, atMs = 7_000L), configuredSeriesCount = 18)
        assertEquals(1, sink.findings.size)

        coordinator.onManualClear("b1", "b1", BoardWarningKind.BATTERY_CONFIG_MISMATCH.wire)
        repeat(3) { idx ->
            coordinator.onBms("b1", bms(mismatchCells, atMs = 8_000L + idx * 500L), configuredSeriesCount = 18)
        }
        assertEquals(2, sink.findings.size)
    }

    @Test
    fun `evaluates config safety only when enabled`() {
        val sink = RecordingSink()
        val coordinator = BoardWarningSessionCoordinator(sink)
        val numbers = mapOf(
            BoardConfigNumberField.FAULT_ADC1 to 0.0,
            BoardConfigNumberField.FAULT_ADC2 to 0.0,
        )
        coordinator.setEnabled(nextEnabled = false, linkTrusted = true, hasFreshBoardConfig = true)
        coordinator.evaluateConfigSafety("b1", numbers::get, 18, "6.05")
        assertTrue(sink.configReports.isEmpty())

        coordinator.setEnabled(nextEnabled = true, linkTrusted = true, hasFreshBoardConfig = true)
        coordinator.evaluateConfigSafety("b1", numbers::get, 18, "6.05")
        assertEquals(1, sink.configReports.size)
        assertEquals(BoardWarningKind.FOOTPAD_DISABLED, sink.configReports.first().second.findings.first().kind)
    }
}
