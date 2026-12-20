import VescapeCore
import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/config/ConfigRWFsmWriteBaseTest.kt
final class ConfigRWControllerWriteBaseTests: XCTestCase {
  func testProfileReadFailureDoesNotSendFirmwareCommand() {
    let port = WriteBaseTestPort(values: fresh(), loadProfile: { _ in throw ProfileReadFailure.failed })
    var failureCode: String?
    ConfigRWController(port: port).consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in failureCode = code }
    )

    XCTAssertEqual(failureCode, RefloatConfigErrorCode.CONFIG_READ_FAILED.rawValue)
    XCTAssertTrue(port.frames.isEmpty)
  }

  func testFreshValuesWriteWithoutReadingFirst() {
    let port = WriteBaseTestPort(values: fresh())
    let controller = ConfigRWController(port: port)

    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in },
      onError: { code, message in XCTFail("write should not fail: \(code) \(message)") }
    )

    XCTAssertFalse(port.frames.contains { command($0) == COMM_GET_CUSTOM_CONFIG_XML })
    XCTAssertFalse(port.frames.contains { command($0) == COMM_GET_CUSTOM_CONFIG })
    XCTAssertTrue(port.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
  }

  func testWriteKeepsBytesOutsideTheChangedFields() {
    let values = fresh()
    let port = WriteBaseTestPort(values: values)
    let controller = ConfigRWController(port: port)

    controller.consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      onSuccess: { _ in },
      onError: { code, message in XCTFail("write should not fail: \(code) \(message)") }
    )

    let base = values.writeBase!
    guard let setFrame = port.frames.first(where: { command($0) == COMM_SET_CUSTOM_CONFIG }) else {
      return XCTFail("no set frame sent")
    }
    let payload = Array(setFrame.suffix(base.rawConfig.count))
    XCTAssertEqual(payload.count, base.rawConfig.count)
    XCTAssertEqual(Array(setFrame[2..<6]), [0xDE, 0xAD, 0xBE, 0xEF], "signature must come from the retained bytes")
    XCTAssertEqual(Array(payload[4..<8]), Array(base.rawConfig[4..<8]), "untouched field must survive")
    XCTAssertNotEqual(Array(payload[0..<4]), Array(base.rawConfig[0..<4]), "tuned field must change")
  }

  func testProvisionalValuesReadBeforeWriting() throws {
    let lastKnown = try BoardConfigValues.lastKnown(
      boardId: "board-1",
      refloatBaseVersion: "3.0.7",
      capturedAtMs: 0,
      valuesJson: "{\"tuned\":1.0}"
    )
    let port = WriteBaseTestPort(values: lastKnown)
    let controller = ConfigRWController(port: port)

    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in },
      onError: { _, _ in }
    )

    XCTAssertTrue(port.frames.contains { command($0) == COMM_GET_CUSTOM_CONFIG_XML })
    XCTAssertFalse(port.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
  }

  func testNoValuesReadBeforeWriting() {
    let port = WriteBaseTestPort(values: nil)
    let controller = ConfigRWController(port: port)

    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in },
      onError: { _, _ in }
    )

    XCTAssertTrue(port.frames.contains { command($0) == COMM_GET_CUSTOM_CONFIG_XML })
    XCTAssertFalse(port.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
  }

  func testUntrustedLinkStillRejectsEvenWithFreshValues() {
    let port = WriteBaseTestPort(values: fresh(), linkIntegrity: .outdated)
    var errors: [String] = []
    let controller = ConfigRWController(port: port)

    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )

    XCTAssertEqual(errors, [RefloatConfigErrorCode.LINK_NOT_TRUSTED.rawValue])
    XCTAssertEqual(port.frames.count, 0)
  }

  func testLinkDropDemotesFreshValuesSoTheyCannotBackAWrite() {
    let demoted = fresh().demotedToProvisional()

    XCTAssertEqual(demoted.freshness, .lastKnown)
    XCTAssertNil(demoted.writeBase)
    XCTAssertEqual(demoted.number("untouched"), 42.0)
  }

  func testEmptyOrNoOpChangesetFinishesWithoutWriting() {
    let port = WriteBaseTestPort(values: fresh())
    var completed = 0
    let controller = ConfigRWController(port: port)

    controller.consumeChangeset(
      boardId: "board-1",
      changes: [:],
      onSuccess: { _ in completed += 1 },
      onError: { code, message in XCTFail("empty changeset should not fail: \(code) \(message)") }
    )
    controller.consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 1.0],
      onSuccess: { _ in completed += 1 },
      onError: { code, message in XCTFail("no-op changeset should not fail: \(code) \(message)") }
    )

    XCTAssertEqual(completed, 2)
    XCTAssertTrue(port.frames.isEmpty)
  }

  func testProfilePushDiffsAgainstBoardAtWirePrecisionAndSkipsMatching() {
    let port = WriteBaseTestPort(values: fresh(), loadProfile: { _ in
      ["boardId": "board-1", "refloatBaseVersion": "3.0.7", "fields": ["tuned": 1.0, "untouched": 42.0] as [String: Any]]
    })
    var completed = 0
    ConfigRWController(port: port).consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in completed += 1 },
      onError: { code, message in XCTFail("matching profile should not fail: \(code) \(message)") }
    )

    XCTAssertEqual(completed, 1)
    XCTAssertTrue(port.frames.isEmpty)
  }

  func testVerifyMismatchDemotesTheWriteBaseAndEmitsDiagnosticAndNextWriteReadsFull() {
    var demotions = 0
    var diagnostics: [String] = []
    var errors: [String] = []
    let port = WriteBaseTestPort(
      values: fresh(),
      captureDiagnostic: { name, _ in diagnostics.append(name) }
    )
    port.onDemote = {
      demotions += 1
      port.values = port.values?.demotedToProvisional()
    }
    let controller = ConfigRWController(port: port)

    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )
    _ = controller.onPayload([UInt8(COMM_SET_CUSTOM_CONFIG), 0])
    XCTAssertEqual(demotions, 0)
    _ = controller.onPayload([UInt8(COMM_GET_CUSTOM_CONFIG), 0, 0xDE, 0xAD, 0xBE, 0xEF] + fresh().writeBase!.rawConfig)

    XCTAssertEqual(errors, [RefloatConfigErrorCode.CONFIG_VERIFY_FAILED.rawValue])
    XCTAssertEqual(demotions, 1)
    XCTAssertTrue(diagnostics.contains("board_config_write_base_demoted"))

    port.frames.removeAll()
    controller.consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      onSuccess: { _ in },
      onError: { _, _ in }
    )
    XCTAssertTrue(port.frames.contains { command($0) == COMM_GET_CUSTOM_CONFIG_XML })
    XCTAssertFalse(port.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
  }

  func testLinkLossAfterSetDemotesTheWriteBase() {
    var demotions = 0
    let port = WriteBaseTestPort(values: fresh())
    port.onDemote = { demotions += 1 }
    let controller = ConfigRWController(port: port)

    controller.consumeWrite(profileId: "profile-1", onSuccess: { _ in }, onError: { _, _ in })
    controller.onSessionTerminated("Board connection lost")

    XCTAssertEqual(demotions, 1)
  }

  func testFailureBeforeSetKeepsTheWriteBase() {
    var demotions = 0
    var errors: [String] = []

    let port1 = WriteBaseTestPort(values: fresh())
    port1.onDemote = { demotions += 1 }
    ConfigRWController(port: port1).consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0, "unknown_id": 1.0],
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )
    let port2 = WriteBaseTestPort(values: fresh())
    port2.onDemote = { demotions += 1 }
    ConfigRWController(port: port2).consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": Double.nan],
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )

    XCTAssertEqual(errors, [RefloatConfigErrorCode.CONFIG_VALUE_INVALID.rawValue, RefloatConfigErrorCode.CONFIG_VALUE_INVALID.rawValue])
    XCTAssertEqual(demotions, 0)
    XCTAssertFalse(port1.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
    XCTAssertFalse(port2.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
  }

  func testBoardThatIsNotIdleRejectsWriteBeforeAnyFrame() {
    let blocked: [BoardRideState] = [
      BoardRideState(state: 1, switchState: 0, receivedAtMs: wallNowMs()),
      BoardRideState(state: 3, switchState: 0, receivedAtMs: wallNowMs()),
      BoardRideState(state: 0, switchState: 0x08, receivedAtMs: wallNowMs()),
      BoardRideState(state: 0, switchState: 0, receivedAtMs: wallNowMs() - 5_000),
    ]
    for rideState in blocked {
      let port = WriteBaseTestPort(values: fresh(), rideState: { rideState })
      var errors: [String] = []
      ConfigRWController(port: port).consumeChangeset(
        boardId: "board-1",
        changes: ["tuned": 7.0],
        onSuccess: { _ in XCTFail("write should not succeed") },
        onError: { code, _ in errors.append(code) }
      )
      XCTAssertEqual(errors, [RefloatConfigErrorCode.BOARD_NOT_IDLE.rawValue], "\(rideState)")
      XCTAssertTrue(port.frames.isEmpty)
    }
  }

  func testRecheckBeforeSetBlocksWhenTheBoardEngages() {
    var errors: [String] = []
    var demotions = 0
    var checks = 0
    let port = WriteBaseTestPort(values: fresh(), rideState: {
      checks += 1
      return BoardRideState(state: checks == 1 ? 0 : 1, switchState: 0, receivedAtMs: wallNowMs())
    })
    port.onDemote = { demotions += 1 }

    ConfigRWController(port: port).consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )

    XCTAssertGreaterThanOrEqual(checks, 2)
    XCTAssertEqual(errors, [RefloatConfigErrorCode.BOARD_NOT_IDLE.rawValue])
    XCTAssertFalse(port.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
    XCTAssertEqual(demotions, 0)
  }

  func testChangesetWriteAfterALightsEchoKeepsTheNewLightBits() throws {
    let lightsSchema = RefloatConfigSchema(
      hash: "test",
      fields: schema().fields + [
        RefloatConfigSchemaField(id: "leds.on", type: .bool, label: "leds.on", unit: nil, min: nil, max: nil, offset: 8, scale: nil),
        RefloatConfigSchemaField(
          id: "leds.headlights_on", type: .bool, label: "leds.headlights_on", unit: nil, min: nil, max: nil, offset: 9, scale: nil),
      ]
    )
    let raw: [UInt8] = [0x3F, 0x80, 0x00, 0x00, 0x42, 0x28, 0x00, 0x00, 0x00, 0x00]
    let fresh = BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "1.2.1",
      capturedAtMs: 1,
      freshness: .fresh,
      values: RefloatConfigDecoder.decodeFieldMap(schema: lightsSchema, rawConfig: raw),
      writeBase: BoardConfigWriteBase(schema: lightsSchema, rawConfig: raw, packageSignature: 0xDEAD_BEEF)
    )
    let echoed = try XCTUnwrap(try fresh.withLights(enabled: true, headlightsEnabled: true))
    let port = WriteBaseTestPort(values: echoed)

    ConfigRWController(port: port).consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      onSuccess: { _ in },
      onError: { code, message in XCTFail("write should not fail: \(code) \(message)") }
    )

    let setFrame = try XCTUnwrap(port.frames.first { command($0) == COMM_SET_CUSTOM_CONFIG })
    let written = RefloatConfigDecoder.decodeFieldMap(schema: lightsSchema, rawConfig: Array(setFrame.suffix(raw.count)))
    XCTAssertEqual(written["tuned"] as? Double, 7.0)
    XCTAssertEqual(written["leds.on"] as? Bool, true)
    XCTAssertEqual(written["leds.headlights_on"] as? Bool, true)
  }

  func testVerifyPackageSignatureMismatchRejectsAndDemotesWriteBase() {
    var demotions = 0
    var errors: [String] = []
    var emittedOrigins: [BoardConfigOperationOrigin] = []
    let port = WriteBaseTestPort(
      values: fresh(),
      onBoardConfigValues: { _, origin in emittedOrigins.append(origin) }
    )
    port.onDemote = { demotions += 1 }
    let controller = ConfigRWController(port: port)

    controller.consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )
    let setFrame = port.frames.first { command($0) == COMM_SET_CUSTOM_CONFIG }!
    let patched = Array(setFrame.suffix(8))
    _ = controller.onPayload([UInt8(COMM_SET_CUSTOM_CONFIG), 0])
    _ = controller.onPayload([UInt8(COMM_GET_CUSTOM_CONFIG), 0, 0x11, 0x22, 0x33, 0x44] + patched)

    XCTAssertEqual(errors, [RefloatConfigErrorCode.CONFIG_VERIFY_FAILED.rawValue])
    XCTAssertEqual(demotions, 1)
    XCTAssertTrue(emittedOrigins.isEmpty)
  }

  func testFreshReadWriteRequiresPostReadIdleSampleAndEmitsFreshReadBeforeVescapeWrite() {
    let scheduler = TestScheduler()
    var now: Int64 = 10_000
    var rideState = BoardRideState(state: 0, switchState: 0, receivedAtMs: now)
    var origins: [BoardConfigOperationOrigin] = []
    var errors: [String] = []
    var succeeded = false
    let port = WriteBaseTestPort(
      values: nil,
      onBoardConfigValues: { _, origin in origins.append(origin) },
      rideState: { rideState }
    )
    let controller = ConfigRWController(scheduler: scheduler, port: port, nowMs: { now })

    controller.consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      onSuccess: { _ in succeeded = true },
      onError: { code, _ in errors.append(code) }
    )

    let xml = Array("""
      <CustomConfiguration>
        <params>
          <param name="tuned" type="float" min="0" max="100" />
          <param name="untouched" type="float" min="0" max="100" />
        </params>
      </CustomConfiguration>
      """.utf8)
    var xmlPayload: [UInt8] = [UInt8(COMM_GET_CUSTOM_CONFIG_XML), 0]
    xmlPayload.append(contentsOf: int32Bytes(xml.count))
    xmlPayload.append(contentsOf: int32Bytes(0))
    xmlPayload.append(contentsOf: xml)
    let raw: [UInt8] = [0x3F, 0x80, 0x00, 0x00, 0x42, 0x28, 0x00, 0x00]

    now = 15_000
    XCTAssertTrue(controller.onPayload(xmlPayload))
    XCTAssertTrue(controller.onPayload([UInt8(COMM_GET_CUSTOM_CONFIG), 0, 0xDE, 0xAD, 0xBE, 0xEF] + raw))

    XCTAssertEqual(origins, [.freshRead])
    XCTAssertFalse(port.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })

    controller.onRideState(BoardRideState(state: 0, switchState: 0, receivedAtMs: 14_999))
    XCTAssertFalse(port.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })

    now = 15_050
    rideState = BoardRideState(state: 0, switchState: 0, receivedAtMs: 15_050)
    controller.onRideState(rideState)
    guard let setFrame = port.frames.first(where: { command($0) == COMM_SET_CUSTOM_CONFIG }) else {
      return XCTFail("expected SET frame after post-read idle sample")
    }
    let patched = Array(setFrame.suffix(raw.count))
    XCTAssertTrue(controller.onPayload([UInt8(COMM_SET_CUSTOM_CONFIG), 0]))
    XCTAssertTrue(controller.onPayload([UInt8(COMM_GET_CUSTOM_CONFIG), 0, 0xDE, 0xAD, 0xBE, 0xEF] + patched))

    XCTAssertTrue(succeeded)
    XCTAssertTrue(errors.isEmpty)
    XCTAssertEqual(origins, [.freshRead, .vescapeWrite(source: .app, tuneProfileId: nil)])
  }

  func testPreSetRecheckBlocksUntrustedLinkAndExpiresQueuedSetFramesOnTimeout() {
    let scheduler = TestScheduler()
    let now: Int64 = 10_000
    var link: LinkIntegrity = .trusted
    var checks = 0
    var sentTags: [String?] = []
    var cancelledTags: [String] = []
    var errors: [String] = []
    let port = WriteBaseTestPort(
      values: fresh(),
      liveLinkIntegrity: {
        checks += 1
        return checks >= 2 ? link : .trusted
      },
      sendTaggedPayload: { _, tag in
        sentTags.append(tag)
        return true
      },
      cancelQueuedPayloads: { tag in cancelledTags.append(tag) },
      rideState: { BoardRideState(state: 0, switchState: 0, receivedAtMs: now) }
    )
    let controller = ConfigRWController(scheduler: scheduler, port: port, nowMs: { now })

    link = .mismatched
    controller.consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )
    XCTAssertEqual(errors, [RefloatConfigErrorCode.LINK_NOT_TRUSTED.rawValue])
    XCTAssertTrue(sentTags.isEmpty)

    checks = 0
    link = .trusted
    errors.removeAll()
    controller.consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )
    XCTAssertEqual(sentTags.count, 1)
    let setTag = sentTags[0]!
    scheduler.advance(10_000)
    XCTAssertEqual(errors, [RefloatConfigErrorCode.CONFIG_WRITE_TIMEOUT.rawValue])
    XCTAssertEqual(cancelledTags, [setTag])
  }

  func testProfilePushFiltersInternalFieldsWhileChangesetRejectsThem() {
    let internalSchema = RefloatConfigSchema(
      hash: "internal-filter",
      fields: [
        RefloatConfigSchemaField(id: "tuned", type: .float32, label: "tuned", unit: nil, min: nil, max: nil, offset: 0, scale: nil),
        RefloatConfigSchemaField(id: "meta.is_default", type: .bool, label: "meta.is_default", unit: nil, min: nil, max: nil, offset: 4, scale: nil),
        RefloatConfigSchemaField(id: "group_internal", type: .uint8, label: "group_internal", unit: nil, min: 0, max: 255, offset: 5, scale: nil),
      ],
      groups: [
        RefloatConfigSchemaGroup(
          name: "Internal",
          subgroups: [
            RefloatConfigSchemaSubgroup(name: "Flags", items: [.field("group_internal")]),
          ]
        ),
      ]
    )
    let raw: [UInt8] = [0x3F, 0x80, 0x00, 0x00, 0x01, 0x05]
    let freshInternal = BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "3.0.7",
      capturedAtMs: 1,
      freshness: .fresh,
      values: ["tuned": 1.0, "meta.is_default": true, "group_internal": 5.0],
      writeBase: BoardConfigWriteBase(schema: internalSchema, rawConfig: raw, packageSignature: 0xDEAD_BEEF)
    )

    let profilePort = WriteBaseTestPort(values: freshInternal, loadProfile: { _ in
      [
        "boardId": "board-1",
        "refloatBaseVersion": "3.0.7",
        "fields": ["tuned": 7.0, "meta.is_default": false, "group_internal": 99.0] as [String: Any],
      ]
    })
    ConfigRWController(port: profilePort).consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in },
      onError: { code, message in XCTFail("profile push should filter internal fields, got \(code) \(message)") }
    )
    XCTAssertTrue(profilePort.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })

    let changesetPort = WriteBaseTestPort(values: freshInternal)
    var errors: [String] = []
    ConfigRWController(port: changesetPort).consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0, "group_internal": 99.0],
      onSuccess: { _ in XCTFail("changeset should reject internal fields") },
      onError: { code, _ in errors.append(code) }
    )
    XCTAssertEqual(errors, [RefloatConfigErrorCode.CONFIG_VALUE_INVALID.rawValue])
    XCTAssertFalse(changesetPort.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
  }

  func testExpectedSchemaHashMismatchRejectsBeforeSetOnWriteBaseAndFreshRead() {
    var errors: [String] = []
    var demotions = 0
    let port1 = WriteBaseTestPort(values: fresh())
    port1.onDemote = { demotions += 1 }
    ConfigRWController(port: port1).consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      expectedSchemaHash: "other-hash",
      onSuccess: { _ in XCTFail("write should fail on schema mismatch") },
      onError: { code, _ in errors.append(code) }
    )
    XCTAssertEqual(errors, [RefloatConfigErrorCode.CONFIG_SCHEMA_MISMATCH.rawValue])
    XCTAssertEqual(demotions, 0)
    XCTAssertFalse(port1.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })

    let matchingPort = WriteBaseTestPort(values: fresh())
    ConfigRWController(port: matchingPort).consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      expectedSchemaHash: schema().hash,
      onSuccess: { _ in },
      onError: { code, message in XCTFail("matching schema hash should proceed, got \(code) \(message)") }
    )
    XCTAssertTrue(matchingPort.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })

    let freshPort = WriteBaseTestPort(values: nil)
    var freshErrors: [String] = []
    let controller = ConfigRWController(port: freshPort)
    controller.consumeChangeset(
      boardId: "board-1",
      changes: ["tuned": 7.0],
      expectedSchemaHash: "stale-hash",
      onSuccess: { _ in XCTFail("fresh read write should fail on schema mismatch") },
      onError: { code, _ in freshErrors.append(code) }
    )
    let xml = Array("""
      <CustomConfiguration>
        <params>
          <param name="tuned" type="float" min="0" max="100" />
          <param name="untouched" type="float" min="0" max="100" />
        </params>
      </CustomConfiguration>
      """.utf8)
    var xmlPayload: [UInt8] = [UInt8(COMM_GET_CUSTOM_CONFIG_XML), 0]
    xmlPayload.append(contentsOf: int32Bytes(xml.count))
    xmlPayload.append(contentsOf: int32Bytes(0))
    xmlPayload.append(contentsOf: xml)
    let raw: [UInt8] = [0x3F, 0x80, 0x00, 0x00, 0x42, 0x28, 0x00, 0x00]
    XCTAssertTrue(controller.onPayload(xmlPayload))
    XCTAssertTrue(controller.onPayload([UInt8(COMM_GET_CUSTOM_CONFIG), 0, 0xDE, 0xAD, 0xBE, 0xEF] + raw))
    XCTAssertEqual(freshErrors, [RefloatConfigErrorCode.CONFIG_SCHEMA_MISMATCH.rawValue])
    XCTAssertFalse(freshPort.frames.contains { command($0) == COMM_SET_CUSTOM_CONFIG })
  }

  private func int32Bytes(_ value: Int) -> [UInt8] {
    [
      UInt8((value >> 24) & 0xff),
      UInt8((value >> 16) & 0xff),
      UInt8((value >> 8) & 0xff),
      UInt8(value & 0xff),
    ]
  }

  private func schema() -> RefloatConfigSchema {
    RefloatConfigSchema(
      hash: "test",
      fields: [
        RefloatConfigSchemaField(id: "tuned", type: .float32, label: "tuned", unit: nil, min: nil, max: nil, offset: 0, scale: nil),
        RefloatConfigSchemaField(id: "untouched", type: .float32, label: "untouched", unit: nil, min: nil, max: nil, offset: 4, scale: nil),
      ]
    )
  }

  private func fresh() -> BoardConfigValues {
    let raw: [UInt8] = [0x3F, 0x80, 0x00, 0x00, 0x42, 0x28, 0x00, 0x00]
    return BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "3.0.7",
      capturedAtMs: 1,
      freshness: .fresh,
      values: ["tuned": 1.0, "untouched": 42.0],
      writeBase: BoardConfigWriteBase(schema: schema(), rawConfig: raw, packageSignature: 0xDEAD_BEEF)
    )
  }

  private func command(_ payload: [UInt8]) -> Int? {
    guard let first = payload.first else { return nil }
    if Int(first) == COMM_FORWARD_CAN, payload.count >= 3 { return Int(payload[2]) }
    return Int(first)
  }
}

