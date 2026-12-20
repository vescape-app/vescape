import VescapeCore
import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/config/ConfigRWControllerRoutingTest.kt
final class ConfigRWControllerRoutingTests: XCTestCase {
  private let schemaXml = Array("""
    <CustomConfiguration>
      <params>
        <param name="kp" type="float" min="0" max="100" />
      </params>
    </CustomConfiguration>
    """.utf8)

  private let configBytes: [UInt8] = [0x41, 0x48, 0x00, 0x00]
  private let patchedBytes: [UInt8] = [0x42, 0x04, 0x00, 0x00]

  private let lightsEchoPayload: [UInt8] = [
    UInt8(COMM_CUSTOM_APP_DATA),
    UInt8(REFLOAT_MAGIC),
    UInt8(REFLOAT_LIGHTS_CONTROL),
    3,
  ]

  private let telemetryPayload: [UInt8] = {
    var bytes = Array(repeating: UInt8(0), count: 34)
    bytes[0] = UInt8(COMM_CUSTOM_APP_DATA)
    bytes[1] = UInt8(REFLOAT_MAGIC)
    bytes[2] = UInt8(REFLOAT_GET_ALLDATA)
    bytes[3] = 1
    return bytes
  }()

  private let infoPayload: [UInt8] = [
    UInt8(COMM_CUSTOM_APP_DATA),
    UInt8(REFLOAT_MAGIC),
    UInt8(REFLOAT_GET_INFO),
    12,
    1,
    0,
  ]

