@testable import VescapeCore
import XCTest

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/config/BoardConfigValuesTest.kt
final class BoardConfigValuesTests: XCTestCase {
  func testJSONNumbersRemainDistinctFromBooleans() throws {
    let values = try XCTUnwrap(JSONSerialization.jsonObject(with: Data("[0,1,true,2]".utf8)) as? [Any])
    let config = BoardConfigValues(
      boardId: nil, refloatBaseVersion: nil, capturedAtMs: 0, freshness: .fresh,
      values: ["zero": values[0], "leds.on": values[1], "leds.headlights_on": values[2]],
      writeBase: nil
    )
    XCTAssertEqual(config.number("zero"), 0)
    XCTAssertEqual(config.number("leds.on"), 1)
    XCTAssertNil(config.bool("leds.on"))
    XCTAssertNil(config.number("leds.headlights_on"))
    XCTAssertEqual(config.bool("leds.headlights_on"), true)
    XCTAssertEqual(try config.withFlag(.ledsOn, false)?.number("leds.on"), 0)
    XCTAssertEqual(try config.withFlag(.headlightsOn, false)?.bool("leds.headlights_on"), false)
  }

  func testMutationsPreserveRefloatVersion() throws {
    let config = BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "3.0",
      capturedAtMs: 7,
      freshness: .fresh,
      values: ["leds.on": true, "kp": 12.0],
      writeBase: nil,
      refloatVersion: "Refloat 3.0.7"
    )
    XCTAssertEqual(try config.withFlag(.ledsOn, false)?.refloatVersion, "Refloat 3.0.7")
    XCTAssertEqual(config.demotedToProvisional().refloatVersion, "Refloat 3.0.7")
    XCTAssertEqual(config.withValues(["kp": 15.0]).refloatVersion, "Refloat 3.0.7")
  }

  private func schema(_ fields: [RefloatConfigSchemaField]) -> RefloatConfigSchema {
    RefloatConfigSchema(hash: "hash", fields: fields)
  }

  private func field(
    _ id: String,
    _ type: RefloatConfigValueType,
    offset: Int,
    scale: Double? = nil
  ) -> RefloatConfigSchemaField {
    RefloatConfigSchemaField(id: id, type: type, label: id, unit: nil, min: nil, max: nil, offset: offset, scale: scale)
  }

  func testDecodesEveryFieldKeepingBoolsBool() {
    let schema = schema([
      field("kp", .float32, offset: 0),
      field("fault_moving_fault_disabled", .bool, offset: 4),
      field("tiltback_duty", .uint8, offset: 5),
    ])
    var bytes = [UInt8](repeating: 0, count: 6)
    let kp = Float(4.5).bitPattern
    bytes[0] = UInt8(kp >> 24 & 0xff)
    bytes[1] = UInt8(kp >> 16 & 0xff)
    bytes[2] = UInt8(kp >> 8 & 0xff)
    bytes[3] = UInt8(kp & 0xff)
    bytes[4] = 1
    bytes[5] = 85

    let values = RefloatConfigDecoder.decodeFieldMap(schema: schema, rawConfig: bytes)

    XCTAssertEqual(values["kp"] as? Double, 4.5)
    XCTAssertEqual(values["fault_moving_fault_disabled"] as? Bool, true)
    XCTAssertNil(values["fault_moving_fault_disabled"] as? Double)
    XCTAssertEqual(values["tiltback_duty"] as? Double, 85.0)
  }

  func testTruncatedAndUnparseableFieldsAreMissingNotValues() {
    let schema = schema([
      field("present", .uint8, offset: 0),
      field("truncated", .float32, offset: 1),
      field("unparseable", .float32Scaled, offset: 0),
    ])

    let values = RefloatConfigDecoder.decodeFieldMap(schema: schema, rawConfig: [7])

    XCTAssertEqual(values["present"] as? Double, 7.0)
    XCTAssertNil(values["truncated"])
    XCTAssertNil(values["unparseable"])
  }

  func testNonFiniteDecodeIsMissingNotAValue() {
    let schema = schema([field("nan", .float32, offset: 0)])
    let values = RefloatConfigDecoder.decodeFieldMap(schema: schema, rawConfig: [0x7f, 0xc0, 0x00, 0x00])

    XCTAssertNil(values["nan"])
  }

  func testFreshValuesRetainWriteBase() throws {
    let schema = schema([field("kp", .float32, offset: 0)])
    let values = try RefloatConfigDecoder.decodeBoardConfigValues(
      schema: schema,
      configBytes: RefloatConfigBytes(confInd: 0, packageSignature: 0xdead_beef, config: [0, 0, 0, 0]),
      boardId: "board-1",
      refloatBaseVersion: "3.0",
      capturedAt: 42
    )

    XCTAssertEqual(values.freshness, .fresh)
    XCTAssertEqual(values.writeBase?.packageSignature, 0xdead_beef)
    XCTAssertEqual(values.writeBase?.rawConfig, [0, 0, 0, 0])
    XCTAssertEqual(values.writeBase?.schema.hash, "hash")
  }

  func testProvisionalRoundTripKeepsTypesAndHasNoWriteBase() throws {
    let fresh = BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "3.0",
      capturedAtMs: 7,
      freshness: .fresh,
      values: ["tiltback_duty": 0.8, "fault_moving_fault_disabled": true],
      writeBase: nil
    )

    let restored = try BoardConfigValues.lastKnown(
      boardId: "board-1",
      refloatBaseVersion: "3.0",
      capturedAtMs: 7,
      valuesJson: fresh.valuesJson()
    )

    XCTAssertEqual(restored.freshness, .lastKnown)
    XCTAssertNil(restored.writeBase)
    XCTAssertEqual(restored.number("tiltback_duty"), 0.8)
    XCTAssertEqual(restored.bool("fault_moving_fault_disabled"), true)
    XCTAssertNil(restored.number("fault_moving_fault_disabled"))
  }

  /// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/config/BoardConfigValuesTest.kt `bridgeMapCarriesValuesAndFreshnessButNoWriteBase`
  func testBridgeMapCarriesValuesAndFreshnessButNoWriteBase() {
    let values = BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "3.0",
      capturedAtMs: 7,
      freshness: .fresh,
      values: ["fault_adc1": 0.8, "fault_moving_fault_disabled": true],
      writeBase: BoardConfigWriteBase(
        schema: schema([field("kp", .float32, offset: 0)]),
        rawConfig: [1, 2, 3, 4],
        packageSignature: 0xdead_beef
      )
    )

    let map = values.toBridgeMap()

    XCTAssertEqual(map["boardId"] as? String, "board-1")
    XCTAssertEqual(map["refloatBaseVersion"] as? String, "3.0")
    XCTAssertEqual(map["capturedAtMs"] as? Int64, 7)
    XCTAssertEqual(map["freshness"] as? String, "fresh")
    let decoded = map["values"] as? [String: Any]
    XCTAssertEqual(decoded?["fault_adc1"] as? Double, 0.8)
    XCTAssertEqual(decoded?["fault_moving_fault_disabled"] as? Bool, true)
    XCTAssertNil(map["writeBase"] ?? nil)
    XCTAssertNil(map["rawConfig"] ?? nil)
  }
}
