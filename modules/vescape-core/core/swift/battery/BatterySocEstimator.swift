import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/BatterySocEstimator.kt
/// @platform-diff Android is a singleton that throws when its bundled catalog cannot load; iOS is an instance
/// that reports the failure to its owner once and keeps running without presets. Curve math is identical.
public final class BatterySocEstimator {
  public enum CatalogFailure: Equatable, Sendable {
    case missing
    case corrupt
  }

  struct SocPoint { let voltage: Double; let soc: Double }
  private struct NormPoint { let norm: Double; let soc: Double }
  struct CellPreset { let id: String; let socCurve: [SocPoint]; let internalResistanceMilliOhm: Int }

  private static let manualCurve: [NormPoint] = [
    NormPoint(norm: 1.0, soc: 100.0),
    NormPoint(norm: 0.95, soc: 90.0),
    NormPoint(norm: 0.9, soc: 75.0),
    NormPoint(norm: 0.82, soc: 55.0),
    NormPoint(norm: 0.72, soc: 35.0),
    NormPoint(norm: 0.55, soc: 18.0),
    NormPoint(norm: 0.35, soc: 7.0),
    NormPoint(norm: 0.15, soc: 2.0),
    NormPoint(norm: 0.0, soc: 0.0),
  ]

  private static let defaultInternalResistanceMilliOhm = 18

  private let lock = NSLock()
  private var presetById: [String: CellPreset] = [:]
  private var loadAttempted = false
  private let presetLoader: () throws -> String
  private let onCatalogFailure: (CatalogFailure) -> Void

  public init(
    presetLoader: @escaping () throws -> String = BatterySocEstimator.bundledPresetsJson,
    onCatalogFailure: @escaping (CatalogFailure) -> Void
  ) {
    self.presetLoader = presetLoader
    self.onCatalogFailure = onCatalogFailure
  }

  var isLoaded: Bool { lock.withLock { !presetById.isEmpty } }

  public func ensureLoaded() {
    if let failure = lock.withLock({ loadBundledIfNeeded() }) { onCatalogFailure(failure) }
  }

  private func loadBundledIfNeeded() -> CatalogFailure? {
    guard presetById.isEmpty, !loadAttempted else { return nil }
    loadAttempted = true
    // intentional-suppression: ensureLoaded reports the missing catalog to its owner
    guard let json = try? presetLoader() else { return .missing }
    if let presets = Self.parsePresets(json) { presetById = presets }
    return presetById.isEmpty ? .corrupt : nil
  }

  public func loadPresets(_ json: String) {
    lock.withLock {
      loadAttempted = true
      if let presets = Self.parsePresets(json) { presetById = presets }
    }
  }

  private static func parsePresets(_ json: String) -> [String: CellPreset]? {
    guard
      let data = json.data(using: .utf8),
      // intentional-suppression: catalog owner reports unavailable estimator data
      let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let curvesObj = root["curves"] as? [String: Any],
      let cellsArr = root["cells"] as? [[String: Any]]
    else { return nil }

    var curves: [String: [SocPoint]] = [:]
    for (key, value) in curvesObj {
      guard let arr = value as? [[String: Any]] else { continue }
      curves[key] = arr.compactMap { point in
        guard
          let voltage = (point["voltage"] as? NSNumber)?.doubleValue,
          let soc = (point["soc"] as? NSNumber)?.doubleValue
        else { return nil }
        return SocPoint(voltage: voltage, soc: soc)
      }
    }

    var map: [String: CellPreset] = [:]
    for obj in cellsArr {
      guard
        let id = obj["id"] as? String,
        let ir = (obj["internalResistanceMilliOhm"] as? NSNumber)?.intValue,
        let curveId = obj["curveId"] as? String,
        let curve = curves[curveId]
      else { continue }
      map[id] = CellPreset(id: id, socCurve: curve, internalResistanceMilliOhm: ir)
    }
    return map
  }

  func getCellPreset(_ id: String) -> CellPreset? { lock.withLock { presetById[id] } }

