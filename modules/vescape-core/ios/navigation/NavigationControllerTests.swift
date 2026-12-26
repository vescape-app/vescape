import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/navigation/NavigationControllerTest.kt
final class NavigationControllerTests: XCTestCase {
  private let riderLatitude = 52.2
  private let riderLongitude = 21.0
  private let targetLatitude = 52.3
  private let secondTargetLatitude = 52.4
  private let targetLongitude = 21.1

  private final class GatedRoutes: DirectionsRoutes, @unchecked Sendable {
    private let lock = NSLock()
    private var gates: [Double: XCTestExpectation] = [:]
    private var released: Set<Double> = []
    private var callCount = 0
    let started = XCTestExpectation(description: "route started")
    private let result: DirectionsResult?

    init(_ result: DirectionsResult? = nil) { self.result = result }

    var calls: Int { lock.withLock { callCount } }

    func release(_ targetLatitude: Double) {
      lock.withLock { _ = released.insert(targetLatitude) }
    }

    func route(
      fromLatitude: Double,
      fromLongitude: Double,
      toLatitude: Double,
      toLongitude: Double,
      profile: String
    ) async -> DirectionsResult {
      lock.withLock { callCount += 1 }
      started.fulfill()
      while !lock.withLock({ released.contains(toLatitude) }) {
        try? await Task.sleep(nanoseconds: 5_000_000)
      }
      return result ?? .path(
        points: [(fromLatitude, fromLongitude), (toLatitude, toLongitude)],
        distanceMeters: 1_000,
        durationSeconds: 600
      )
    }
  }

  private final class Box<T>: @unchecked Sendable {
    var value: T
    init(_ value: T) { self.value = value }
  }

  private final class FixedRoutes: DirectionsRoutes, @unchecked Sendable {
    private let result: DirectionsResult
    private let callLock = NSLock()
    private var count = 0
    var calls: Int { callLock.withLock { count } }

    init(_ result: DirectionsResult) { self.result = result }

    func route(
      fromLatitude: Double,
      fromLongitude: Double,
      toLatitude: Double,
      toLongitude: Double,
      profile: String
    ) async -> DirectionsResult {
      callLock.withLock { count += 1 }
      return result
    }
  }

  private final class FakeStore: NavigationStore, @unchecked Sendable {
    private let lock = NSLock()
    private var storage: Navigation?
    private var target: (latitude: Double, longitude: Double)?
    private var profile: NavigationProfile?
    private let directionReadFails: Bool
    private var profileGateOpen: Bool

    init(
      stored: Navigation? = nil,
      directionPoint: (latitude: Double, longitude: Double)? = nil,
      profile: NavigationProfile? = nil,
      gateProfileRead: Bool = false,
      directionReadFails: Bool = false
    ) {
      storage = stored
      target = directionPoint
      self.profile = profile
      self.directionReadFails = directionReadFails
      profileGateOpen = !gateProfileRead
    }

    func openProfileGate() { lock.withLock { profileGateOpen = true } }

    var storedProfile: NavigationProfile? { lock.withLock { profile } }

    var stored: Navigation? { lock.withLock { storage } }

    func load() async -> Navigation? { lock.withLock { storage } }

    func save(_ navigation: Navigation?) async {
      lock.withLock { storage = navigation }
    }

    func directionPoint() async throws -> (latitude: Double, longitude: Double)? {
      if directionReadFails { throw NSError(domain: "test.storage", code: 1) }
      return lock.withLock { target }
    }

    func loadProfile() async -> NavigationProfile? {
      while !lock.withLock({ profileGateOpen }) {
        try? await Task.sleep(nanoseconds: 5_000_000)
      }
      return lock.withLock { profile }
    }

    func saveProfile(_ next: NavigationProfile) async {
      lock.withLock { profile = next }
    }
  }

  private final class ProfileRecordingRoutes: DirectionsRoutes, @unchecked Sendable {
    private let lock = NSLock()
    private var seen: [String] = []

    var profiles: [String] { lock.withLock { seen } }

