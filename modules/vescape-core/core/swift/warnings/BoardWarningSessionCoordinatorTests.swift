import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/warnings/BoardWarningSessionCoordinatorTest.kt
@MainActor
final class BoardWarningSessionCoordinatorTests: XCTestCase {
  @MainActor
  private final class RecordingSink: BoardWarningSessionSink {
    var findings: [(String, BoardWarningKind, BoardWarningSeverity)] = []
    var configReports: [(String, ConfigSafetyReport)] = []
    var cleanSessions: [(String, [BoardWarningKind])] = []
    var failures: [String] = []

    func onFinding(boardId: String, kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String) {
      findings.append((boardId, kind, severity))
    }

    func onConfigSafetyReport(boardId: String, report: ConfigSafetyReport, retiredWire: [String]) {
      configReports.append((boardId, report))
    }

    func onSessionEndClean(boardId: String, cleanKinds: [BoardWarningKind]) {
      cleanSessions.append((boardId, cleanKinds))
    }

    func onEvaluationFailure(site: String, error: Error) {
      failures.append(site)
    }
  }

  private func bms(cells: [Double], atMs: Int64) -> BmsTelemetry {
    BmsTelemetry(
      capturedAt: atMs,
      voltageTotal: cells.reduce(0, +),
      vCharge: 0,
      current: 0,
      currentIc: 0,
      ampHours: 0,
      wattHours: 0,
      soc: 0.8,
      soh: 1.0,
      cellVoltages: cells,
      balancing: Array(repeating: false, count: cells.count),
      temps: [],
      tempIc: 25,
      tempHum: 25,
      humidity: 0,
      tempMaxCell: 25,
      canId: nil
    )
  }

  func testToggleOnRoutesFreshEvaluationOrConfigReadOnlyWhenLinkIsTrusted() {
    let sink = RecordingSink()
    let coordinator = BoardWarningSessionCoordinator(sink: sink)

    XCTAssertEqual(coordinator.setEnabled(true, linkTrusted: true, hasFreshBoardConfig: true), .none)
    XCTAssertEqual(coordinator.setEnabled(false, linkTrusted: true, hasFreshBoardConfig: true), .none)
    XCTAssertEqual(coordinator.setEnabled(true, linkTrusted: false, hasFreshBoardConfig: true), .none)
    _ = coordinator.setEnabled(false, linkTrusted: false, hasFreshBoardConfig: false)
    XCTAssertEqual(coordinator.setEnabled(true, linkTrusted: true, hasFreshBoardConfig: true), .evaluateFreshConfig)
    _ = coordinator.setEnabled(false, linkTrusted: true, hasFreshBoardConfig: false)
    XCTAssertEqual(coordinator.setEnabled(true, linkTrusted: true, hasFreshBoardConfig: false), .scheduleConfigRead)
  }

  func testReportsCleanSessionEndAndResetsDetectorsOnManualClear() {
    let sink = RecordingSink()
    let coordinator = BoardWarningSessionCoordinator(sink: sink)
    coordinator.beginSession()

    let healthyCells = Array(repeating: 3.9, count: 18)
    for idx in 0..<3 {
      coordinator.onBms(
        boardId: "b1",
        bms: bms(cells: healthyCells, atMs: 1_000 + Int64(idx) * 500),
        configuredSeriesCount: 18
      )
    }
    coordinator.endSession(boardId: "b1")
    XCTAssertEqual(sink.cleanSessions.count, 1)
    XCTAssertEqual(sink.cleanSessions.first?.0, "b1")
    XCTAssertEqual(sink.cleanSessions.first?.1, [.cellSpread, .batteryConfigMismatch])

    coordinator.beginSession()
    let mismatchCells = Array(repeating: 3.9, count: 16)
    for idx in 0..<3 {
      coordinator.onBms(
        boardId: "b1",
        bms: bms(cells: mismatchCells, atMs: 5_000 + Int64(idx) * 500),
        configuredSeriesCount: 18
      )
    }
    XCTAssertEqual(sink.findings.count, 1)
    XCTAssertEqual(sink.findings.first?.1, .batteryConfigMismatch)

    coordinator.onManualClear(activeBoardId: "b1", clearedBoardId: "b2", kindWire: nil)
    coordinator.onBms(boardId: "b1", bms: bms(cells: mismatchCells, atMs: 7_000), configuredSeriesCount: 18)
    XCTAssertEqual(sink.findings.count, 1)

    coordinator.onManualClear(
      activeBoardId: "b1",
      clearedBoardId: "b1",
      kindWire: BoardWarningKind.batteryConfigMismatch.rawValue
    )
    for idx in 0..<3 {
      coordinator.onBms(
        boardId: "b1",
        bms: bms(cells: mismatchCells, atMs: 8_000 + Int64(idx) * 500),
        configuredSeriesCount: 18
      )
    }
    XCTAssertEqual(sink.findings.count, 2)
  }

  func testEvaluatesConfigSafetyOnlyWhenEnabled() {
    let sink = RecordingSink()
    let coordinator = BoardWarningSessionCoordinator(sink: sink)
    let numbers: [BoardConfigNumberField: Double] = [
      .faultAdc1: 0.0,
      .faultAdc2: 0.0,
    ]
    _ = coordinator.setEnabled(false, linkTrusted: true, hasFreshBoardConfig: true)
    coordinator.evaluateConfigSafety(
      boardId: "b1",
      readNumber: { numbers[$0] },
      seriesCount: 18,
      firmwareVersion: "6.05"
    )
    XCTAssertTrue(sink.configReports.isEmpty)

    _ = coordinator.setEnabled(true, linkTrusted: true, hasFreshBoardConfig: true)
    coordinator.evaluateConfigSafety(
      boardId: "b1",
      readNumber: { numbers[$0] },
      seriesCount: 18,
      firmwareVersion: "6.05"
    )
    XCTAssertEqual(sink.configReports.count, 1)
    XCTAssertEqual(sink.configReports.first?.1.findings.first?.kind, .footpadDisabled)
  }
}
