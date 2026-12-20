import VescapeCore
import XCTest
@testable import VescapeNative

final class ConfigRWControllerLinkIntegrityTests: XCTestCase {
  func testReadFailsClosedWhenLinkIsChecking() {
    assertReadFailsClosed(.checking)
  }

  func testReadFailsClosedWhenLinkIsOutdated() {
    assertReadFailsClosed(.outdated)
  }

  func testReadFailsClosedWhenLinkIsMismatched() {
    assertReadFailsClosed(.mismatched)
  }

  func testWriteFailsClosedWhenLinkIsChecking() {
    assertWriteFailsClosed(.checking)
  }

  func testWriteFailsClosedWhenLinkIsOutdated() {
    assertWriteFailsClosed(.outdated)
  }

  func testWriteFailsClosedWhenLinkIsMismatched() {
    assertWriteFailsClosed(.mismatched)
  }

  func testWriteAcceptsPatchAndSuffixButRejectsDifferentMajorMinor() {
    for version in ["3.0", "3.0.1-postfix", "3.1.7", "4.0.7", ""] {
      let port = LinkIntegrityTestPort(linkIntegrity: .trusted, profileVersion: version)
      let controller = ConfigRWController(port: port)
      var errors: [String] = []
      controller.consumeWrite(
        profileId: "profile-1",
        onSuccess: { _ in },
        onError: { code, _ in errors.append(code) }
      )
      let compatible = version == "3.0" || version == "3.0.1-postfix"
      XCTAssertEqual(errors, compatible ? [] : [RefloatConfigErrorCode.PROFILE_BOARD_MISMATCH.rawValue])
      XCTAssertEqual(port.sentPayload, compatible)
      XCTAssertEqual(port.stoppedPolling, compatible)
    }
  }

  private func assertReadFailsClosed(_ linkIntegrity: LinkIntegrity) {
    let port = LinkIntegrityTestPort(linkIntegrity: linkIntegrity, profileVersion: nil)
    let controller = ConfigRWController(port: port)
    var errors: [(String, String)] = []

    controller.consumeRead(
      onSuccess: { _ in XCTFail("read should not succeed") },
      onError: { code, message in errors.append((code, message)) }
    )

    XCTAssertEqual(errors.map(\.0), [RefloatConfigErrorCode.LINK_NOT_TRUSTED.rawValue])
    XCTAssertEqual(errors.map(\.1), ["Trusted board link required before reading Refloat config"])
    XCTAssertFalse(port.stoppedPolling)
    XCTAssertFalse(port.sentPayload)
  }

  private func assertWriteFailsClosed(_ linkIntegrity: LinkIntegrity) {
    let port = LinkIntegrityTestPort(linkIntegrity: linkIntegrity, profileVersion: nil)
    let controller = ConfigRWController(port: port)
    var errors: [(String, String)] = []

    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, message in errors.append((code, message)) }
    )

    XCTAssertEqual(errors.map(\.0), [RefloatConfigErrorCode.LINK_NOT_TRUSTED.rawValue])
    XCTAssertEqual(errors.map(\.1), ["Trusted board link required before pushing config"])
    XCTAssertFalse(port.stoppedPolling)
    XCTAssertFalse(port.sentPayload)
    XCTAssertFalse(port.loadedProfile)
  }
}

private final class LinkIntegrityTestPort: ConfigRWControllerPort {
  let linkIntegrity: LinkIntegrity
  let profileVersion: String?
  var stoppedPolling = false
  var sentPayload = false
  var loadedProfile = false

  init(linkIntegrity: LinkIntegrity, profileVersion: String?) {
    self.linkIntegrity = linkIntegrity
    self.profileVersion = profileVersion
  }

  func connection() -> ConfigConnectionSnapshot {
    ConfigConnectionSnapshot(
      phase: .connected,
      appBoardId: "board-1",
      transport: .direct,
      fwVersion: "FW 6.05",
      refloatVersion: "Refloat 3.0.7",
      refloatBaseVersion: "3.0.7",
      linkIntegrity: linkIntegrity,
      boardConfigValues: nil,
      rideState: BoardRideState(state: 0, switchState: 0, receivedAtMs: Int64(Date().timeIntervalSince1970 * 1000))
    )
  }

  func isPollingActive() -> Bool { true }
  func stopPolling() { stoppedPolling = true }
  func startPolling() {}
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool {
    sentPayload = true
    return true
  }
  func captureDiagnostic(_ name: String, properties: [String: Any?]) {}
  func loadProfile(_ profileId: String) throws -> [String: Any?]? {
    loadedProfile = true
    return profileVersion.map { ["boardId": "board-1", "refloatBaseVersion": $0, "fields": ["kp": 20]] }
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
