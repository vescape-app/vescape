import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/NavigationTargetService.kt
final class NavigationTargetService {
  static let shared = NavigationTargetService()

  private let appData: AppDataRepository
  private let coordinator: BoardSessionController
  private let navigation: NavigationController

  init(
    appData: AppDataRepository = .shared,
    coordinator: BoardSessionController = .shared,
    navigation: NavigationController = .shared
  ) {
    self.appData = appData
    self.coordinator = coordinator
    self.navigation = navigation
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/NavigationTargetService.kt `setDirectionPoint`
  func setDirectionPoint(latitude: Double?, longitude: Double?) throws {
    try RecordingStorageFailure.requireAvailable()
    try appData.setDirectionPoint(latitude: latitude, longitude: longitude)
    onMain { self.coordinator.loadRideTogetherTarget() }

    if let latitude, let longitude {
      let origin = navigationOrigin()
      navigation.setTarget(
        toLatitude: latitude,
        toLongitude: longitude,
        fromLatitude: origin?.latitude,
        fromLongitude: origin?.longitude
      )
    } else {
      navigation.clear()
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/NavigationTargetService.kt `recomputeNavigation`
  func recomputeNavigation() throws {
    try RecordingStorageFailure.requireAvailable()
    let directionPoint: (latitude: Double, longitude: Double)?
    do { directionPoint = try appData.getDirectionPoint() }
    catch {
      RecordingStorageFailure.reportRead(operation: "direction_point_read", error: error)
      return
    }
    guard let directionPoint else { return }
    let origin = navigationOrigin()
    navigation.recompute(
      toLatitude: directionPoint.latitude,
      toLongitude: directionPoint.longitude,
      fromLatitude: origin?.latitude,
      fromLongitude: origin?.longitude
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/NavigationTargetService.kt `setNavigationProfile`
  func setNavigationProfile(_ profile: String) throws {
    try RecordingStorageFailure.requireAvailable()
    navigation.selectProfile(NavigationProfile.fromWire(profile))
    try recomputeNavigation()
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/navigation/NavigationTargetService.kt `navigationOrigin`
  func navigationOrigin() -> (latitude: Double, longitude: Double)? {
    if let live = onMainSync({ self.coordinator.riderPosition() }) { return live }
    let settings: [String: Any?]
    do { settings = try appData.getSettings() }
    catch {
      RecordingStorageFailure.reportRead(operation: "navigation_origin_settings_read", error: error)
      return nil
    }
    guard let lastLocation = settings["lastGpsLocation"] as? [String: Any],
          let latitude = lastLocation["latitude"] as? Double,
          let longitude = lastLocation["longitude"] as? Double
    else { return nil }
    return (latitude, longitude)
  }
}