  public func estimateBatteryPercent(
    voltageV: Double,
    config: [String: Any]?,
    batteryCurrentA: Double = 0.0
  ) -> Double? {
    guard let config, let mode = config["mode"] as? String else { return nil }

    switch mode {
    case "preset":
      guard
        let cellPresetId = config["cellPresetId"] as? String, !cellPresetId.isEmpty,
        let seriesCount = intValue(config["seriesCount"]), seriesCount >= 1,
        let parallelCount = intValue(config["parallelCount"]), parallelCount >= 1,
        let preset = getCellPreset(cellPresetId)
      else { return nil }
      let rPackOhm = computeRPackOhm(preset.internalResistanceMilliOhm, seriesCount, parallelCount)
      let correctedV = voltageV + batteryCurrentA * rPackOhm
      return interpolateCurve(correctedV / Double(seriesCount), preset.socCurve)
    case "manual":
      guard
        let minVoltage = doubleValue(config["minVoltage"]), minVoltage.isFinite,
        let maxVoltage = doubleValue(config["maxVoltage"]), maxVoltage.isFinite
      else { return nil }
      let estimatedSeries = max(1, Int((maxVoltage / 4.2).rounded()))
      let rPackOhm = computeRPackOhm(Self.defaultInternalResistanceMilliOhm, estimatedSeries, 2)
      let correctedV = voltageV + batteryCurrentA * rPackOhm
      return estimateManualBatteryPercent(correctedV, minVoltage, maxVoltage)
    default:
      return nil
    }
  }

  private func interpolateCurve(_ voltage: Double, _ curve: [SocPoint]) -> Double {
    guard let first = curve.first, let last = curve.last else { return 0.0 }
    if voltage >= first.voltage { return 100.0 }
    if voltage <= last.voltage { return 0.0 }
    for i in 0..<(curve.count - 1) {
      let hi = curve[i]
      let lo = curve[i + 1]
      if voltage <= hi.voltage && voltage >= lo.voltage {
        let span = hi.voltage - lo.voltage
        let t = span > 0.0 ? (voltage - lo.voltage) / span : 0.0
        return lo.soc + t * (hi.soc - lo.soc)
      }
    }
    return 0.0
  }

  private func estimateManualBatteryPercent(
    _ voltageV: Double,
    _ minVoltage: Double,
    _ maxVoltage: Double
  ) -> Double? {
    if maxVoltage <= minVoltage { return nil }
    let norm = (voltageV - minVoltage) / (maxVoltage - minVoltage)
    if norm >= 1.0 { return 100.0 }
    if norm <= 0.0 { return 0.0 }
    let curve = Self.manualCurve
    for i in 0..<(curve.count - 1) {
      let hi = curve[i]
      let lo = curve[i + 1]
      if norm <= hi.norm && norm >= lo.norm {
        let span = hi.norm - lo.norm
        let t = span > 0.0 ? (norm - lo.norm) / span : 0.0
        return lo.soc + t * (hi.soc - lo.soc)
      }
    }
    return 0.0
  }

  private func computeRPackOhm(_ resistanceMilliOhm: Int, _ seriesCount: Int, _ parallelCount: Int) -> Double {
    Double(resistanceMilliOhm) / 1000.0 * Double(seriesCount) / Double(parallelCount)
  }

  private func intValue(_ raw: Any?) -> Int? {
    if let value = raw as? Int { return value }
    if let value = raw as? NSNumber { return value.intValue }
    return nil
  }

  private func doubleValue(_ raw: Any?) -> Double? {
    if let value = raw as? Double { return value }
    if let value = raw as? NSNumber { return value.doubleValue }
    return nil
  }

  private enum CatalogError: Error {
    case missingResource
  }

  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/battery/BatterySocEstimator.kt `bundledPresetsJson`
  public static func bundledPresetsJson() throws -> String {
    #if SWIFT_PACKAGE
    let bundle = Bundle.module
    #else
    let module = Bundle(for: BatterySocEstimator.self)
    let bundle = module.url(forResource: "VescapeCoreResources", withExtension: "bundle").flatMap(Bundle.init(url:)) ?? module
    #endif
    guard let url = bundle.url(forResource: "cell-presets", withExtension: "json") else {
      throw CatalogError.missingResource
    }
    return try String(contentsOf: url, encoding: .utf8)
  }
}
