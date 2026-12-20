@testable import VescapeCore
import Foundation
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/config/ConfigRWFsmTest.kt
final class ConfigRWFsmTests: XCTestCase {
  private let canId = 12
  private let schemaXml = Array(#"<CustomConfiguration><param name="kp" type="float" label="Angle P" unit="deg" min="0" max="50" /></CustomConfiguration>"#.utf8)
  private let configBytes: [UInt8] = {
    let bits = Float(12.5).bitPattern
    return [UInt8((bits >> 24) & 0xff), UInt8((bits >> 16) & 0xff), UInt8((bits >> 8) & 0xff), UInt8(bits & 0xff)]
  }()
  private let packageSignature: UInt32 = 0x1122_3344

  private func buildInfoV1Payload(versionCode: Int = 30) -> [UInt8] {
    [
      UInt8(COMM_FORWARD_CAN), UInt8(canId),
      UInt8(COMM_CUSTOM_APP_DATA), UInt8(REFLOAT_MAGIC), UInt8(REFLOAT_GET_INFO),
      UInt8(versionCode), 1, 0,
    ]
  }

  private func buildXmlChunkPayload(totalLength: Int, offset: Int, chunk: [UInt8]) -> [UInt8] {
    var payload: [UInt8] = [
      UInt8(COMM_FORWARD_CAN), UInt8(canId),
      UInt8(COMM_GET_CUSTOM_CONFIG_XML), 0,
      UInt8((totalLength >> 24) & 0xff), UInt8((totalLength >> 16) & 0xff),
      UInt8((totalLength >> 8) & 0xff), UInt8(totalLength & 0xff),
      UInt8((offset >> 24) & 0xff), UInt8((offset >> 16) & 0xff),
      UInt8((offset >> 8) & 0xff), UInt8(offset & 0xff),
    ]
    payload.append(contentsOf: chunk)
    return payload
  }

  private func buildConfigBytesPayload(_ bytes: [UInt8], signature: UInt32? = nil) -> [UInt8] {
    let sig = signature ?? packageSignature
    var payload: [UInt8] = [
      UInt8(COMM_FORWARD_CAN), UInt8(canId),
      UInt8(COMM_GET_CUSTOM_CONFIG), 0,
      UInt8((sig >> 24) & 0xff), UInt8((sig >> 16) & 0xff),
      UInt8((sig >> 8) & 0xff), UInt8(sig & 0xff),
    ]
    payload.append(contentsOf: bytes)
    return payload
  }

  private func buildSetAckPayload() -> [UInt8] {
    [UInt8(COMM_FORWARD_CAN), UInt8(canId), UInt8(COMM_SET_CUSTOM_CONFIG), 0]
  }

  private func startRead(
    wasPolling: Bool = true,
    cachedSchema: CachedRefloatSchema? = nil,
    fallbackRefloatVersion: String? = nil
  ) -> ConfigRWEvent {
    .startRead(
      opId: "op-1",
      canId: canId,
      transport: .can(canId),
      wasPolling: wasPolling,
      appBoardId: "board-1",
      fwVersion: "FW 6.05",
      refloatBaseVersion: nil,
      cachedSchema: cachedSchema,
      fallbackRefloatVersion: fallbackRefloatVersion
    )
  }

  private func sentCommands(_ effects: [ConfigRWEffect]) -> [Int] {
    effects.compactMap { effect in
      guard case let .sendFrame(payload, _, _, _) = effect, payload.count >= 3 else { return nil }
      return Int(payload[2])
    }
  }

  func testHappyPathReadProducesBoardConfigValuesAndCachedSchema() {
    let (afterStart, startEffects) = ConfigRWFsm.apply(state: .idle, event: startRead())
    XCTAssertEqual(sentCommands(startEffects), [COMM_CUSTOM_APP_DATA, COMM_GET_CUSTOM_CONFIG_XML])

    let (afterInfo, _) = ConfigRWFsm.apply(state: afterStart, event: .infoPayloadReceived(buildInfoV1Payload()))
    let (afterXml, xmlEffects) = ConfigRWFsm.apply(
      state: afterInfo,
      event: .xmlPayloadReceived(buildXmlChunkPayload(totalLength: schemaXml.count, offset: 0, chunk: schemaXml))
    )
    XCTAssertEqual(sentCommands(xmlEffects), [COMM_GET_CUSTOM_CONFIG])

    let (afterConfig, configEffects) = ConfigRWFsm.apply(
      state: afterXml,
      event: .configBytesPayloadReceived(payload: buildConfigBytesPayload(configBytes), capturedAtMs: 12_345)
    )
    guard case .idle = afterConfig else { return XCTFail("expected idle") }
    let complete = configEffects.compactMap { effect -> (BoardConfigValues, Bool, CachedRefloatSchema?)? in
      guard case let .emitReadComplete(values, resume, cached) = effect else { return nil }
      return (values, resume, cached)
    }.first
    XCTAssertNotNil(complete)
    XCTAssertEqual(complete?.0.capturedAtMs, 12_345)
    XCTAssertEqual(complete?.0.refloatBaseVersion, "3.0")
    XCTAssertEqual(complete?.0.refloatVersion, "Float/Refloat 3.0")
    XCTAssertEqual(complete?.0.number("kp") ?? 0, 12.5, accuracy: 0.0001)
    XCTAssertEqual(complete?.1, true)
    XCTAssertNotNil(complete?.2)
  }

  func testReadFallsBackToConnectionRefloatVersionWhenInfoNeverArrives() {
    let (afterStart, _) = ConfigRWFsm.apply(
      state: .idle,
      event: startRead(fallbackRefloatVersion: "Refloat 3.0.7")
    )
    let (afterXml, _) = ConfigRWFsm.apply(
      state: afterStart,
      event: .xmlPayloadReceived(buildXmlChunkPayload(totalLength: schemaXml.count, offset: 0, chunk: schemaXml))
    )
    let (afterConfig, configEffects) = ConfigRWFsm.apply(
      state: afterXml,
      event: .configBytesPayloadReceived(payload: buildConfigBytesPayload(configBytes), capturedAtMs: 555)
    )
    guard case .idle = afterConfig else { return XCTFail("expected idle") }
    let complete = configEffects.compactMap { effect -> (BoardConfigValues, CachedRefloatSchema?)? in
      guard case let .emitReadComplete(values, _, cached) = effect else { return nil }
      return (values, cached)
    }.first
    XCTAssertEqual(complete?.0.refloatVersion, "Refloat 3.0.7")
    XCTAssertEqual(complete?.0.refloatBaseVersion, "3.0.7")
    XCTAssertNil(complete?.1)
  }

  func testCachedSchemaSkipsXmlWhenVersionAndSignatureMatchAndFallsBackWhenInfoMissing() throws {
    let schema = try RefloatConfigSchemaParser.parse(schemaXml)
    let cached = CachedRefloatSchema(
      boardId: "board-1",
      refloatVersion: "Float/Refloat 3.0",
      packageSignature: packageSignature,
      schema: schema
    )

    let (afterStart, startEffects) = ConfigRWFsm.apply(state: .idle, event: startRead(cachedSchema: cached))
    XCTAssertEqual(sentCommands(startEffects), [COMM_CUSTOM_APP_DATA, COMM_GET_CUSTOM_CONFIG])

    let (afterInfo, _) = ConfigRWFsm.apply(state: afterStart, event: .infoPayloadReceived(buildInfoV1Payload()))
    let (afterConfig, configEffects) = ConfigRWFsm.apply(
      state: afterInfo,
      event: .configBytesPayloadReceived(payload: buildConfigBytesPayload(configBytes), capturedAtMs: 777)
    )
    guard case .idle = afterConfig else { return XCTFail("expected idle") }
    XCTAssertTrue(configEffects.contains { if case .emitReadComplete = $0 { return true }; return false })

    let (afterStart2, _) = ConfigRWFsm.apply(state: .idle, event: startRead(cachedSchema: cached, fallbackRefloatVersion: "Float/Refloat 3.0"))
    let (afterConfig2, fallbackEffects) = ConfigRWFsm.apply(
      state: afterStart2,
      event: .configBytesPayloadReceived(payload: buildConfigBytesPayload(configBytes), capturedAtMs: 888)
    )
    guard case .readCollectingXml = afterConfig2 else { return XCTFail("expected XML fallback when GET_INFO did not reply") }
    XCTAssertEqual(sentCommands(fallbackEffects), [COMM_GET_CUSTOM_CONFIG_XML])
  }

  func testWriteWithCachedWriteBaseDemotesWriteBaseOnPostSendFailure() throws {
    let schema = try RefloatConfigSchemaParser.parse(schemaXml)
    let writeBase = BoardConfigWriteBase(schema: schema, rawConfig: configBytes, packageSignature: packageSignature)
    let (afterStart, startEffects) = ConfigRWFsm.apply(
      state: .idle,
      event: .startWrite(
        opId: "op-w1",
        canId: canId,
        transport: .can(canId),
        wasPolling: true,
        intent: .changeset(changes: ["kp": 20.0]),
        appBoardId: "board-1",
        fwVersion: "FW 6.05",
        refloatBaseVersion: "3.0.7",
        refloatVersion: "Refloat 3.0.7",
        writeBase: writeBase,
        startedAtMs: 1_000
      )
    )
    guard case .writeAwaitingSetAck = afterStart else { return XCTFail("expected writeAwaitingSetAck") }
    XCTAssertEqual(sentCommands(startEffects), [COMM_SET_CUSTOM_CONFIG])

    let (afterTimeout, timeoutEffects) = ConfigRWFsm.apply(state: afterStart, event: .timeout(.CONFIG_WRITE_TIMEOUT))
    guard case .idle = afterTimeout else { return XCTFail("expected idle") }
    XCTAssertTrue(timeoutEffects.contains { if case .demoteWriteBase = $0 { return true }; return false })
    let failure = timeoutEffects.compactMap { effect -> (RefloatConfigErrorCode, Bool)? in
      guard case let .emitWriteFailure(code, _, _, _, _, _, demoted) = effect else { return nil }
      return (code, demoted)
    }.first
    XCTAssertEqual(failure?.0, .CONFIG_WRITE_TIMEOUT)
    XCTAssertEqual(failure?.1, true)
  }

  func testWriteFullVerifySucceeds() throws {
    let schema = try RefloatConfigSchemaParser.parse(schemaXml)
    let writeBase = BoardConfigWriteBase(schema: schema, rawConfig: configBytes, packageSignature: packageSignature)
    let expectedBytes = try RefloatConfigEncoder.encode(schema: schema, rawConfig: configBytes, fields: ["kp": 20.0], overlay: .empty)

    let (awaitingAck, _) = ConfigRWFsm.apply(
      state: .idle,
      event: .startWrite(
        opId: "op-w2",
        canId: canId,
        transport: .can(canId),
        wasPolling: true,
        intent: .changeset(changes: ["kp": 20.0], source: .revert),
        appBoardId: "board-1",
        fwVersion: "FW 6.05",
        refloatBaseVersion: "3.0.7",
        refloatVersion: "Refloat 3.0.7",
        writeBase: writeBase,
        startedAtMs: 1_000
      )
    )
    let (verifying, ackEffects) = ConfigRWFsm.apply(state: awaitingAck, event: .setConfigResponseReceived(buildSetAckPayload()))
    guard case .writeVerifying = verifying else { return XCTFail("expected writeVerifying") }
    XCTAssertEqual(sentCommands(ackEffects), [COMM_GET_CUSTOM_CONFIG])

    let (done, doneEffects) = ConfigRWFsm.apply(
      state: verifying,
      event: .configBytesPayloadReceived(payload: buildConfigBytesPayload(expectedBytes), capturedAtMs: 2_000)
    )
    guard case .idle = done else { return XCTFail("expected idle") }
    let completed = doneEffects.compactMap { effect -> (BoardConfigValues, BoardConfigOperationOrigin)? in
      guard case let .emitWriteComplete(values, _, origin, _) = effect else { return nil }
      return (values, origin)
    }.first
    XCTAssertEqual(completed?.0.number("kp") ?? 0, 20.0, accuracy: 0.0001)
    XCTAssertEqual(completed?.1, .vescapeWrite(source: .revert, tuneProfileId: nil))
  }
}