    func route(
      fromLatitude: Double,
      fromLongitude: Double,
      toLatitude: Double,
      toLongitude: Double,
      profile: String
    ) async -> DirectionsResult {
      lock.withLock { seen.append(profile) }
      return .path(
        points: [(fromLatitude, fromLongitude), (toLatitude, toLongitude)],
        distanceMeters: 1_000,
        durationSeconds: 600
      )
    }
  }

  private func navigation(targetLatitude: Double) -> Navigation {
    Navigation(
      targetLatitude: targetLatitude,
      targetLongitude: targetLongitude,
      profile: .walking,
      computedAtMs: 1_700_000_000_000,
      status: .ready,
      distanceMeters: 1_000,
      durationSeconds: 600,
      points: [(riderLatitude, riderLongitude), (targetLatitude, targetLongitude)]
    )
  }

  func testRidingBackwardsAlongPathDoesNotReroute() {
    let routes = FixedRoutes(.failed)
    let old = Navigation(targetLatitude: riderLatitude + 0.01, targetLongitude: riderLongitude,
      profile: .walking, computedAtMs: 1, status: .ready, distanceMeters: 1112,
      durationSeconds: 600, points: [(riderLatitude, riderLongitude), (riderLatitude + 0.01, riderLongitude)])
    let controller = NavigationController(api: routes,
      store: FakeStore(stored: old, directionPoint: (old.targetLatitude, old.targetLongitude)), nowMillis: { 0 })
    controller.restore()
    settle()
    for offset in [0.008, 0.005, 0.002, 0.0] {
      controller.onFix(latitude: riderLatitude + offset, longitude: riderLongitude, speedMps: 5)
    }
    settle()
    XCTAssertEqual(routes.calls, 0)
  }

  func testAutomaticThresholdPendingSuccessAndClearOrdering() throws {
    let routes = GatedRoutes()
    let old = navigation(targetLatitude: targetLatitude)
    let threshold = Box(1000.0)
    let controller = NavigationController(api: routes,
      store: FakeStore(stored: old, directionPoint: (targetLatitude, targetLongitude)),
      loadRerouteDistanceMeters: { threshold.value })
    controller.restore()
    settle()
    let revision = controller.current?.revision ?? 0
    let offLatitude = riderLatitude + 0.001
    controller.onFix(latitude: offLatitude, longitude: riderLongitude, speedMps: 0)
    let distance = try XCTUnwrap(controller.currentProgress).deviationMeters
    threshold.value = distance
    controller.reloadRerouteDistance()
    settle()
    controller.onFix(latitude: offLatitude, longitude: riderLongitude, speedMps: 0)
    XCTAssertFalse(controller.computing)
    threshold.value = distance - 0.1
    controller.reloadRerouteDistance()
    settle()
    controller.onFix(latitude: offLatitude, longitude: riderLongitude, speedMps: 0)
    wait(for: [routes.started], timeout: 2)
    for _ in 0..<10 { controller.onFix(latitude: offLatitude, longitude: riderLongitude, speedMps: 0) }
    XCTAssertEqual(routes.calls, 1)
    XCTAssertEqual(controller.current?.computedAtMs, old.computedAtMs)
    routes.release(targetLatitude)
    settle()
    XCTAssertFalse(controller.computing)
    XCTAssertEqual(controller.current?.automatic, true)
    XCTAssertGreaterThan(controller.current?.revision ?? 0, revision)
    XCTAssertEqual(controller.current?.points.first?.latitude, offLatitude)
    XCTAssertEqual(controller.currentProgress?.deviationMeters ?? 999, 0, accuracy: 0.01)
    controller.clear()
    controller.onFix(latitude: offLatitude, longitude: riderLongitude, speedMps: 0)
    XCTAssertNil(controller.current)
    XCTAssertEqual(routes.calls, 1)
  }

