import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/breakers/BreakerCoordinatorTest.kt
final class BreakerCoordinatorTests: XCTestCase {
  func testLoadsPersistedBreakersOnStartAndTreatsUnknownKeysAsOff() {
    let coordinator = BreakerCoordinator(
      stored: #"["crew-map","beta-route"]"#,
      store: { _ in },
      allowOverrides: false
    )

    XCTAssertTrue(coordinator.isEnabled("crew-map"))
    XCTAssertTrue(coordinator.isEnabled("beta-route"))
    XCTAssertFalse(coordinator.isEnabled("unknown-key"))
    XCTAssertEqual(coordinator.current.breakers, Set(["crew-map", "beta-route"]))
  }

  func testAbsentRemoteBreakersKeepsPersistedStateInsteadOfTripping() {
    var writes = 0
    let coordinator = BreakerCoordinator(
      stored: #"["crew-map"]"#,
      store: { _ in writes += 1 },
      allowOverrides: false
    )

    coordinator.onRemoteBreakers(nil)

    XCTAssertTrue(coordinator.isEnabled("crew-map"))
    XCTAssertEqual(writes, 0)
  }

  func testEmptyRemoteBreakersReplacesAndPersistsTheTrippedSet() {
    var persisted: [String] = []
    var seen: [Set<String>] = []
    let coordinator = BreakerCoordinator(
      stored: #"["crew-map"]"#,
      store: { persisted.append($0) },
      allowOverrides: false
    )
    _ = coordinator.addChangeListener { seen.append($0.breakers) }

    coordinator.onRemoteBreakers([])

    XCTAssertFalse(coordinator.isEnabled("crew-map"))
    XCTAssertEqual(persisted, ["[]"])
    XCTAssertEqual(seen, [Set()])
  }

  func testOverridesWorkOnlyWhenAllowedAndNeverMutatePersistedRemoteState() {
    var persisted: [String] = []
    let debugCoordinator = BreakerCoordinator(
      stored: #"["crew-map"]"#,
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
      stored: #"["crew-map"]"#,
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
