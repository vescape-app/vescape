import ExpoModulesCore
import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt
public class VescapeSocialModule: VescapeModuleBase, AnyModule {
  private static let routerKey = "social"
  private static let rideTogetherEvents: Set<String> = [
    "onRideTogetherConnection",
    "onRideTogetherError",
    "onRideTogetherSignalAvailability",
    "onPublicRideStatus",
    "onPublicRiders",
    "onPublicPins",
    "onRecentRiders",
  ]

  private let coordinator = BoardSessionController.shared
  private var rideNoticesUnsubscribe: (() -> Void)?
  private var foregroundUnsubscribe: (() -> Void)?

  public override func onStartObserving(event: String) {
    switch event {
    case "onRideTogetherConnection",
         "onRideTogetherSignalAvailability",
         "onPublicRideStatus",
         "onPublicRiders",
         "onPublicPins",
         "onRecentRiders":
      onMain { self.coordinator.replayRideTogetherEvent(event) }
    case "onRideNotices":
      emitRideNotices(RideNotices.shared.current)
    default:
      break
    }
  }

  public func definition() -> ModuleDefinition {
    Name("VescapeSocial")

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeSocialEvents`
    Events(
      "onRideTogetherConnection",
      "onRideTogetherError",
      "onRideTogetherSignalAvailability",
      "onPublicRideStatus",
      "onPublicRiders",
      "onPublicPins",
      "onRecentRiders",
      "onRideNotices"
    )

    OnCreate {
      SessionEventRouter.shared.register(key: Self.routerKey, owner: self, events: Self.rideTogetherEvents) {
        [weak self] name, body in
        self?.emitIfObserved(name, body)
      }
      self.rideNoticesUnsubscribe?()
      self.rideNoticesUnsubscribe = RideNotices.shared.addListener { [weak self] in self?.emitRideNotices($0) }
      self.foregroundUnsubscribe?()
      self.foregroundUnsubscribe = FrontendVisibility.shared.addForegroundListener { [weak self] in
        self?.emitRideNotices(RideNotices.shared.current)
      }
    }

    OnDestroy {
      SessionEventRouter.shared.unregister(key: Self.routerKey, owner: self)
      self.rideNoticesUnsubscribe?()
      self.rideNoticesUnsubscribe = nil
      self.foregroundUnsubscribe?()
      self.foregroundUnsubscribe = nil
      self.clearObservedEvents()
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `startRideTogetherObserve`
    Function("startRideTogetherObserve") { (serverUrl: String) in
      let coordinator = self.coordinator
      DispatchQueue.main.async { coordinator.startRideTogetherObserve(serverUrl) }
    }

    Function("stopRideTogetherObserve") {
      let coordinator = self.coordinator
      DispatchQueue.main.async { coordinator.stopRideTogetherObserve() }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `sendRideTogetherSignal`
    Function("sendRideTogetherSignal") { (kind: String) in
      onMain { self.coordinator.sendRideTogetherSignal(kind) }
    }

    Function("clearRideTogetherSignal") {
      onMain { self.coordinator.clearRideTogetherSignal() }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `sendRideTogetherHazard`
    Function("sendRideTogetherHazard") { (kind: String) in
      onMain { self.coordinator.sendRideTogetherHazard(kind) }
    }

    Function("clearRideTogetherHazard") {
      onMain { self.coordinator.clearRideTogetherHazard() }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `setPublicRide`
    Function("setPublicRide") { (on: Bool, until: Double?) in
      onMain { self.coordinator.setPublicRide(on: on, until: until.map { Int64($0) }) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `setPublicRideVisibility`
    // @parity /modules/vescape-core/src/index.ts `setPublicRideVisibility`
    Function("setPublicRideVisibility") { (visibility: String) in
      onMain { self.coordinator.setPublicRideVisibility(visibility) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `setManualPublicRideSharing`
    // @parity /modules/vescape-core/src/index.ts `setManualPublicRideSharing`
    Function("setManualPublicRideSharing") { (enabled: Bool) in
      onMain { self.coordinator.setManualPublicRideSharing(enabled) }
    }

    Function("watchPublicRiders") {
      onMain { self.coordinator.watchPublicRiders() }
    }

    Function("stopWatchingPublicRiders") {
      onMain { self.coordinator.stopWatchingPublicRiders() }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `dismissRideNotice`
    Function("getRideNotices") { () -> [[String: Any?]] in
      RideNotices.shared.current.map { $0.toMap() }
    }

    Function("dismissRideNotice") { (id: Int, rev: Int) in
      RideNotices.shared.dismiss(id: id, rev: rev)
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `devPostRideNotice`
    // @parity /modules/vescape-core/src/index.ts `DevRideNoticeParams`
    Function("devPostRideNotice") { (notice: [String: Any]) throws in
      guard
        let severity = RideNoticeSeverity(rawValue: notice["severity"] as? String ?? ""),
        let key = notice["key"] as? String,
        let title = notice["title"] as? String,
        let details = notice["details"] as? String,
        let postedAt = (notice["postedAt"] as? NSNumber)?.int64Value,
        let revision = notice["revision"] as? String
      else {
        throw NSError(domain: "VescapeCore", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid Ride Notice"])
      }
      let lat = (notice["lat"] as? NSNumber)?.doubleValue
      let lng = (notice["lng"] as? NSNumber)?.doubleValue
      RideNotices.shared.post(
        key: key,
        content: RideNoticeContent(
          severity: severity,
          title: title,
          details: details,
          postedAt: postedAt,
          location: lat.flatMap { lat in lng.map { RideNoticeLocation(lat: lat, lng: $0) } },
          expiresAt: (notice["expiresAt"] as? NSNumber)?.int64Value
        ),
        revision: revision
      )
    }

    Function("devClearRideNotice") { (key: String) in
      RideNotices.shared.clear(key: key)
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `mapTile`
    AsyncFunction("mapTile") { (z: Int, x: Int, y: Int) async -> String? in
      await MapTiles.shared.tile(z: z, x: x, y: y)?.absoluteString
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `searchMap`
    AsyncFunction("searchMap") { (query: String, limit: Int, proximity: String?) async throws -> String in
      try await Self.withMapSearch { try await MapSearchApi.shared.search(query: query, limit: limit, proximity: proximity) }
    }

    AsyncFunction("reverseGeocodeMap") { (latitude: Double, longitude: Double) async throws -> String in
      try await Self.withMapSearch { try await MapSearchApi.shared.reverse(latitude: latitude, longitude: longitude) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `getNearbyMapPoints`
    AsyncFunction("getNearbyMapPoints") { (latitude: Double, longitude: Double, radiusMeters: Int) async throws -> [String: Any?] in
      try await Self.withMapPoint {
        try await MapPointApi.shared.nearby(latitude: latitude, longitude: longitude, radiusMeters: radiusMeters)
      }
    }

    AsyncFunction("createMapPoint") { (values: [String: Any]) async throws -> [String: Any?] in
      try await Self.withMapPoint { try await MapPointApi.shared.create(values) }
    }

    AsyncFunction("updateMapPoint") { (id: String, patch: [String: Any]) async throws -> [String: Any?] in
      try await Self.withMapPoint { try await MapPointApi.shared.update(id, patch: patch) }
    }

    AsyncFunction("deleteMapPoint") { (id: String) async throws in
      try await Self.withMapPoint { try await MapPointApi.shared.delete(id) }
    }

    AsyncFunction("setMapPointReaction") { (id: String, reaction: String?) async throws in
      try await Self.withMapPoint { try await MapPointApi.shared.setReaction(id, reaction: reaction) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `getRiderProfile`
    AsyncFunction("getRiderProfile") { () async throws -> [String: Any?]? in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.mine() }
    }

    AsyncFunction("saveRiderProfile") { (nick: String, nationality: String?) async throws -> [String: Any?] in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.save(nick: nick, nationality: nationality) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `getFriends`
    AsyncFunction("searchRiders") { (nick: String) async throws -> [[String: Any?]] in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.search(nick: nick) }
    }

    AsyncFunction("getRider") { (accountId: String) async throws -> [String: Any?]? in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.rider(accountId) }
    }

    AsyncFunction("getFriends") { () async throws -> [String: Any?] in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.friends() }
    }

    AsyncFunction("sendFriendRequest") { (accountId: String) async throws -> String in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.requestFriend(accountId) }
    }

    AsyncFunction("acceptFriendRequest") { (accountId: String) async throws in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.acceptFriend(accountId) }
    }

    AsyncFunction("deleteFriendRequest") { (accountId: String) async throws in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.deleteFriendRequest(accountId) }
    }

    AsyncFunction("removeFriend") { (accountId: String) async throws in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.removeFriend(accountId) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `getRodeWith`
    AsyncFunction("getRodeWith") { (from: String, to: String) async throws -> [[String: Any?]] in
      try await Self.withRiderProfile { try await RiderProfileApi.shared.rodeWith(from: from, to: to) }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `getFriendRides`
    // @parity /modules/vescape-core/src/index.ts `getFriendRides`
    AsyncFunction("getFriendRides") { (accountId: String, limit: Int?, before: String?) async throws -> [String: Any] in
      try await Self.withRiderProfile {
        try await RiderProfileApi.shared.friendRides(accountId, limit: limit, before: before)
      }
    }

    // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `getFriendRideTrack`
    AsyncFunction("getFriendRideTrack") { (accountId: String, from: String, to: String) async throws -> [[String: Any?]] in
      try await Self.withRiderProfile {
        try await RiderProfileApi.shared.friendRideTrack(accountId, from: from, to: to)
      }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/VescapeSocialModule.kt `emitRideNotices`
  /// @parity /modules/vescape-core/src/index.ts `RideNoticesEvent`
  private func emitRideNotices(_ notices: [RideNotice]) {
    emitIfObserved("onRideNotices", ["notices": notices.map { $0.toMap() }])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/maps/MapSearchApi.kt `MapSearchApiException`
  private static func withMapSearch<T>(_ block: () async throws -> T) async throws -> T {
    do { return try await block() }
    catch let error as MapSearchApiError { throw codedException(error.code, error.message, cause: error) }
    catch { throw codedException(MapSearchApiError.unavailable, error.localizedDescription, cause: error) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/mappoints/MapPointApi.kt `MapPointApiException`
  private static func withMapPoint<T>(_ block: () async throws -> T) async throws -> T {
    do { return try await block() }
    catch let error as MapPointApiError { throw codedException(error.code, error.message, cause: error) }
    catch { throw codedException(MapPointApiError.refused, error.localizedDescription, cause: error) }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/riderprofiles/RiderProfileApi.kt `RiderProfileApiException`
  private static func withRiderProfile<T>(_ block: () async throws -> T) async throws -> T {
    do { return try await block() }
    catch let error as RiderProfileApiError { throw codedException(error.code, error.message, cause: error) }
    catch { throw codedException(RiderProfileApiError.refused, error.localizedDescription, cause: error) }
  }
}