  func testTelemetryAndLightsCustomAppDataReachHandlersDuringReadAndWrite() {
    let port = RoutingTestPort(transport: .direct)
    let controller = ConfigRWController(port: port)

    var readDone = false
    controller.consumeRead(
      onSuccess: { _ in readDone = true },
      onError: { code, message in XCTFail("read should not fail: \(code) \(message)") }
    )
    XCTAssertTrue(controller.isInFlight)
    XCTAssertFalse(controller.onPayload(telemetryPayload))
    XCTAssertNotNil(parseRefloatGetAllData(payload: telemetryPayload, avgLatency: nil, packetAt: 1, pullRateHz: nil))
    XCTAssertFalse(controller.onPayload(lightsEchoPayload))
    XCTAssertEqual(BoardLightsState(enabled: true, headlightsEnabled: true), parseLightsControlResponse(lightsEchoPayload))
    XCTAssertTrue(controller.onPayload(infoPayload))

    XCTAssertTrue(controller.onPayload(xmlChunkPayload(canId: nil, totalLength: schemaXml.count, offset: 0, chunk: schemaXml)))
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: configBytes)))
    XCTAssertTrue(readDone)

    var writeDone = false
    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in writeDone = true },
      onError: { code, message in XCTFail("write should not fail: \(code) \(message)") }
    )
    XCTAssertTrue(controller.isInFlight)
    XCTAssertFalse(controller.onPayload(telemetryPayload))
    XCTAssertFalse(controller.onPayload(lightsEchoPayload))
    XCTAssertTrue(controller.onPayload(infoPayload))

    XCTAssertTrue(controller.onPayload(xmlChunkPayload(canId: nil, totalLength: schemaXml.count, offset: 0, chunk: schemaXml)))
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: configBytes)))
    controller.onRideState(BoardRideState(state: 0, switchState: 0, receivedAtMs: Int64(Date().timeIntervalSince1970 * 1000)))
    XCTAssertTrue(controller.onPayload([UInt8(COMM_SET_CUSTOM_CONFIG)]))
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: patchedBytes)))
    XCTAssertTrue(writeDone)
  }

  func testWrappedReplyForDifferentCanIdIsNotConsumedAndUnwrappedRepliesOnCanWork() {
    let port = RoutingTestPort(transport: .can(7))
    let controller = ConfigRWController(port: port)

    var readDone = false
    controller.consumeRead(
      onSuccess: { _ in readDone = true },
      onError: { code, message in XCTFail("read should not fail: \(code) \(message)") }
    )
    XCTAssertFalse(controller.onPayload(xmlChunkPayload(canId: 9, totalLength: schemaXml.count, offset: 0, chunk: schemaXml)))
    XCTAssertFalse(controller.onPayload(configPayload(canId: 9, bytes: configBytes)))
    XCTAssertFalse(controller.onPayload([UInt8(COMM_FORWARD_CAN), 9] + infoPayload))
    XCTAssertTrue(controller.isInFlight)

    XCTAssertTrue(controller.onPayload(xmlChunkPayload(canId: nil, totalLength: schemaXml.count, offset: 0, chunk: schemaXml)))
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: configBytes)))
    XCTAssertTrue(readDone)
  }

  func testWrappedReplyOnDirectTransportIsNotConsumed() {
    let port = RoutingTestPort(transport: .direct)
    let controller = ConfigRWController(port: port)

    controller.consumeRead(
      onSuccess: { _ in XCTFail("read should not complete from wrapped reply") },
      onError: { code, message in XCTFail("read should not fail: \(code) \(message)") }
    )
    XCTAssertFalse(controller.onPayload(xmlChunkPayload(canId: 7, totalLength: schemaXml.count, offset: 0, chunk: schemaXml)))
    XCTAssertFalse(controller.onPayload(configPayload(canId: 7, bytes: configBytes)))
    XCTAssertFalse(controller.onPayload([UInt8(COMM_FORWARD_CAN), 7] + infoPayload))
    XCTAssertTrue(controller.isInFlight)
  }

  func testWriteDetectsOutOfOrderAndDuplicateXmlChunksAndRetries() {
    let scheduler = TestScheduler()
    let port = RoutingTestPort(transport: .direct)
    let controller = ConfigRWController(scheduler: scheduler, port: port)

    var writeDone = false
    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in writeDone = true },
      onError: { code, message in XCTFail("write should not fail: \(code) \(message)") }
    )
    let firstChunk = xmlChunkPayload(canId: nil, totalLength: schemaXml.count, offset: 0, chunk: Array(schemaXml[0..<10]))
    let outOfOrderChunk = xmlChunkPayload(canId: nil, totalLength: schemaXml.count, offset: 20, chunk: Array(schemaXml[20...]))
    let secondChunk = xmlChunkPayload(canId: nil, totalLength: schemaXml.count, offset: 10, chunk: Array(schemaXml[10...]))

    XCTAssertTrue(controller.onPayload(firstChunk))
    let sentAfterFirst = port.frames.count
    XCTAssertTrue(controller.onPayload(firstChunk))
    XCTAssertTrue(controller.onPayload(outOfOrderChunk))
    XCTAssertEqual(sentAfterFirst, port.frames.count)

    scheduler.advance(10_000)
    XCTAssertEqual(sentAfterFirst + 1, port.frames.count)
    XCTAssertTrue(controller.isInFlight)

    XCTAssertTrue(controller.onPayload(secondChunk))
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: configBytes)))
    controller.onRideState(BoardRideState(state: 0, switchState: 0, receivedAtMs: Int64(Date().timeIntervalSince1970 * 1000)))
    XCTAssertTrue(controller.onPayload([UInt8(COMM_SET_CUSTOM_CONFIG)]))
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: patchedBytes)))
    XCTAssertTrue(writeDone)
  }

  func testWriteSchemaTimeoutRetriesOnceThenFails() {
    let scheduler = TestScheduler()
    let port = RoutingTestPort(transport: .direct)
    let controller = ConfigRWController(scheduler: scheduler, port: port)

    var errors: [String] = []
    controller.consumeWrite(
      profileId: "profile-1",
      onSuccess: { _ in XCTFail("write should not succeed") },
      onError: { code, _ in errors.append(code) }
    )
    scheduler.advance(10_000)
    XCTAssertTrue(errors.isEmpty)
    XCTAssertTrue(controller.isInFlight)

    scheduler.advance(10_000)
    XCTAssertEqual([RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT.rawValue], errors)
    XCTAssertFalse(controller.isInFlight)
  }

  func testRepeatReadUsesTheCachedSchemaWhileVersionAndSignatureMatch() {
    let port = RoutingTestPort(transport: .direct)
    let controller = ConfigRWController(port: port)
    fullRead(controller)

    port.frames.removeAll()
    var values: [String: Any?]?
    controller.consumeRead(
      onSuccess: { values = $0 },
      onError: { code, message in XCTFail("read should not fail: \(code) \(message)") }
    )
    XCTAssertEqual(port.frames.map { Int($0[0]) }, [COMM_CUSTOM_APP_DATA, COMM_GET_CUSTOM_CONFIG])
    XCTAssertTrue(controller.onPayload(infoPayload))
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: configBytes)))

    XCTAssertNotNil(values)
    XCTAssertFalse(controller.isInFlight)
  }

  func testCachedSchemaFallsBackToFullXmlReadWhenThePackageSignatureChanged() {
    let port = RoutingTestPort(transport: .direct)
    let controller = ConfigRWController(port: port)
    fullRead(controller)

    port.frames.removeAll()
    var done = false
    controller.consumeRead(
      onSuccess: { _ in done = true },
      onError: { code, message in XCTFail("read should not fail: \(code) \(message)") }
    )
    XCTAssertTrue(controller.onPayload(infoPayload))
    var changed = configPayload(canId: nil, bytes: configBytes)
    changed[2] = 0x99
    XCTAssertTrue(controller.onPayload(changed))
    XCTAssertFalse(done)
    XCTAssertEqual(port.frames.last.map { Int($0[0]) }, COMM_GET_CUSTOM_CONFIG_XML)

    XCTAssertTrue(controller.onPayload(xmlChunkPayload(canId: nil, totalLength: schemaXml.count, offset: 0, chunk: schemaXml)))
    XCTAssertTrue(controller.onPayload(changed))
    XCTAssertTrue(done)
  }

  func testCachedSchemaFallsBackToFullXmlReadWhenInfoNeverAnswered() {
    let port = RoutingTestPort(transport: .direct)
    let controller = ConfigRWController(port: port)
    fullRead(controller)

    port.frames.removeAll()
    var done = false
    controller.consumeRead(
      onSuccess: { _ in done = true },
      onError: { code, message in XCTFail("read should not fail: \(code) \(message)") }
    )
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: configBytes)))
    XCTAssertFalse(done)
    XCTAssertEqual(port.frames.last.map { Int($0[0]) }, COMM_GET_CUSTOM_CONFIG_XML)
  }

  func testCachedSchemaForAnotherBoardIsIgnored() {
    let port = RoutingTestPort(transport: .direct, appBoardId: "board-1")
    let controller = ConfigRWController(port: port)
    fullRead(controller)

    port.frames.removeAll()
    port.appBoardId = "board-2"
    controller.consumeRead(
      onSuccess: { _ in },
      onError: { code, message in XCTFail("read should not fail: \(code) \(message)") }
    )
    XCTAssertEqual(port.frames.map { Int($0[0]) }, [COMM_CUSTOM_APP_DATA, COMM_GET_CUSTOM_CONFIG_XML])
  }

  private func fullRead(_ controller: ConfigRWController) {
    var done = false
    controller.consumeRead(
      onSuccess: { _ in done = true },
      onError: { code, message in XCTFail("read should not fail: \(code) \(message)") }
    )
    XCTAssertTrue(controller.onPayload(infoPayload))
    XCTAssertTrue(controller.onPayload(xmlChunkPayload(canId: nil, totalLength: schemaXml.count, offset: 0, chunk: schemaXml)))
    XCTAssertTrue(controller.onPayload(configPayload(canId: nil, bytes: configBytes)))
    XCTAssertTrue(done)
  }

  private func xmlChunkPayload(canId: Int?, totalLength: Int, offset: Int, chunk: [UInt8]) -> [UInt8] {
    var body: [UInt8] = [UInt8(COMM_GET_CUSTOM_CONFIG_XML), 0]
    body.append(contentsOf: int32Bytes(totalLength))
    body.append(contentsOf: int32Bytes(offset))
    body.append(contentsOf: chunk)
    return canId.map { [UInt8(COMM_FORWARD_CAN), UInt8($0)] + body } ?? body
  }

  private func configPayload(canId: Int?, bytes: [UInt8]) -> [UInt8] {
    var body: [UInt8] = [UInt8(COMM_GET_CUSTOM_CONFIG), 0, 0x12, 0x34, 0x56, 0x78]
    body.append(contentsOf: bytes)
    return canId.map { [UInt8(COMM_FORWARD_CAN), UInt8($0)] + body } ?? body
  }

  private func int32Bytes(_ value: Int) -> [UInt8] {
    [
      UInt8((value >> 24) & 0xff),
      UInt8((value >> 16) & 0xff),
      UInt8((value >> 8) & 0xff),
      UInt8(value & 0xff),
    ]
  }
}

private final class RoutingTestPort: ConfigRWControllerPort {
  let transport: BoardTransport
  var appBoardId: String
  var frames: [[UInt8]] = []

  init(transport: BoardTransport, appBoardId: String = "board-1") {
    self.transport = transport
    self.appBoardId = appBoardId
  }

  func connection() -> ConfigConnectionSnapshot {
    ConfigConnectionSnapshot(
      phase: .connected,
      appBoardId: appBoardId,
      transport: transport,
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
  func sendPayload(_ payload: [UInt8], tag: String?) -> Bool {
    frames.append(payload)
    return true
  }
  func captureDiagnostic(_ name: String, properties: [String: Any?]) {}
  func loadProfile(_ profileId: String) throws -> [String: Any?]? {
    ["boardId": "board-1", "refloatBaseVersion": "3.0.7", "fields": ["kp": 33.0] as [String: Any]]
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