  func testFailedAutomaticReplacementKeepsPathAndWaitsBeforeRetry() throws {
    var now = 0.0
    let routes = FixedRoutes(.failed)
    let old = navigation(targetLatitude: targetLatitude)
    let controller = NavigationController(api: routes,
      store: FakeStore(stored: old, directionPoint: (targetLatitude, targetLongitude)), nowMillis: { now })
    controller.restore()
    settle()
    controller.onFix(latitude: riderLatitude + 0.01, longitude: riderLongitude, speedMps: 0)
    settle()
    XCTAssertEqual(controller.current?.computedAtMs, old.computedAtMs)
    XCTAssertEqual(routes.calls, 1)
    for _ in 0..<10 { controller.onFix(latitude: riderLatitude + 0.01, longitude: riderLongitude, speedMps: 0) }
    settle()
    XCTAssertEqual(routes.calls, 1)
    now = 30_000
    controller.onFix(latitude: riderLatitude + 0.01, longitude: riderLongitude, speedMps: 0)
    settle()
    XCTAssertEqual(routes.calls, 2)
    now = 60_000
    controller.onFix(latitude: riderLatitude + 0.01, longitude: riderLongitude, speedMps: 0)
    settle()
    XCTAssertEqual(routes.calls, 2)
    now = 90_000
    controller.onFix(latitude: riderLatitude + 0.01, longitude: riderLongitude, speedMps: 0)
    settle()
    XCTAssertEqual(routes.calls, 3)
  }

  func testProfileChangeInvalidatesPendingAutomaticResult() {
    let routes = GatedRoutes()
    let old = navigation(targetLatitude: targetLatitude)
    let controller = NavigationController(api: routes,
      store: FakeStore(stored: old, directionPoint: (targetLatitude, targetLongitude)))
    controller.restore()
    settle()
    controller.onFix(latitude: riderLatitude + 0.01, longitude: riderLongitude, speedMps: 0)
    wait(for: [routes.started], timeout: 2)
    controller.selectProfile(.cycling)
    routes.release(targetLatitude)
    settle()
    XCTAssertEqual(controller.current?.computedAtMs, old.computedAtMs)
    XCTAssertEqual(controller.currentProfile, .cycling)
  }

  func testExplicitReplacementReprojectsOntoNewRevision() {
    let old = navigation(targetLatitude: targetLatitude)
    let routes = FixedRoutes(.path(points: old.points, distanceMeters: old.distanceMeters, durationSeconds: old.durationSeconds))
    let controller = NavigationController(api: routes,
      store: FakeStore(stored: old, directionPoint: (targetLatitude, targetLongitude)))
    controller.restore()
    settle()
    let revision = controller.current?.revision ?? 0
    var projections = 0
    controller.onProgressChange = { if $0 != nil { projections += 1 } }
    controller.onFix(latitude: riderLatitude, longitude: riderLongitude, speedMps: 0)
    controller.recompute(toLatitude: targetLatitude, toLongitude: targetLongitude,
      fromLatitude: riderLatitude, fromLongitude: riderLongitude)
    settle()
    XCTAssertGreaterThan(controller.current?.revision ?? 0, revision)
    XCTAssertEqual(controller.current?.automatic, false)
    XCTAssertEqual(controller.currentProgress?.navigationRevision, controller.current?.revision)
    XCTAssertEqual(projections, 2)
  }

