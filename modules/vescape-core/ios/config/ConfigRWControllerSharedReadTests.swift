import VescapeCore
import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/config/ConfigRWControllerSharedReadTest.kt
final class ConfigRWControllerSharedReadTests: XCTestCase {
  func testReadTimeoutUsesVirtualTime() {
    let scheduler = TestScheduler()
    let controller = ConfigRWController(scheduler: scheduler, port: SharedReadTestPort())
    var errors: [String] = []

    controller.consumeRead(
      onSuccess: { _ in XCTFail("read should not succeed") },
      onError: { code, _ in errors.append(code) }
    )

    scheduler.advance(9_999)
    XCTAssertTrue(errors.isEmpty)
    XCTAssertTrue(controller.isInFlight)

    scheduler.advance(1)
    XCTAssertTrue(errors.isEmpty)
    XCTAssertTrue(controller.isInFlight)
    scheduler.advance(10_000)
    XCTAssertEqual([RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT.rawValue], errors)
    XCTAssertFalse(controller.isInFlight)
  }

  func testSecondReaderJoinsTheInFlightRead() {
    let controller = ConfigRWController(port: SharedReadTestPort())
    var errors: [String] = []

    controller.consumeRead(onSuccess: { _ in }, onError: { code, _ in errors.append(code) })
    controller.consumeRead(onSuccess: { _ in }, onError: { code, _ in errors.append(code) })

    XCTAssertTrue(controller.isInFlight)
    XCTAssertEqual(errors, [])
  }

  func testReadDuringWriteStillRejects() {
    let controller = ConfigRWController(port: SharedReadTestPort())
    var errors: [String] = []

    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in },
      onError: { code, _ in errors.append(code) }
    )
    XCTAssertTrue(controller.isInFlight)

    controller.consumeRead(onSuccess: { _ in }, onError: { code, _ in errors.append(code) })

    XCTAssertEqual(errors, [RefloatConfigErrorCode.CONFIG_REQUEST_IN_FLIGHT.rawValue])
  }
}

private final class SharedReadTestPort: ConfigRWControllerPort {
  func connection() -> ConfigConnectionSnapshot {
    ConfigConnectionSnapshot(
      phase: .connected,
      appBoardId: "board-1",
      transport: .direct,
      fwVersion: "FW 6.05",
      refloatVersion: "Refloat 3.0.7",
      refloatBaseVersion: "3.0.7",
      linkIntegrity: .trusted,
      boardConfigValues: nil,
      rideState: BoardRideState(state: 0, switchState: 0, receivedAtMs: Int64(Date().timeIntervalSince1970 * 1000))
    )
  }

  func isPollingActive() -> Bool { false }
  func stopPolling() {}
  func startPolling() {}
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool { true }
  func captureDiagnostic(_ name: String, properties: [String: Any?]) {}
  func loadProfile(_ profileId: String) throws -> [String: Any?]? {
    ["boardId": "board-1", "refloatBaseVersion": "3.0.7", "fields": ["kp": 20.0] as [String: Any]]
  }
  func onBoardConfigValues(
    _ values: BoardConfigValues,
    origin: BoardConfigOperationOrigin,
    onPersisted: (() -> Void)?
  ) {
    onPersisted?()
  }
  func demoteWriteBase() {}
}
