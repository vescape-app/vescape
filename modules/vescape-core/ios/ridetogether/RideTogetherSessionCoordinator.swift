import Foundation
import VescapeCore

internal struct PresenceSnapshotInput {
  let latestLocation: TelemetryLocationCapture?
  let latestPreciseLocation: TelemetryLocationCapture?
  let telemetry: RefloatTelemetry?
  let telemetryFresh: Bool
  let batterySoc: Double?
  let boardName: String?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/connection/RideTogetherSessionCoordinator.kt `RideTogetherSessionCoordinator`
@MainActor
internal final class RideTogetherSessionCoordinator {
  private let appData: AppDataRepository
  private let scheduler: Scheduler
  private let latestLocation: () -> TelemetryLocationCapture?
  private let presenceInput: () -> PresenceSnapshotInput
  private let readPhoneBattery: () -> Double?
  private let onGpsDemandChanged: () -> Void
  private var privacy = PrivacyZoneReadState()
  private var target: TargetPoint?
  private var jsObserving = false
  private var removeCredentialListener: (() -> Void)?
  private lazy var observer: RideTogetherObserver = RideTogetherObserver(
    emit: emit,
    online: AppStatusCoordinator.shared,
    scheduler: scheduler,
    onCue: onCue,
    ownLocation: { [weak self] in
      self?.latestLocation().map { (lat: $0.latitude, lng: $0.longitude) }
    },
    signalContext: { [weak self] in
      self?.signalContext() ?? RiderSignalContext(fix: nil, insidePrivacyZone: true)
    },
    // intentional-suppression: an unreadable credential cannot authenticate buffered positions
    deviceCredential: { try? DeviceCredentialStore.shared.read() },
    onPublicRideDemandChanged: { [weak self] in
      self?.scheduler.post { [weak self] in
        self?.syncPublicRideLink()
        self?.onGpsDemandChanged()
      }
    },
    persistPublicRide: { PublicRideStore().write($0) },
    lastKnownLocation: { [weak self] in
      // intentional-suppression: unreadable settings leave look-around without a last position
      guard let settings = try? self?.appData.getSettings(),
            let lastLocation = settings["lastGpsLocation"] as? [String: Any],
            let lat = lastLocation["latitude"] as? Double,
            let lng = lastLocation["longitude"] as? Double
      else { return nil }
      return (lat: lat, lng: lng)
    },
    watchNetwork: watchNetwork(_:)
  )
  private let emit: (String, [String: Any?]) -> Void
  private let onCue: (String) -> Void

  var active: Bool { observer.active }
  var publicRideNeedsGps: Bool { observer.publicRideNeedsGps }

  init(
    appData: AppDataRepository,
    scheduler: Scheduler,
    emit: @escaping (String, [String: Any?]) -> Void,
    onCue: @escaping (String) -> Void,
    latestLocation: @escaping () -> TelemetryLocationCapture?,
    presenceInput: @escaping () -> PresenceSnapshotInput,
    readPhoneBattery: @escaping () -> Double?,
    onGpsDemandChanged: @escaping () -> Void
  ) {
    self.appData = appData
    self.scheduler = scheduler
    self.emit = emit
    self.onCue = onCue
    self.latestLocation = latestLocation
    self.presenceInput = presenceInput
    self.readPhoneBattery = readPhoneBattery
    self.onGpsDemandChanged = onGpsDemandChanged
  }

  deinit {
    removeCredentialListener?()
  }

  func loadPublicRide() {
    // intentional-suppression: an unreadable credential reads as signed out, which keeps the switch off
    let accountId = (try? DeviceCredentialStore.shared.read())?.accountId
    observer.loadPublicRide(PublicRideStore().read(), accountId: accountId)
    removeCredentialListener?()
    removeCredentialListener = DeviceCredentialStore.shared.addChangeListener { [weak self] in
      // intentional-suppression: an unreadable credential reads as signed out, which ends the public ride
      let account = (try? DeviceCredentialStore.shared.read())?.accountId
      self?.scheduler.post { self?.observer.setAccount(account) }
    }
  }

  func startObserve(_ url: String) {
    loadPrivacyZones()
    loadTarget()
    jsObserving = true
    observer.start(url)
  }

  func stopObserve() {
    jsObserving = false
    if observer.publicRideNeedsLink { return }
    observer.stop()
  }