  func testSelectedRouteUsesLatestFixWithoutWaitingForMovement() {
    let routes = GatedRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())
    controller.onFix(latitude: riderLatitude, longitude: riderLongitude, speedMps: 0)
    controller.setTarget(toLatitude: targetLatitude, toLongitude: targetLongitude,
                         fromLatitude: riderLatitude, fromLongitude: riderLongitude)
    XCTAssertTrue(controller.computing)
    controller.onFix(latitude: riderLatitude + 0.01, longitude: riderLongitude + 0.01, speedMps: 0)
    routes.release(targetLatitude)
    settle()
    XCTAssertEqual(controller.current?.status, .ready)
    XCTAssertNotNil(controller.currentProgress)
    XCTAssertGreaterThan(controller.currentProgress?.latitude ?? 0, riderLatitude)
    XCTAssertFalse(controller.computing)
    controller.clear()
    XCTAssertNil(controller.currentProgress)
  }

  func testClearingAnInFlightRouteEndsLoadingImmediately() {
    let routes = GatedRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())
    controller.setTarget(toLatitude: targetLatitude, toLongitude: targetLongitude,
                         fromLatitude: riderLatitude, fromLongitude: riderLongitude)
    XCTAssertTrue(controller.computing)
    controller.clear()
    XCTAssertFalse(controller.computing)
    routes.release(targetLatitude)
    settle()
    XCTAssertNil(controller.current)
    XCTAssertFalse(controller.computing)
  }

  func testStoredPathComesBackOnRestoreWithoutADirectionsCall() {
    let routes = GatedRoutes()
    let store = FakeStore(
      stored: navigation(targetLatitude: targetLatitude),
      directionPoint: (targetLatitude, targetLongitude)
    )
    let controller = NavigationController(api: routes, store: store)
    let emitted = EmissionLog()
    controller.onChange = { emitted.append($0) }

    controller.restore()
    settle()

    XCTAssertEqual(controller.current?.targetLatitude, targetLatitude)
    XCTAssertEqual(controller.current?.points.count, 2)
    XCTAssertEqual(routes.calls, 0)
    XCTAssertEqual(emitted.values.count, 1)
  }

  func testStoredPathDisagreeingWithTheDirectionPointIsDiscarded() {
    let store = FakeStore(
      stored: navigation(targetLatitude: targetLatitude),
      directionPoint: (secondTargetLatitude, targetLongitude)
    )
    let controller = NavigationController(api: GatedRoutes(), store: store)
    let emitted = EmissionLog()
    controller.onChange = { emitted.append($0) }

    controller.restore()
    settle()

    XCTAssertNil(controller.current)
    XCTAssertNil(store.stored)
    XCTAssertTrue(emitted.values.isEmpty)
  }

  func testDirectionReadFailureDoesNotEraseAStoredPath() {
    let original = navigation(targetLatitude: targetLatitude)
    let store = FakeStore(stored: original, directionReadFails: true)
    let controller = NavigationController(api: GatedRoutes(), store: store)

    controller.restore()
    settle()

    XCTAssertNil(controller.current)
    XCTAssertEqual(store.stored?.targetLatitude, original.targetLatitude)
    XCTAssertEqual(store.stored?.points.count, original.points.count)
  }

  func testRiderTapDuringRestoreWinsOverTheStoredPath() {
    let routes = GatedRoutes()
    let store = FakeStore(
      stored: navigation(targetLatitude: targetLatitude),
      directionPoint: (targetLatitude, targetLongitude)
    )
    let controller = NavigationController(api: routes, store: store)

    controller.restore()
    controller.setTarget(
      toLatitude: secondTargetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    routes.release(secondTargetLatitude)
    settle()

    XCTAssertEqual(controller.current?.targetLatitude, secondTargetLatitude)
    XCTAssertEqual(store.stored?.targetLatitude, secondTargetLatitude)
  }

  func testClearingTheDirectionPointErasesTheStoredPath() {
    let routes = GatedRoutes()
    let store = FakeStore()
    let controller = NavigationController(api: routes, store: store)

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    routes.release(targetLatitude)
    settle()
    XCTAssertEqual(store.stored?.targetLatitude, targetLatitude)

    controller.clear()
    settle()

    XCTAssertNil(store.stored)
  }

  private func settle() {
    Thread.sleep(forTimeInterval: 0.25)
  }

  func testFetchResolvingAfterAClearDoesNotResurrectThePath() {
    let routes = GatedRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())
    let emitted = EmissionLog()
    controller.onChange = { emitted.append($0) }

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    wait(for: [routes.started], timeout: 5)
    controller.clear()
    routes.release(targetLatitude)
    settle()

    XCTAssertNil(controller.current)
    XCTAssertTrue(emitted.values.allSatisfy { $0 == nil })
  }

  func testSlowEarlierFetchDoesNotOverwriteANewerTarget() {
    let routes = GatedRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    wait(for: [routes.started], timeout: 5)
    controller.setTarget(
      toLatitude: secondTargetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    routes.release(secondTargetLatitude)
    settle()
    routes.release(targetLatitude)
    settle()

    XCTAssertEqual(controller.current?.targetLatitude, secondTargetLatitude)
  }

  func testMovingTheDirectionPointDropsTheOldPathBeforeTheNewOneArrives() {
    let routes = GatedRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())
    let emitted = EmissionLog()
    controller.onChange = { emitted.append($0) }

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    routes.release(targetLatitude)
    settle()
    XCTAssertEqual(controller.current?.targetLatitude, targetLatitude)

    controller.setTarget(
      toLatitude: secondTargetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )

    XCTAssertNil(controller.current)
    XCTAssertNil(emitted.values.last ?? nil)
  }

  func testNoRiderPositionIsReportedAsAFetchFailureNotAsNoNavigation() {
    let routes = GatedRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: nil,
      fromLongitude: nil
    )

    XCTAssertEqual(controller.current?.status, .fetchFailed)
    XCTAssertEqual(controller.current?.points.count, 0)
    XCTAssertEqual(routes.calls, 0)
  }

  func testFailedFetchAndEmptyAnswerAreDifferentFailures() {
    let failing = NavigationController(api: FixedRoutes(.failed), store: FakeStore())
    failing.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    let empty = NavigationController(api: FixedRoutes(.noPath), store: FakeStore())
    empty.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(failing.current?.status, .fetchFailed)
    XCTAssertEqual(empty.current?.status, .noPathFound)
  }

  func testPathDetouringAbsurdlyAroundTheTargetIsNoPathAtAll() {
    let detour = DirectionsResult.path(
      points: [
        (riderLatitude, riderLongitude),
        (riderLatitude + 0.5, riderLongitude),
        (targetLatitude, targetLongitude),
      ],
      distanceMeters: 110_000,
      durationSeconds: 90_000
    )
    let controller = NavigationController(api: FixedRoutes(detour), store: FakeStore())

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(controller.current?.status, .noPathFound)
    XCTAssertEqual(controller.current?.points.count, 0)
  }

  func testFailedNavigationIsStoredSoARestartDoesNotHideTheFailure() {
    let store = FakeStore(directionPoint: (targetLatitude, targetLongitude))
    let controller = NavigationController(api: FixedRoutes(.failed), store: store)

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()
    XCTAssertEqual(store.stored?.status, .fetchFailed)

    let restarted = NavigationController(api: GatedRoutes(), store: store)
    restarted.restore()
    settle()

    XCTAssertEqual(restarted.current?.status, .fetchFailed)
  }

  func testRetryingAFailedNavigationRecomputesItFromTheRidersCurrentPosition() {
    let store = FakeStore(directionPoint: (targetLatitude, targetLongitude))
    let controller = NavigationController(api: FixedRoutes(.failed), store: store)
    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    let routes = GatedRoutes()
    let retrying = NavigationController(api: routes, store: store)
    retrying.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude + 0.01,
      fromLongitude: riderLongitude
    )
    routes.release(targetLatitude)
    settle()

    XCTAssertEqual(retrying.current?.status, .ready)
    XCTAssertEqual(retrying.current?.points.first?.latitude ?? 0, riderLatitude + 0.01, accuracy: 1e-9)
  }

  func testStickyProfileIsWhatTheNextNavigationIsComputedUnder() {
    let routes = ProfileRecordingRoutes()
    let store = FakeStore(profile: .cycling)
    let controller = NavigationController(api: routes, store: store)

    controller.restore()
    settle()
    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(routes.profiles, ["cycling"])
    XCTAssertEqual(controller.current?.profile, .cycling)
  }

  func testRiderWhoHasNeverChosenWalks() {
    let routes = ProfileRecordingRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())

    controller.restore()
    settle()
    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(routes.profiles, ["walking"])
  }

  func testChoosingAProfileSticksItForTheNextNavigation() {
    let routes = ProfileRecordingRoutes()
    let store = FakeStore()
    let controller = NavigationController(api: routes, store: store)

    controller.selectProfile(.driving)
    controller.recompute(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(store.storedProfile, .driving)
    XCTAssertEqual(controller.current?.profile, .driving)
    controller.setTarget(
      toLatitude: secondTargetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()
    XCTAssertEqual(routes.profiles, ["driving", "driving"])
  }

  func testRecomputeThatFindsNothingLeavesTheDrawnPathAlone() {
    let store = FakeStore(
      stored: navigation(targetLatitude: targetLatitude),
      directionPoint: (targetLatitude, targetLongitude)
    )
    let controller = NavigationController(api: FixedRoutes(.failed), store: store)
    let emitted = EmissionLog()
    controller.onChange = { emitted.append($0) }
    controller.restore()
    settle()
    XCTAssertEqual(controller.current?.status, .ready)
    let drawnAt = controller.current?.computedAtMs

    controller.recompute(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(controller.current?.status, .ready)
    XCTAssertEqual(controller.current?.computedAtMs, drawnAt)
    XCTAssertEqual(store.stored?.status, .ready)
    XCTAssertEqual(emitted.values.last??.status, .ready)
  }

  func testRecomputeWithNothingDrawnYetReportsTheFailure() {
    let controller = NavigationController(api: FixedRoutes(.noPath), store: FakeStore())

    controller.recompute(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(controller.current?.status, .noPathFound)
  }

  func testProfileChosenDuringRestoreWinsOverTheStoredOne() {
    let routes = ProfileRecordingRoutes()
    let store = FakeStore(profile: .cycling, gateProfileRead: true)
    let controller = NavigationController(api: routes, store: store)

    controller.restore()
    controller.selectProfile(.driving)
    store.openProfileGate()
    settle()

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(routes.profiles, ["driving"])
    XCTAssertEqual(store.storedProfile, .driving)
  }

  func testFixFillsRouteProgressAndClearingTheNavigationTakesItAway() {
    let store = FakeStore(
      stored: navigation(targetLatitude: targetLatitude),
      directionPoint: (targetLatitude, targetLongitude)
    )
    let controller = NavigationController(api: GatedRoutes(), store: store)
    let progress = ProgressLog()
    controller.onProgressChange = { progress.append($0) }

    controller.restore()
    settle()
    controller.onFix(latitude: riderLatitude, longitude: riderLongitude, speedMps: 5)

    XCTAssertEqual(controller.currentProgress?.latitude, riderLatitude)

    controller.clear()

    XCTAssertNil(controller.currentProgress)
    XCTAssertEqual(progress.values.map { $0 == nil }, [false, true])
  }

  func testFixWithoutAPathPublishesNoRouteProgress() {
    let controller = NavigationController(api: GatedRoutes(), store: FakeStore())

    controller.onFix(latitude: riderLatitude, longitude: riderLongitude, speedMps: 5)

    XCTAssertNil(controller.currentProgress)
  }

  func testThePathSlotFiresOnlyWhenThePathItselfChanges() {
    let routes = GatedRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())
    let log = PathLog()
    controller.onPathChange = { log.append($0) }

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    XCTAssertEqual(log.values.count, 0)

    routes.release(targetLatitude)
    settle()
    XCTAssertEqual(log.values.count, 1)
    XCTAssertEqual(log.values[0]?.count, 2)

    controller.clear()
    settle()
    XCTAssertEqual(log.values.count, 2)
    XCTAssertNil(log.values[1] ?? nil)
  }

  func testAFailedNavigationClearsTheWristRatherThanDrawingAnEmptyLine() {
    let controller = NavigationController(api: FixedRoutes(.failed), store: FakeStore())
    let log = PathLog()
    controller.onPathChange = { log.append($0) }

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    settle()

    XCTAssertEqual(log.values.compactMap { $0 }.count, 0)
  }

  func testTheMirrorPushesAnExplicitClearWhenThereIsNoNavigationToRestore() {
    let mirror = WatchRouteMirror()
    let pushes = PayloadLog()
    mirror.attach(to: NavigationController(api: GatedRoutes(), store: FakeStore())) {
      pushes.append($0)
    }

    XCTAssertEqual(pushes.values.count, 1)
    XCTAssertNil(pushes.values[0][WatchRouteKey.points])
    XCTAssertNil(mirror.origin)
  }

  func testTheMirrorMovesItsOriginOnlyOnceTheRouteIsOnTheWrist() {
    let routes = GatedRoutes()
    let controller = NavigationController(api: routes, store: FakeStore())
    let mirror = WatchRouteMirror()
    let pushes = PayloadLog()
    mirror.attach(to: controller) { pushes.append($0) }

    controller.setTarget(
      toLatitude: targetLatitude,
      toLongitude: targetLongitude,
      fromLatitude: riderLatitude,
      fromLongitude: riderLongitude
    )
    routes.release(targetLatitude)
    settle()

    XCTAssertEqual(pushes.values.count, 2)
    XCTAssertNotNil(pushes.values[1][WatchRouteKey.points])
    XCTAssertNil(mirror.origin)

    mirror.channelDelivered(watchRouteChannel)
    XCTAssertEqual(mirror.origin?.latitude, riderLatitude)
    XCTAssertEqual(mirror.origin?.longitude, riderLongitude)

    controller.clear()
    settle()
    mirror.channelDelivered(watchRouteChannel)
    XCTAssertNil(mirror.origin)
  }

  func testNearTargetHidesRouteAt100mSuppressesReroutesWithHysteresisAndResumesOnClearExit() {
    var now = 0.0
    let routes = FixedRoutes(.path(
      points: [(riderLatitude, riderLongitude), (targetLatitude, targetLongitude)],
      distanceMeters: 1_000,
      durationSeconds: 600
    ))
    let old = Navigation(
      targetLatitude: targetLatitude, targetLongitude: targetLongitude, profile: .walking,
      computedAtMs: 1, status: .ready, distanceMeters: 1_000, durationSeconds: 600,
      points: [(riderLatitude, riderLongitude), (riderLatitude, targetLongitude)]
    )
    let controller = NavigationController(
      api: routes,
      store: FakeStore(stored: old, directionPoint: (targetLatitude, targetLongitude)),
      loadRerouteDistanceMeters: { 1.0 },
      nowMillis: { now }
    )
    controller.restore()
    settle()

    controller.onFix(latitude: offsetNorthLat(targetLatitude, meters: 105), longitude: targetLongitude, speedMps: 0)
    XCTAssertFalse(controller.nearTarget)
    settle()
    XCTAssertEqual(routes.calls, 1)

    now = 60_000
    controller.onFix(latitude: offsetNorthLat(targetLatitude, meters: 100), longitude: targetLongitude, speedMps: 0)
    XCTAssertTrue(controller.nearTarget)
    for _ in 0..<5 {
      now += 60_000
      controller.onFix(latitude: offsetNorthLat(targetLatitude, meters: 80), longitude: targetLongitude, speedMps: 0)
    }
    settle()
    XCTAssertEqual(routes.calls, 1)

    now += 60_000
    controller.onFix(latitude: offsetNorthLat(targetLatitude, meters: 115), longitude: targetLongitude, speedMps: 0)
    XCTAssertTrue(controller.nearTarget)
    settle()
    XCTAssertEqual(routes.calls, 1)

    now += 60_000
    controller.onFix(latitude: offsetNorthLat(targetLatitude, meters: 130), longitude: targetLongitude, speedMps: 0)
    XCTAssertFalse(controller.nearTarget)
    settle()
    XCTAssertEqual(routes.calls, 2)
  }

  func testEntering100mCancelsInFlightAutomaticRerouteAndKeepsManualResponsesQuiet() {
    let routes = GatedRoutes()
    let old = Navigation(
      targetLatitude: targetLatitude, targetLongitude: targetLongitude, profile: .walking,
      computedAtMs: 1, status: .ready, distanceMeters: 1_000, durationSeconds: 600,
      points: [(riderLatitude, riderLongitude), (targetLatitude, targetLongitude)]
    )
    let controller = NavigationController(
      api: routes,
      store: FakeStore(stored: old, directionPoint: (targetLatitude, targetLongitude)),
      loadRerouteDistanceMeters: { 1.0 },
      nowMillis: { 0 }
    )
    controller.restore()
    settle()
    let initialRevision = controller.current?.revision

    controller.onFix(latitude: riderLatitude + 0.01, longitude: riderLongitude, speedMps: 0)
    wait(for: [routes.started], timeout: 2)
    XCTAssertTrue(controller.computing)

    controller.onFix(latitude: offsetNorthLat(targetLatitude, meters: 50), longitude: targetLongitude, speedMps: 0)
    XCTAssertTrue(controller.nearTarget)
    XCTAssertFalse(controller.computing)
    routes.release(targetLatitude)
    settle()
    XCTAssertEqual(controller.current?.revision, initialRevision)
    XCTAssertTrue(controller.nearTarget)

    let manualRoutes = GatedRoutes()
    let manual = NavigationController(api: manualRoutes, store: FakeStore())
    manual.onFix(latitude: offsetNorthLat(targetLatitude, meters: 50), longitude: targetLongitude, speedMps: 0)
    manual.setTarget(
      toLatitude: targetLatitude, toLongitude: targetLongitude,
      fromLatitude: riderLatitude, fromLongitude: riderLongitude
    )
    XCTAssertTrue(manual.nearTarget)
    manualRoutes.release(targetLatitude)
    settle()
    XCTAssertEqual(manual.current?.status, .ready)
    XCTAssertTrue(manual.nearTarget)
  }

  func testReplacingOrClearingTargetResetsProximityAndRestorePublishesColdStartTarget() {
    let store = FakeStore(stored: nil, directionPoint: (targetLatitude, targetLongitude))
    let controller = NavigationController(api: GatedRoutes(), store: store)
    let targetPushes = PayloadLog()
    let mirror = WatchRouteMirror()
    mirror.attach(to: controller, push: { _ in }, pushDirectionPoint: { targetPushes.append($0) })
    controller.onFix(latitude: offsetNorthLat(targetLatitude, meters: 40), longitude: targetLongitude, speedMps: 0)
    controller.restore()
    settle()

    XCTAssertEqual(controller.currentTarget?.latitude, targetLatitude)
    XCTAssertTrue(controller.nearTarget)
    let restored = WatchDirectionPoint.decode(payload: targetPushes.values.last)
    XCTAssertEqual(restored, WatchDirectionPoint(latitude: targetLatitude, longitude: targetLongitude, nearTarget: true))

    let nextLat = offsetNorthLat(targetLatitude, meters: 150)
    controller.setTarget(
      toLatitude: nextLat, toLongitude: targetLongitude,
      fromLatitude: riderLatitude, fromLongitude: riderLongitude
    )
    XCTAssertEqual(controller.currentTarget?.latitude, nextLat)
    XCTAssertFalse(controller.nearTarget)
    XCTAssertEqual(
      WatchDirectionPoint.decode(payload: targetPushes.values.last),
      WatchDirectionPoint(latitude: nextLat, longitude: targetLongitude, nearTarget: false)
    )

    controller.onFix(latitude: offsetNorthLat(nextLat, meters: 30), longitude: targetLongitude, speedMps: 0)
    XCTAssertTrue(controller.nearTarget)
    controller.clear()
    XCTAssertNil(controller.currentTarget)
    XCTAssertFalse(controller.nearTarget)
    XCTAssertNil(WatchDirectionPoint.decode(payload: targetPushes.values.last))
  }

  private func offsetNorthLat(_ latitude: Double, meters: Double) -> Double {
    latitude + meters / 111_195.0
  }

  private final class PathLog: @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [[(latitude: Double, longitude: Double)]?] = []

    func append(_ path: [(latitude: Double, longitude: Double)]?) {
      lock.withLock { storage.append(path) }
    }

    var values: [[(latitude: Double, longitude: Double)]?] { lock.withLock { storage } }
  }

  private final class PayloadLog: @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [[String: Any]] = []

    func append(_ payload: [String: Any]) { lock.withLock { storage.append(payload) } }

    var values: [[String: Any]] { lock.withLock { storage } }
  }

  private final class ProgressLog: @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [RouteProgress?] = []

    func append(_ progress: RouteProgress?) {
      lock.withLock { storage.append(progress) }
    }

    var values: [RouteProgress?] { lock.withLock { storage } }
  }

  private final class EmissionLog: @unchecked Sendable {
    private let lock = NSLock()
    private var storage: [Navigation?] = []

    func append(_ navigation: Navigation?) {
      lock.withLock { storage.append(navigation) }
    }

    var values: [Navigation?] { lock.withLock { storage } }
  }
}