private enum ProfileReadFailure: Error { case failed }

private final class WriteBaseTestPort: ConfigRWControllerPort {
  var values: BoardConfigValues?
  let linkIntegrity: LinkIntegrity
  let liveLinkIntegrity: (() -> LinkIntegrity)?
  let loadProfileClosure: ((String) throws -> [String: Any?]?)?
  let onBoardConfigValuesClosure: (BoardConfigValues, BoardConfigOperationOrigin) -> Void
  let captureDiagnosticClosure: (String, [String: Any?]) -> Void
  let sendTaggedPayloadClosure: (([UInt8], String?) -> Bool)?
  let cancelQueuedPayloadsClosure: (String) -> Void
  let rideStateClosure: () -> BoardRideState?
  var onDemote: () -> Void = {}
  var frames: [[UInt8]] = []

  init(
    values: BoardConfigValues?,
    linkIntegrity: LinkIntegrity = .trusted,
    loadProfile: ((String) throws -> [String: Any?]?)? = nil,
    onBoardConfigValues: @escaping (BoardConfigValues, BoardConfigOperationOrigin) -> Void = { _, _ in },
    captureDiagnostic: @escaping (String, [String: Any?]) -> Void = { _, _ in },
    liveLinkIntegrity: (() -> LinkIntegrity)? = nil,
    sendTaggedPayload: (([UInt8], String?) -> Bool)? = nil,
    cancelQueuedPayloads: @escaping (String) -> Void = { _ in },
    rideState: @escaping () -> BoardRideState? = { BoardRideState(state: 0, switchState: 0, receivedAtMs: wallNowMs()) }
  ) {
    self.values = values
    self.linkIntegrity = linkIntegrity
    self.loadProfileClosure = loadProfile
    self.onBoardConfigValuesClosure = onBoardConfigValues
    self.captureDiagnosticClosure = captureDiagnostic
    self.liveLinkIntegrity = liveLinkIntegrity
    self.sendTaggedPayloadClosure = sendTaggedPayload
    self.cancelQueuedPayloadsClosure = cancelQueuedPayloads
    self.rideStateClosure = rideState
  }

