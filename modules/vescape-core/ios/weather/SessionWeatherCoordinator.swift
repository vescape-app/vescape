import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/weather/SessionWeatherCoordinator.kt `SessionWeatherCoordinator`
@MainActor
internal final class SessionWeatherCoordinator {
  private let alerts: WeatherAlertMonitor
  private var removeListener: (() -> Void)?

  init(
    isLive: @escaping () -> Bool,
    speakAdvisory: @escaping (VoiceAnnouncement) -> Void
  ) {
    self.alerts = WeatherAlertMonitor(
      isLive: isLive,
      speak: { line in speakAdvisory(line.voiceAnnouncement) }
    )
    self.removeListener = WeatherCoordinator.shared.addNativeChangeListener { [weak self] weather in
      self?.alerts.evaluate(weather)
      Self.storeObservation(weather)
    }
  }

  deinit {
    removeListener?()
  }

  func updateSettings(_ settings: WeatherAlertSettings) {
    alerts.settings = settings
  }

  func onPosition(latitude: Double, longitude: Double) {
    WeatherCoordinator.shared.onPosition(latitude: latitude, longitude: longitude)
  }

  func onBoardReady() {
    WeatherCoordinator.shared.refresh()
  }

  func onRideEnded() {
    alerts.rideEnded()
  }

  private static func storeObservation(_ weather: Weather) {
    guard let observation = weather.observation else { return }
    let ticket = WeatherObservationRecorder.process.ticket()
    DispatchQueue.global(qos: .utility).async {
      do { _ = try WeatherObservationRecorder.process.record(observation, ticket: ticket) }
      catch { RecordingStorageFailure.report(operation: "weather_observations", category: "write_failed", error: error) }
    }
  }
}
