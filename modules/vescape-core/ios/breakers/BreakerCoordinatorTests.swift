import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/breakers/BreakerCoordinatorTest.kt
final class BreakerCoordinatorTests: XCTestCase {
  func testLoadsPersistedBreakersForMatchingAppVersionAndTreatsUnknownKeysAsOff() {
    let coordinator = BreakerCoordinator(
      installedVersion: "0.112.0",
      stored: #"{"version":"0.112.0","keys":["crew-map","beta-route"]}"#,
      store: { _ in },
      allowOverrides: false
    )

    XCTAssertTrue(coordinator.isEnabled("crew-map"))
    XCTAssertTrue(coordinator.isEnabled("beta-route"))
    XCTAssertFalse(coordinator.isEnabled("unknown-key"))
    XCTAssertEqual(coordinator.current.breakers, Set(["crew-map", "beta-route"]))
  }

  func testStartsEmptyWhenPersistedBreakersBelongToADifferentAppVersion() {
    let coordinator = BreakerCoordinator(
      installedVersion: "0.113.0",
      stored: #"{"version":"0.112.0","keys":["crew-map"]}"#,
      store: { _ in },
      allowOverrides: false
    )

    XCTAssertFalse(coordinator.isEnabled("crew-map"))
    XCTAssertEqual(coordinator.current.breakers, Set())
  }

  func testAbsentRemoteBreakersKeepsPersistedStateInsteadOfTripping() {
    var writes = 0
    let coordinator = BreakerCoordinator(
      installedVersion: "0.112.0",
      stored: #"{"version":"0.112.0","keys":["crew-map"]}"#,
      store: { _ in writes += 1 },
      allowOverrides: false
    )

    coordinator.onRemoteBreakers(nil)

    XCTAssertTrue(coordinator.isEnabled("crew-map"))
    XCTAssertEqual(writes, 0)
  }

  func testEmptyRemoteBreakersReplacesAndPersistsTheVersionBoundTrippedSet() {
    var persisted: [String] = []
    var seen: [Set<String>] = []
    let coordinator = BreakerCoordinator(
      installedVersion: "0.112.0",
      stored: #"{"version":"0.112.0","keys":["crew-map"]}"#,
      store: { persisted.append($0) },
      allowOverrides: false
    )
    _ = coordinator.addChangeListener { seen.append($0.breakers) }

    coordinator.onRemoteBreakers([])

    XCTAssertFalse(coordinator.isEnabled("crew-map"))
    XCTAssertEqual(persisted.count, 1)
    XCTAssertEqual(BreakerCoordinator.parseStoredKeys(persisted[0], installedVersion: "0.112.0"), Set())
    XCTAssertEqual(seen, [Set()])
  }

  func testOverridesWorkOnlyWhenAllowedAndNeverMutatePersistedRemoteState() {
    var persisted: [String] = []
    let debugCoordinator = BreakerCoordinator(
      installedVersion: "0.112.0",
      stored: #"{"version":"0.112.0","keys":["crew-map"]}"#,
      store: { persisted.append($0) },
      allowOverrides: true
    )

    debugCoordinator.setOverride("crew-map", enabled: false)
    debugCoordinator.setOverride("new-feature", enabled: true)
    XCTAssertFalse(debugCoordinator.isEnabled("crew-map"))
    XCTAssertTrue(debugCoordinator.isEnabled("new-feature"))
    XCTAssertEqual(debugCoordinator.current.remote, Set(["crew-map"]))
    XCTAssertEqual(debugCoordinator.current.overrides, ["crew-map": false, "new-feature": true])
    XCTAssertTrue(persisted.isEmpty)

    debugCoordinator.setOverride("crew-map", enabled: nil)
    XCTAssertTrue(debugCoordinator.isEnabled("crew-map"))

    let releaseCoordinator = BreakerCoordinator(
      installedVersion: "0.112.0",
      stored: #"{"version":"0.112.0","keys":["crew-map"]}"#,
      store: { _ in },
      allowOverrides: false
    )
    releaseCoordinator.setOverride("crew-map", enabled: false)
    releaseCoordinator.setOverride("new-feature", enabled: true)
    XCTAssertTrue(releaseCoordinator.isEnabled("crew-map"))
    XCTAssertFalse(releaseCoordinator.isEnabled("new-feature"))
    XCTAssertEqual(releaseCoordinator.current.overrides, [:])
  }
}
