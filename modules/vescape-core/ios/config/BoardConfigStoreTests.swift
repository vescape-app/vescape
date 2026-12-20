import Foundation
import GRDB
import VescapeCore
import XCTest
@testable import VescapeNative

final class BoardConfigStoreTests: XCTestCase {
  private func parseFixture(_ version: String) throws -> RefloatConfigSchema {
    let root = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
    let data = try Data(
      contentsOf: root.appendingPathComponent("shared/fixtures/refloat-schema/settings-\(version).xml.zlib")
    )
    return try RefloatConfigSchemaParser.parse([UInt8](data))
  }

  private func buildDefaultConfigBytes(
    _ schema: RefloatConfigSchema,
    overlay: RefloatFieldOverlay = .empty
  ) -> [UInt8] {
    let totalSize = schema.fields.map { $0.offset + $0.type.byteSize }.max() ?? 0
    var raw = [UInt8](repeating: 0, count: totalSize)
    for field in schema.fields {
      guard let defaultValue = field.defaultValue?.toBridgeValue() else { continue }
      // intentional-suppression: fixture defaults outside strict bounds remain zero-filled
      guard let encoded = try? RefloatConfigEncoder.encodeFieldBytes(field, defaultValue, overlay: overlay) else {
        continue
      }
      for i in 0..<encoded.count {
        raw[field.offset + i] = encoded[i]
      }
    }
    return raw
  }

  func testStorePlanRevertAndSaveRevertRevision() throws {
    let db = try DatabaseQueue()
    try VescapeDatabase.migrator.migrate(db)
    let store = BoardConfigStore(dbWriter: db)

    let schema = try parseFixture("1.3.0")
    let initialRaw = buildDefaultConfigBytes(schema)
    let initialValues = BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "1.3",
      capturedAtMs: 1_000,
      freshness: .fresh,
      values: RefloatConfigFieldDecoder.decodeFieldMap(schema: schema, rawConfig: initialRaw),
      writeBase: BoardConfigWriteBase(schema: schema, rawConfig: initialRaw, packageSignature: 1234),
      refloatVersion: "1.3.0"
    )
    try store.saveWrite(initialValues, source: .external)

    let editedRaw = try RefloatConfigEncoder.encode(
      schema: schema,
      rawConfig: initialRaw,
      fields: ["kp": 30.0]
    )
    let editedValues = BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "1.3",
      capturedAtMs: 2_000,
      freshness: .fresh,
      values: RefloatConfigFieldDecoder.decodeFieldMap(schema: schema, rawConfig: editedRaw),
      writeBase: BoardConfigWriteBase(schema: schema, rawConfig: editedRaw, packageSignature: 1234),
      refloatVersion: "1.3.0"
    )
    try store.saveWrite(editedValues, source: .app)

    let revisionsBefore = try store.loadRevisions(boardId: "board-1")
    XCTAssertEqual(revisionsBefore.count, 2)
    let initialRevisionId = try XCTUnwrap(revisionsBefore.last?.id)

    let plan = try store.planRevert(boardId: "board-1", current: editedValues, revisionId: initialRevisionId)
    XCTAssertTrue(plan.sameSchema)
    XCTAssertEqual(Set(plan.changes.keys), ["kp"])

    let revertedRaw = try RefloatConfigEncoder.encodeChangeset(
      schema: schema,
      rawConfig: editedRaw,
      changes: plan.changes
    ).rawConfig
    XCTAssertEqual(revertedRaw, initialRaw)

    let revertedValues = BoardConfigValues(
      boardId: "board-1",
      refloatBaseVersion: "1.3",
      capturedAtMs: 3_000,
      freshness: .fresh,
      values: RefloatConfigFieldDecoder.decodeFieldMap(schema: schema, rawConfig: revertedRaw),
      writeBase: BoardConfigWriteBase(schema: schema, rawConfig: revertedRaw, packageSignature: 1234),
      refloatVersion: "1.3.0"
    )
    try store.saveWrite(revertedValues, source: .revert)

    let revisionsAfter = try store.loadRevisions(boardId: "board-1")
    XCTAssertEqual(revisionsAfter.count, 3)
    XCTAssertEqual(revisionsAfter[0].source, .revert)
    XCTAssertEqual(revisionsAfter[0].changes.map(\.fieldId), ["kp"])
  }

  func testHostJSONNumberParsersRemainDistinctFromBooleans() throws {
    let values = try XCTUnwrap(JSONSerialization.jsonObject(with: Data("[0,1,true,2]".utf8)) as? [Any])
    XCTAssertEqual(values.map(AppDataRepository.rideSplitGapMinutes), [1, 1, nil, 2])
    XCTAssertEqual(values.map(AppDataRepository.wearPushRateHz), [1, 1, nil, 2])
    XCTAssertEqual(values.map(AppDataRepository.wearTiltRatePercent), [1, 1, nil, 2])
    XCTAssertEqual(values.map(AppDataRepository.boardMoveStrengthPercent), [10, 10, nil, 10])
    XCTAssertEqual(values.map(WatchMapGauges.percent), [0, nil, nil, nil])
  }
}
