import Foundation

/// @parity /modules/vescape-core/src/index.ts `ALERT_REPEAT_MIN_SECONDS`
/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `ALERT_REPEAT_MIN_SECONDS`
public let alertRepeatMinSeconds: Int64 = 3

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `normalizedAlertRepeatSeconds`
public func normalizedAlertRepeatSeconds(_ raw: Double?) -> Int64? {
  guard let raw, raw.isFinite, raw > 0 else { return nil }
  return max(alertRepeatMinSeconds, Int64(raw.rounded()))
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `AlertRule`
public struct AlertRule: Equatable, Sendable {
  public let boardId: String
  public let id: String
  public let controlId: String
  public let threshold: Double
  public let thresholdMax: Double?
  public var thresholdKind: String
  public var configFieldId: String?
  public var thresholdOffset: Double?
  public var thresholdMaxOffset: Double?
  public let enabled: Bool
  public let spec: String
  public let createdAt: Int64
  public var repeatEverySeconds: Int64?

  public init(
    boardId: String,
    id: String,
    controlId: String,
    threshold: Double,
    thresholdMax: Double?,
    thresholdKind: String = "fixed",
    configFieldId: String? = nil,
    thresholdOffset: Double? = nil,
    thresholdMaxOffset: Double? = nil,
    enabled: Bool,
    spec: String,
    createdAt: Int64,
    repeatEverySeconds: Int64? = nil
  ) {
    self.boardId = boardId
    self.id = id
    self.controlId = controlId
    self.threshold = threshold
    self.thresholdMax = thresholdMax
    self.thresholdKind = thresholdKind
    self.configFieldId = configFieldId
    self.thresholdOffset = thresholdOffset
    self.thresholdMaxOffset = thresholdMaxOffset
    self.enabled = enabled
    self.spec = spec
    self.createdAt = createdAt
    self.repeatEverySeconds = repeatEverySeconds
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `withLegalModeOverlay`
public func withLegalModeOverlay(
  _ rules: [AlertRule],
  boardId: String,
  enabled: Bool,
  warningSpeedKmh: Double?,
  limitSpeedKmh: Double?
) -> [AlertRule] {
  guard
    enabled,
    let warningSpeedKmh,
    let limitSpeedKmh,
    warningSpeedKmh > 0,
    limitSpeedKmh > warningSpeedKmh
  else { return rules }

  return rules + [
    AlertRule(
      boardId: boardId,
      id: "native:legal-mode:speed",
      controlId: "speed",
      threshold: warningSpeedKmh,
      thresholdMax: limitSpeedKmh,
      enabled: true,
      spec: "geiger:soft",
      createdAt: 0
    ),
  ]
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `effectiveAlertThresholds`
/// @parity /src/modules/alerts/lib/resolvedAlertRules.ts `resolvedAlertRules`
public func effectiveAlertThresholds(
  _ rule: AlertRule,
  refloatConfigValues: [String: Any],
  motorConfigValues: [String: Any]
) -> (Double, Double?)? {
  guard rule.thresholdKind == "config-relative" else { return (rule.threshold, rule.thresholdMax) }
  guard
    let base = resolveConfigRelativeBase(rule.configFieldId, refloat: refloatConfigValues, motor: motorConfigValues),
    let offset = rule.thresholdOffset
  else { return nil }
  return (base + offset, rule.thresholdMaxOffset.map { base + $0 })
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `resolveFixedAlertRule`
public func resolveFixedAlertRule(
  _ rule: AlertRule,
  refloatConfigValues: [String: Any],
  motorConfigValues: [String: Any]
) -> AlertRule? {
  guard rule.enabled else { return nil }
  guard let effective = effectiveAlertThresholds(
    rule,
    refloatConfigValues: refloatConfigValues,
    motorConfigValues: motorConfigValues
  ) else { return nil }
  guard effective.0.isFinite else { return nil }
  if let maxThreshold = effective.1, !maxThreshold.isFinite { return nil }
  return AlertRule(
    boardId: rule.boardId,
    id: rule.id,
    controlId: rule.controlId,
    threshold: effective.0,
    thresholdMax: effective.1,
    thresholdKind: "fixed",
    configFieldId: nil,
    thresholdOffset: nil,
    thresholdMaxOffset: nil,
    enabled: true,
    spec: rule.spec,
    createdAt: rule.createdAt,
    repeatEverySeconds: rule.repeatEverySeconds
  )
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `resolveFixedAlertRules`
public func resolveFixedAlertRules(
  _ rules: [AlertRule],
  refloatConfigValues: [String: Any],
  motorConfigValues: [String: Any]
) -> [AlertRule] {
  rules.compactMap {
    resolveFixedAlertRule($0, refloatConfigValues: refloatConfigValues, motorConfigValues: motorConfigValues)
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `FiredAlert`
public struct FiredAlert: Sendable {
  public let ruleId: String
  public let controlId: String
  public let value: Double
  public let threshold: Double
  public let thresholdMax: Double?
  public let spec: String
  public let rangeDepth: Double?
  public let firedAt: Int64

  public init(
    ruleId: String,
    controlId: String,
    value: Double,
    threshold: Double,
    thresholdMax: Double?,
    spec: String,
    rangeDepth: Double?,
    firedAt: Int64
  ) {
    self.ruleId = ruleId
    self.controlId = controlId
    self.value = value
    self.threshold = threshold
    self.thresholdMax = thresholdMax
    self.spec = spec
    self.rangeDepth = rangeDepth
    self.firedAt = firedAt
  }

  public func toMap() -> [String: Any?] {
    [
      "ruleId": ruleId,
      "controlId": controlId,
      "value": value,
      "threshold": threshold,
      "thresholdMax": thresholdMax,
      "spec": spec,
      "rangeDepth": rangeDepth,
      "firedAt": firedAt,
    ]
  }
}

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/AlertEngine.kt `AlertEngine`
public final class AlertEngine {
  private let nowMs: () -> Int64

  public init(nowMs: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) {
    self.nowMs = nowMs
  }

  private var lastFiredAt: [String: Int64] = [:]
  private var armedState: [String: Bool] = [:]
  private var configValues: [String: Any] = [:]
  private var motorConfigValues: [String: Any] = [:]

  public func updateBoardConfigValues(_ values: [String: Any]) { configValues = values }

  public func updateMotorConfigValues(_ values: [String: Any]) { motorConfigValues = values }

  public func resetAlertState() {
    lastFiredAt.removeAll(keepingCapacity: true)
    armedState.removeAll(keepingCapacity: true)
  }

  public func evaluate(
    rules: [AlertRule],
    telemetry t: RefloatTelemetry,
    batteryPercent: Double? = nil
  ) -> [FiredAlert] {
    evaluateRules(rules: rules, batteryPercent: batteryPercent) { self.extractAlertValue($0, t) }
  }

  public func evaluateValues(
    rules: [AlertRule],
    values: [String: Double],
    batteryPercent: Double? = nil
  ) -> [FiredAlert] {
    evaluateRules(rules: rules, batteryPercent: batteryPercent) { values[$0] }
  }

  private func evaluateRules(
    rules: [AlertRule],
    batteryPercent: Double?,
    valueFor: (String) -> Double?
  ) -> [FiredAlert] {
    guard !rules.isEmpty else { return [] }
    let now = nowMs()
    var fired: [FiredAlert] = []

    for rule in rules {
      guard let effective = effectiveThresholds(rule) else { continue }
      guard let value = valueFor(rule.controlId) else { continue }
      let compareValue = (rule.controlId == "battery" ? batteryPercent : nil) ?? value
      let aboveDir = alertDirectionIsAbove(rule.controlId)
      let triggered = aboveDir ? compareValue >= effective.0 : compareValue <= effective.0

      if let ceiling = effective.1, aboveDir ? ceiling > effective.0 : ceiling < effective.0 {
        if !triggered { continue }
        fired.append(firedAlert(
          rule,
          value: value,
          rangeDepth: alertRangeDepth(compareValue, threshold: effective.0, thresholdMax: ceiling, aboveDir: aboveDir),
          now: now, effective: effective
        ))
        continue
      }

      let armed = armedState[rule.id] ?? true
      if !triggered {
        if !armed && hasRearmed(compareValue, rule: rule, effectiveThreshold: effective.0, aboveDir: aboveDir) {
          armedState[rule.id] = true
          lastFiredAt.removeValue(forKey: rule.id)
        }
        continue
      }
      if !armed {
        guard let repeatSeconds = rule.repeatEverySeconds else { continue }
        if now - (lastFiredAt[rule.id] ?? 0) < repeatSeconds * 1_000 { continue }
      }
      armedState[rule.id] = false
      lastFiredAt[rule.id] = now
      fired.append(firedAlert(rule, value: value, rangeDepth: nil, now: now, effective: effective))
    }

    let sorted = fired.sorted { a, b in
      let aDepth = a.rangeDepth != nil
      let bDepth = b.rangeDepth != nil
      if aDepth != bDepth { return aDepth && !bDepth }
      let aKey = alertDirectionIsAbove(a.controlId) ? a.threshold : -a.threshold
      let bKey = alertDirectionIsAbove(b.controlId) ? b.threshold : -b.threshold
      return aKey > bKey
    }
    return coalesceByControl(sorted)
  }

  private func effectiveThresholds(_ rule: AlertRule) -> (Double, Double?)? {
    effectiveAlertThresholds(rule, refloatConfigValues: configValues, motorConfigValues: motorConfigValues)
  }

  private func coalesceByControl(_ sorted: [FiredAlert]) -> [FiredAlert] {
    var announced = Set<String>()
    return sorted.filter { alert in
      alert.rangeDepth != nil || announced.insert(alert.controlId).inserted
    }
  }

  private func firedAlert(_ rule: AlertRule, value: Double, rangeDepth: Double?, now: Int64, effective: (Double, Double?)) -> FiredAlert {
    FiredAlert(
      ruleId: rule.id,
      controlId: rule.controlId,
      value: value,
      threshold: effective.0,
      thresholdMax: effective.1,
      spec: rule.spec,
      rangeDepth: rangeDepth,
      firedAt: now
    )
  }

  private func hasRearmed(_ compareValue: Double, rule: AlertRule, effectiveThreshold: Double, aboveDir: Bool) -> Bool {
    let margin = alertRearmMargin(rule.controlId, effectiveThreshold)
    return aboveDir ? compareValue < effectiveThreshold - margin : compareValue > effectiveThreshold + margin
  }

  private func alertRearmMargin(_ controlId: String, _ threshold: Double) -> Double {
    telemetryMetricByControlId[controlId]?.alertRearmMargin ?? (abs(threshold) * 0.02)
  }

  private func alertDirectionIsAbove(_ controlId: String) -> Bool {
    telemetryMetricByControlId[controlId]?.alertAbove ?? true
  }

  private func alertRangeDepth(
    _ value: Double,
    threshold: Double,
    thresholdMax: Double,
    aboveDir: Bool
  ) -> Double? {
    guard thresholdMax != threshold else { return nil }
    let span = aboveDir ? (thresholdMax - threshold) : (threshold - thresholdMax)
    guard span > 0 else { return nil }
    let depth = aboveDir ? (value - threshold) : (threshold - value)
    return min(max(depth / span, 0.0), 1.0)
  }

  private func extractAlertValue(_ controlId: String, _ t: RefloatTelemetry) -> Double? {
    switch controlId {
    case "speed": return abs(t.speed)
    case "battery": return t.batteryVoltage
    case "duty": return abs(t.dutyCycle) * 100.0
    case "motor-temp": return t.tempMotor.flatMap { $0 > 0 ? $0 : nil }
    case "motor-current": return t.motorCurrent
    case "controller-temp": return t.tempMosfet
    case "batt-current": return t.batteryCurrent
    case "imu": return t.pitch
    case "footpad": return t.adc1
    default: return nil
    }
  }
}