  func connection() -> ConfigConnectionSnapshot {
    ConfigConnectionSnapshot(
      phase: .connected,
      appBoardId: "board-1",
      transport: .direct,
      fwVersion: "FW 6.05",
      refloatVersion: "Refloat 3.0.7",
      refloatBaseVersion: "3.0.7",
      linkIntegrity: liveLinkIntegrity?() ?? linkIntegrity,
      boardConfigValues: values,
      rideState: rideStateClosure()
    )
  }

  func isPollingActive() -> Bool { false }
  func stopPolling() {}
  func startPolling() {}
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool {
    frames.append(payload)
    return sendTaggedPayloadClosure?(payload, tag) ?? true
  }
  func cancelQueuedPayloads(tag: String) {
    cancelQueuedPayloadsClosure(tag)
  }
  func captureDiagnostic(_ name: String, properties: [String: Any?]) {
    captureDiagnosticClosure(name, properties)
  }
  func loadProfile(_ profileId: String) throws -> [String: Any?]? {
    if let loadProfileClosure { return try loadProfileClosure(profileId) }
    return ["boardId": "board-1", "refloatBaseVersion": "3.0.7", "fields": ["tuned": 7.0] as [String: Any]]
  }
  func onBoardConfigValues(
    _ values: BoardConfigValues,
    origin: BoardConfigOperationOrigin,
    onPersisted: (() -> Void)?
  ) {
    onBoardConfigValuesClosure(values, origin)
    onPersisted?()
  }
  func demoteWriteBase() {
    onDemote()
  }
}

private func wallNowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
