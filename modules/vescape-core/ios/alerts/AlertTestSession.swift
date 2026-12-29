import Foundation
import VescapeCore

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertTestSession.kt
final class AlertTestSession {
  static let shared = AlertTestSession()

  private var player: AlertAudioPlayer?
  private var coordinator: AlertCoordinator?
  private var controlId: String?
  private var previewPlayer: AlertAudioPlayer?
  private let makePreviewPlayer: () -> AlertAudioPlayer

  init(makePreviewPlayer: @escaping () -> AlertAudioPlayer = { AlertAudioPlayer(speedScaleAllowed: false) }) {
    self.makePreviewPlayer = makePreviewPlayer
  }

  func start(_ ruleMaps: [[String: Any]], appData: AppDataRepository = .shared) {
    stop()
    let rules = ruleMaps.compactMap(Self.alertTestRule)
    guard let controlId = rules.first?.controlId else { return }
    guard rules.allSatisfy({ $0.controlId == controlId }) else { return }

    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "alert_test_settings", error: error)
      return
    }
    let player = AlertAudioPlayer(
      speedScaleAllowed: false,
      initialSoundPack: settings["soundPack"] as? String ?? effectsPackFallback,
      reportToSentry: false
    )
    player.applySoundSettings(settings)
    let coordinator = AlertCoordinator(player: player, vibrateSingles: false)
    coordinator.distanceUnit = settings["distanceUnit"] as? String ?? "km"
    coordinator.temperatureUnit = settings["temperatureUnit"] as? String ?? "celsius"
    coordinator.replaceRules(rules)
    self.player = player
    self.coordinator = coordinator
    self.controlId = controlId
  }

  func update(_ value: Double) {
    guard let controlId else { return }
    _ = coordinator?.evaluateValues(
      [controlId: controlId == "battery" ? 48.0 : value],
      batteryPercent: controlId == "battery" ? value : nil,
      onDiagnostic: { _, _ in }
    )
  }

  func stop() {
    coordinator?.stopAllGeiger()
    coordinator = nil
    controlId = nil
    player?.release()
    player = nil
  }

  func setDistanceUnit(_ unit: String) {
    coordinator?.distanceUnit = unit
  }

  func setTemperatureUnit(_ unit: String) {
    coordinator?.temperatureUnit = unit
  }

  @MainActor
  func startGeigerSimulation(
    spec: String,
    rangeDepth: Double,
    appData: AppDataRepository = .shared
  ) {
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "geiger_preview_settings", error: error)
      return
    }
    let player = previewPlayer ?? {
      let created = makePreviewPlayer()
      previewPlayer = created
      return created
    }()
    player.applySoundSettings(settings)
    player.updateGeiger(ruleId: "preview", spec: spec, rangeDepth: rangeDepth, ignoreSpeedScale: true)
  }

  @MainActor
  func stopGeigerSimulation() {
    previewPlayer?.stopGeiger(ruleId: "preview")
    previewPlayer?.goIdle()
  }

  @MainActor
  func releasePreview() {
    previewPlayer?.stopGeiger(ruleId: "preview")
    previewPlayer?.release()
    previewPlayer = nil
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertTestSession.kt `toAlertTestRule`
  /// @parity /modules/vescape-core/src/index.ts `AlertTestRule`
  static func alertTestRule(_ value: [String: Any]) -> AlertRule? {
    guard
      let id = value["id"] as? String,
      let controlId = value["controlId"] as? String,
      let threshold = (value["threshold"] as? NSNumber)?.doubleValue,
      let spec = value["spec"] as? String
    else { return nil }
    return AlertRule(
      boardId: "alert-test",
      id: id,
      controlId: controlId,
      threshold: threshold,
      thresholdMax: (value["thresholdMax"] as? NSNumber)?.doubleValue,
      enabled: true,
      spec: spec,
      createdAt: 0,
      repeatEverySeconds: normalizedAlertRepeatSeconds((value["repeatEverySeconds"] as? NSNumber)?.doubleValue)
    )
  }
}
