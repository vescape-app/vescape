import XCTest
@testable import VescapeNative

final class WatchColdStateTests: XCTestCase {
  private final class Wire {
    var context: [String: Any] = [:]
    var writes = 0
    var canWrite = true
    var failWith: Error?
    var events: [String] = []

    func coldState() -> WatchColdState {
      WatchColdState(
        canWrite: { self.canWrite },
        context: { self.context },
        write: { merged in
          if let failure = self.failWith { throw failure }
          self.writes += 1
          self.context = merged
        },
        record: { name, _ in self.events.append(name) }
      )
    }
  }

  func testOfflinePreferenceChangesFlushLatestUnitsOnReconnectAndSurviveRestart() {
    let wire = Wire()
    let state = wire.coldState()
    wire.failWith = WatchColdStateError.sessionNotActivated
    state.put(channel: watchSettingsChannel, payload: WatchSettings(distanceUnit: "km").payload)
    state.put(channel: watchSettingsChannel, payload: WatchSettings(distanceUnit: "mi").payload)
    XCTAssertEqual(wire.writes, 0)
    wire.failWith = nil
    state.flush()
    XCTAssertEqual(wire.writes, 1)
    XCTAssertEqual(WatchSettings.decode(context: wire.context).distanceUnit, "mi")
    let restarted = wire.coldState()
    restarted.put(channel: watchSettingsChannel, payload: WatchSettings(distanceUnit: "mi").payload)
    XCTAssertEqual(wire.writes, 2)
    XCTAssertEqual(WatchSettings.decode(context: wire.context).distanceUnit, "mi")
    restarted.put(channel: watchSettingsChannel, payload: WatchSettings(distanceUnit: "mi").payload)
    restarted.flush()
    XCTAssertEqual(wire.writes, 2)
  }

  func testWritingOneChannelPreservesTheOthersAndUnrelatedKeys() {
    let wire = Wire()
    wire.context = ["route": ["points": 3], "schemaVersion": 1]
    wire.coldState().put(channel: watchSettingsChannel, payload: ["navArrowEnabled": true])

    XCTAssertEqual((wire.context["route"] as? [String: Any])?["points"] as? Int, 3)
    XCTAssertEqual(wire.context["schemaVersion"] as? Int, 1)
    XCTAssertEqual((wire.context[watchSettingsChannel] as? [String: Any])?["navArrowEnabled"] as? Bool, true)
  }

  func testAnUnchangedPayloadIsNotWorthARoundTrip() {
    let wire = Wire()
    let coldState = wire.coldState()
    coldState.put(channel: watchSettingsChannel, payload: ["navArrowEnabled": true])
    coldState.put(channel: watchSettingsChannel, payload: ["navArrowEnabled": true])
    XCTAssertEqual(wire.writes, 1)
  }

  func testAChangedPayloadReplacesTheChannelWholesale() {
    let wire = Wire()
    let coldState = wire.coldState()
    coldState.put(channel: watchSettingsChannel, payload: ["distanceUnit": "mi", "navArrowEnabled": true])
    coldState.put(channel: watchSettingsChannel, payload: ["distanceUnit": "km", "navArrowEnabled": false])
    XCTAssertEqual(wire.writes, 2)
    let settings = wire.context[watchSettingsChannel] as? [String: Any]
    XCTAssertEqual(settings?["distanceUnit"] as? String, "km")
    XCTAssertEqual(settings?["navArrowEnabled"] as? Bool, false)
  }

  func testAFailedWriteIsRecordedAndRetriedByTheNextFlush() {
    let wire = Wire()
    let coldState = wire.coldState()
    wire.failWith = WatchColdStateError.sessionNotActivated
    coldState.put(channel: watchSettingsChannel, payload: ["navArrowEnabled": true])
    XCTAssertEqual(wire.writes, 0)
    XCTAssertEqual(wire.events, ["watch_cold_state_push_failed"])

    wire.failWith = nil
    coldState.flush()
    XCTAssertEqual(wire.writes, 1)
    XCTAssertEqual((wire.context[watchSettingsChannel] as? [String: Any])?["navArrowEnabled"] as? Bool, true)
  }

  func testFlushIsANoOpOnceTheWristHoldsEveryChannel() {
    let wire = Wire()
    let coldState = wire.coldState()
    coldState.put(channel: watchSettingsChannel, payload: ["navArrowEnabled": true])
    coldState.flush()
    XCTAssertEqual(wire.writes, 1)
  }

  func testUnpairedWatchRetainsStateSilentlyUntilAvailable() {
    let wire = Wire()
    wire.canWrite = false
    let coldState = wire.coldState()
    coldState.put(channel: watchSettingsChannel, payload: ["distanceUnit": "km"])
    coldState.put(channel: watchSettingsChannel, payload: ["distanceUnit": "mi"])
    coldState.flush()
    XCTAssertEqual(wire.writes, 0)
    XCTAssertEqual(wire.events, [])

    wire.canWrite = true
    coldState.flush()
    XCTAssertEqual(wire.writes, 1)
    XCTAssertEqual(wire.events, [])
    XCTAssertEqual((wire.context[watchSettingsChannel] as? [String: Any])?["distanceUnit"] as? String, "mi")
  }
}
