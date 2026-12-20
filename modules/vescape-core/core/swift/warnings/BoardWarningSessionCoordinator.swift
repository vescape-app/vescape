import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/warnings/BoardWarningSessionCoordinator.kt `BoardWarningToggleAction`
public enum BoardWarningToggleAction: Equatable, Sendable {
  case none
  case evaluateFreshConfig
  case scheduleConfigRead
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/warnings/BoardWarningSessionCoordinator.kt `BoardWarningSessionSink`
@MainActor
public protocol BoardWarningSessionSink: AnyObject {
  func onFinding(boardId: String, kind: BoardWarningKind, severity: BoardWarningSeverity, payloadJson: String)
  func onConfigSafetyReport(boardId: String, report: ConfigSafetyReport, retiredWire: [String])
  func onSessionEndClean(boardId: String, cleanKinds: [BoardWarningKind])
  func onEvaluationFailure(site: String, error: Error)
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/warnings/BoardWarningSessionCoordinator.kt `BoardWarningSessionCoordinator`
@MainActor
public final class BoardWarningSessionCoordinator {
  private weak var sink: BoardWarningSessionSink?
  private let cellSpreadDetector: CellSpreadDetector
  private let batteryConfigMismatchDetector: BatteryConfigMismatchDetector

  public private(set) var enabled = true

  public init(
    sink: BoardWarningSessionSink,
    cellSpreadDetector: CellSpreadDetector = CellSpreadDetector(),
    batteryConfigMismatchDetector: BatteryConfigMismatchDetector = BatteryConfigMismatchDetector()
  ) {
    self.sink = sink
    self.cellSpreadDetector = cellSpreadDetector
    self.batteryConfigMismatchDetector = batteryConfigMismatchDetector
  }

  public func beginSession() {
    cellSpreadDetector.reset()
    batteryConfigMismatchDetector.reset()
  }

  @discardableResult
  public func setEnabled(
    _ nextEnabled: Bool,
    linkTrusted: Bool,
    hasFreshBoardConfig: Bool
  ) -> BoardWarningToggleAction {
    let wasEnabled = enabled
    enabled = nextEnabled
    if !wasEnabled, nextEnabled, linkTrusted {
      return hasFreshBoardConfig ? .evaluateFreshConfig : .scheduleConfigRead
    }
    return .none
  }

  public func onManualClear(activeBoardId: String?, clearedBoardId: String, kindWire: String?) {
    guard activeBoardId == clearedBoardId else { return }
    if kindWire == nil || kindWire == BoardWarningKind.cellSpread.rawValue {
      cellSpreadDetector.reset()
    }
    if kindWire == nil || kindWire == BoardWarningKind.batteryConfigMismatch.rawValue {
      batteryConfigMismatchDetector.reset()
    }
  }

  public func onBms(boardId: String?, bms: BmsTelemetry, configuredSeriesCount: Int?) {
    guard enabled, let boardId else { return }
    do {
      if let finding = try cellSpreadDetector.onFrame(
        cellVoltages: bms.cellVoltages,
        balancing: bms.balancing,
        vCharge: bms.vCharge,
        atMs: bms.capturedAt
      ) {
        sink?.onFinding(
          boardId: boardId,
          kind: .cellSpread,
          severity: finding.severity,
          payloadJson: finding.payloadJson
        )
      }
    } catch {
      sink?.onEvaluationFailure(site: "cell_spread", error: error)
    }

    do {
      if let payloadJson = try batteryConfigMismatchDetector.onFrame(
        bmsCellCount: bms.cellVoltages.count,
        configuredSeries: configuredSeriesCount
      ) {
        sink?.onFinding(
          boardId: boardId,
          kind: .batteryConfigMismatch,
          severity: .warn,
          payloadJson: payloadJson
        )
      }
    } catch {
      sink?.onEvaluationFailure(site: "battery_config_mismatch", error: error)
    }
  }

  public func evaluateConfigSafety(
    boardId: String?,
    readNumber: (BoardConfigNumberField) -> Double?,
    seriesCount: Int?,
    firmwareVersion: String?
  ) {
    guard enabled, let boardId else { return }
    do {
      let perCellSupported = ConfigSafetyDetector.supportsPerCellVoltage(firmwareVersion)
      let report = try ConfigSafetyDetector.evaluate(
        number: readNumber,
        seriesCount: seriesCount,
        perCell: perCellSupported
      )
      sink?.onConfigSafetyReport(boardId: boardId, report: report, retiredWire: BoardWarningKind.retiredWire)
    } catch {
      sink?.onEvaluationFailure(site: "config_safety", error: error)
    }
  }

  public func endSession(boardId: String?) {
    if enabled, let boardId {
      var cleanKinds: [BoardWarningKind] = []
      if cellSpreadDetector.sessionEndClean() { cleanKinds.append(.cellSpread) }
      if batteryConfigMismatchDetector.sessionEndClean() { cleanKinds.append(.batteryConfigMismatch) }
      if !cleanKinds.isEmpty { sink?.onSessionEndClean(boardId: boardId, cleanKinds: cleanKinds) }
    }
    cellSpreadDetector.reset()
    batteryConfigMismatchDetector.reset()
  }
}