  func resync() {
    observer.resync()
  }

  func replayEvent(_ name: String) {
    observer.replayEvent(name)
  }

  func sendSignal(_ kind: String) {
    observer.sendSignal(kind)
  }

  func clearSignal() {
    observer.clearSignal()
  }

  func sendHazard(_ kind: String) {
    observer.sendHazard(kind)
  }

  func clearHazard() {
    observer.clearHazard()
  }

  func setPublicRide(on: Bool, until: Int64?) {
    observer.setPublicRide(on: on, until: until)
    syncPublicRideLink()
  }

  func setPublicRideVisibility(_ visibility: String) {
    observer.setPublicRideVisibility(PublicRideVisibility.fromWire(visibility))
    syncPublicRideLink()
  }

  func setManualPublicRideSharing(_ enabled: Bool) {
    observer.setManualPublicRideSharing(enabled)
  }

  func watchPublicRiders() {
    observer.watchPublicRiders()
    syncPublicRideLink()
  }

  func stopWatchingPublicRiders() {
    observer.stopWatchingPublicRiders()
    syncPublicRideLink()
  }

  func onBoardPhaseChanged(_ phase: BoardPhase) {
    let connected: Bool
    switch phase {
    case .connected: connected = true
    case .idle, .error: connected = false
    default: return
    }
    observer.setBoardConnected(connected)
    syncPublicRideLink()
  }

  func onLocationFix(latitude: Double, longitude: Double) {
    latestRiderPresence().map(observer.pushPresence)
    observer.refreshSignalAvailability()
    observer.onFix(lat: latitude, lng: longitude)
  }

  func watchFrame(rider: TelemetryLocationCapture?, viewportSpanM: Double?, nowMs: Int64) -> RideTogetherFrame? {
    guard let roster = observer.watchRoster else { return nil }
    return RideTogetherFrameBuilder.build(
      roster: roster,
      own: rider.map { WatchGeoPoint(latitude: $0.latitude, longitude: $0.longitude) },
      courseDeg: rider?.courseDeg,
      spanM: viewportSpanM,
      nowMs: nowMs
    )
  }

  func loadPrivacyZones() {
    do {
      try privacy.reload { try appData.getEnabledPrivacyZoneEntities() }
    } catch {
      RecordingStorageFailure.reportRead(operation: "ride_together_privacy_zones_read", error: error)
    }
  }

  func loadTarget() {
    do {
      target = try appData.getDirectionPoint().map { TargetPoint(lat: $0.latitude, lng: $0.longitude) }
    } catch {
      RecordingStorageFailure.reportRead(operation: "ride_together_target_read", error: error)
      return
    }
    latestRiderPresence().map(observer.pushPresence)
  }

  /// @platform-diff The observer applies changes inline on the main thread here, so nothing is
  /// posted; Android posts behind its handler queue.
  private func syncPublicRideLink() {
    let needed = observer.publicRideNeedsLink
    if needed && !observer.active {
      loadPrivacyZones()
      loadTarget()
      observer.start(RideTogetherOnlineGate.webSocketUrl(serverBaseUrl: AppStatusCoordinator.serverBaseUrl))
    } else if !needed && !jsObserving && observer.active {
      observer.stop()
    }
  }

  private func latestRiderPresence() -> RiderPresence? {
    let input = presenceInput()
    guard let location = privacy.presenceFix(input.latestPreciseLocation ?? input.latestLocation) else {
      return nil
    }
    let telemetry = input.telemetry
    return RiderPresence(
      lat: location.latitude,
      lng: location.longitude,
      heading: location.bearingDeg,
      speed: input.telemetryFresh ? telemetry.map { abs($0.speed) / 3.6 } : nil,
      soc: input.telemetryFresh ? input.batterySoc.map { min(max($0 / 100.0, 0), 1) } : nil,
      motorTemp: input.telemetryFresh ? telemetry?.tempMotor : nil,
      ctrlTemp: input.telemetryFresh ? telemetry?.tempMosfet : nil,
      phoneBattery: readPhoneBattery(),
      boardName: input.boardName,
      target: target,
      atMs: location.timestamp
    )
  }

  private func signalContext() -> RiderSignalContext {
    privacy.signalContext(latestLocation(), nowMs: Int64(Date().timeIntervalSince1970 * 1000))
  }
}
