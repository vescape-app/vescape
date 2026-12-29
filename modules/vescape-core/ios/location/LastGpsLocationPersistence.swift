import VescapeCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/location/LocationTracker.kt `persistLastGpsLocation`
final class LastGpsLocationPersistence {
  private let appData: AppDataRepository
  private let queue: DispatchQueue
  private let nowMs: () -> Int64
  private var lastGpsPersistedAt: Int64 = 0

  init(
    appData: AppDataRepository,
    queue: DispatchQueue = DispatchQueue(label: "vescape.last-gps-persistence", qos: .utility),
    nowMs: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
  ) {
    self.appData = appData
    self.queue = queue
    self.nowMs = nowMs
  }

  func onLocationUpdated(_ location: TelemetryLocationCapture, force: Bool = false) {
    guard location.precise else { return }
    let now = nowMs()
    guard force || now - lastGpsPersistedAt >= LAST_GPS_PERSIST_INTERVAL_MS else { return }
    let timestamp = location.timestamp > 0 ? location.timestamp : now
    queue.async { [appData] in
      do {
        try appData.updateLastGpsLocation(
          latitude: location.latitude,
          longitude: location.longitude,
          timestamp: timestamp
        )
        self.lastGpsPersistedAt = now
      } catch {
        RecordingStorageFailure.report(operation: "last_gps_save", category: "write_failed", error: error)
      }
    }
  }
}
