import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/lights/BoardLightsCoordinatorTest.kt
@MainActor
final class BoardLightsCoordinatorTests: XCTestCase {
  func testSendLightsChecksTrustGateAndTransportAndArmsLegacyEchoTimeout() {
    let scheduler = TestScheduler()
    var timeouts = 0
    var published: [BoardLightsState?] = []
    let coordinator = BoardLightsCoordinator(
      scheduler: scheduler,
      onEchoTimeout: { timeouts += 1 },
      onLightsChanged: { published.append($0) }
    )

    XCTAssertFalse(
      coordinator.setLights(
        enabled: true,
        headlightsEnabled: true,
        commandsTrusted: false,
        transport: .direct,
        refloatBaseVersion: "1.2.1",
        configWriteInFlight: false,
        send: { _ in true }
      )
    )
    XCTAssertFalse(
      coordinator.setLights(
        enabled: true,
        headlightsEnabled: true,
        commandsTrusted: true,
        transport: .direct,
        refloatBaseVersion: "1.2.1",
        configWriteInFlight: true,
        send: { _ in true }
      )
    )
    XCTAssertFalse(
      coordinator.setLights(
        enabled: true,
        headlightsEnabled: true,
        commandsTrusted: true,
        transport: nil,
        refloatBaseVersion: "1.2.1",
        configWriteInFlight: false,
        send: { _ in true }
      )
    )

    var sentCount = 0
    XCTAssertTrue(
      coordinator.setLights(
        enabled: true,
        headlightsEnabled: false,
        commandsTrusted: true,
        transport: .direct,
        refloatBaseVersion: "1.2.1",
        configWriteInFlight: false,
        send: { _ in
          sentCount += 1
          return true
        }
      )
    )
    XCTAssertEqual(sentCount, 1)
    XCTAssertTrue(coordinator.isEchoPending)

    scheduler.advance(LIGHTS_CONFIG_ECHO_TIMEOUT_MS)
    XCTAssertFalse(coordinator.isEchoPending)
    XCTAssertEqual(timeouts, 1)
    XCTAssertTrue(published.isEmpty)
  }

  func testEchoUpdatesStateAndSignalsRebaseOnlyForLegacyOutsideConfigWrite() {
    let scheduler = TestScheduler()
    var published: [BoardLightsState?] = []
    let coordinator = BoardLightsCoordinator(
      scheduler: scheduler,
      onEchoTimeout: {},
      onLightsChanged: { published.append($0) }
    )

    let lights = BoardLightsState(enabled: true, headlightsEnabled: false)
    XCTAssertTrue(
      coordinator.onLightsEcho(lights, refloatBaseVersion: "1.2.1", configWriteInFlight: false)
    )
    XCTAssertEqual(coordinator.state, lights)
    XCTAssertEqual(published, [lights])

    XCTAssertFalse(
      coordinator.onLightsEcho(lights, refloatBaseVersion: "1.2.1", configWriteInFlight: true)
    )
    XCTAssertFalse(
      coordinator.onLightsEcho(lights, refloatBaseVersion: "1.2.2", configWriteInFlight: false)
    )
  }

  func testSyncFromConfigRespectsCurrentGenerationEchoPrecedence() {
    var published: [BoardLightsState?] = []
    let coordinator = BoardLightsCoordinator(
      scheduler: TestScheduler(),
      onEchoTimeout: {},
      onLightsChanged: { published.append($0) }
    )

    XCTAssertTrue(
      coordinator.syncFromConfig(refloatBaseVersion: "2.0.0", ledsOn: true, headlightsOn: nil)
    )
    XCTAssertEqual(coordinator.state, BoardLightsState(enabled: true, headlightsEnabled: false))
    XCTAssertFalse(
      coordinator.syncFromConfig(refloatBaseVersion: "2.0.0", ledsOn: false, headlightsOn: true)
    )
    XCTAssertEqual(coordinator.state, BoardLightsState(enabled: true, headlightsEnabled: false))

    XCTAssertTrue(
      coordinator.syncFromConfig(refloatBaseVersion: "1.1.0", ledsOn: false, headlightsOn: true)
    )
    XCTAssertEqual(coordinator.state, BoardLightsState(enabled: false, headlightsEnabled: true))

    coordinator.clearState()
    XCTAssertNil(coordinator.state)
    XCTAssertEqual(published.count, 3)
    XCTAssertNil(published.last ?? .some(BoardLightsState(enabled: false, headlightsEnabled: false)))
  }
}
