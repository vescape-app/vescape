import XCTest

@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/sync/SyncWireContractTest.kt
final class SyncWireContractTests: XCTestCase {
  private func loadFixture() throws -> [String: Any] {
    let fixtureURL = URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .appendingPathComponent("shared/sync-batch-contract.json")
    let data = try Data(contentsOf: fixtureURL)
    return try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
  }

  private func assertJsonEquals(_ expected: Any?, _ actual: Any?, path: String = "$") {
    if expected == nil || expected is NSNull {
      XCTAssertTrue(actual == nil || actual is NSNull, "\(path) expected null, got \(String(describing: actual))")
      return
    }
    if let expDict = expected as? [String: Any] {
      guard let actDict = actual as? [String: Any] else {
        return XCTFail("\(path) expected object, got \(String(describing: actual))")
      }
      XCTAssertEqual(expDict.count, actDict.count, "\(path) key count mismatch")
      for (key, value) in expDict {
        XCTAssertTrue(actDict.keys.contains(key), "\(path) missing key \(key)")
        assertJsonEquals(value, actDict[key], path: "\(path).\(key)")
      }
      return
    }
    if let expArray = expected as? [Any] {
      guard let actArray = actual as? [Any] else {
        return XCTFail("\(path) expected array, got \(String(describing: actual))")
      }
      XCTAssertEqual(expArray.count, actArray.count, "\(path) array length mismatch")
      for (idx, item) in expArray.enumerated() {
        assertJsonEquals(item, actArray[idx], path: "\(path)[\(idx)]")
      }
      return
    }
    if let expNum = expected as? NSNumber, let actNum = actual as? NSNumber {
      let expIsBool = CFGetTypeID(expNum) == CFBooleanGetTypeID()
      let actIsBool = CFGetTypeID(actNum) == CFBooleanGetTypeID()
      if expIsBool || actIsBool {
        XCTAssertEqual(expIsBool, actIsBool, "\(path) bool vs number mismatch")
        XCTAssertEqual(expNum.boolValue, actNum.boolValue, "\(path) bool mismatch")
      } else {
        XCTAssertEqual(expNum.doubleValue, actNum.doubleValue, accuracy: 1e-9, "\(path) numeric mismatch")
      }
      return
    }
    XCTAssertEqual(expected as? String, actual as? String, "\(path) value mismatch")
  }

  private let boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"

  private func pendingTables(sendsBase: Bool) throws -> [SyncPendingTable] {
    [
      SyncPendingTable(
        table: .appSettings,
        rows: [SyncPendingRow(cursor: 1, json: try SyncWire.appSetting(.init(key: "units", valueJson: "\"metric\"", updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .boards,
        rows: [SyncPendingRow(cursor: 2, json: try SyncWire.board(.init(id: boardId, name: "Onewheel", bleId: "AA:BB:CC:DD:EE:FF", createdAt: 500, updatedAt: 1000, deletedAt: nil)))]
      ),
      SyncPendingTable(
        table: .boardSettings,
        rows: [SyncPendingRow(cursor: 3, json: try SyncWire.boardSetting(.init(boardId: boardId, key: "topSpeedKmh", valueJson: "42", updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .boardWarnings,
        rows: [SyncPendingRow(cursor: 4, json: try SyncWire.boardWarning(.init(boardId: boardId, kind: "battery-sag", severity: "warning", firstDetectedAt: 800, lastDetectedAt: 1000, payloadJson: #"{"sagMv":300}"#, updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .alerts,
        rows: [SyncPendingRow(cursor: 5, json: try SyncWire.alert(.init(
          boardId: boardId,
          id: "alert-1",
          controlId: "speed",
          threshold: 32.5,
          thresholdMax: nil,
          thresholdKind: "fixed",
          configFieldId: nil,
          thresholdOffset: nil,
          thresholdMaxOffset: nil,
          enabled: true,
          spec: #"{"sound":"chime","beepCount":1}"#,
          repeatEverySeconds: nil,
          createdAt: 900,
          updatedAt: 1000
        )))]
      ),
      SyncPendingTable(
        table: .tuneProfiles,
        rows: [SyncPendingRow(cursor: 6, json: try SyncWire.tuneProfile(.init(id: "tune-1", boardId: boardId, refloatBaseVersion: "6.2", name: "Mellow", icon: "sliders-horizontal", color: "purple", fieldsJson: #"{"a":1}"#, createdAt: 900, updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .places,
        rows: [SyncPendingRow(cursor: 7, json: try SyncWire.place(.init(id: "zone-1", preset: "home", name: "Home", icon: "home", centerLatitudeE7: 521234567, centerLongitudeE7: 210987654, privacyZoneEnabled: true, privacyRadiusMeters: 250, createdAt: 900, updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .favorites,
        rows: [SyncPendingRow(cursor: 8, json: try SyncWire.favorite(.init(id: "favorite-1", boardId: boardId, name: "Coast run", startMs: 60000, endMs: 120000, createdAt: 900, updatedAt: 1000, sampleCount: 118, gpsPointCount: 98, distanceCm: 124611, movingDurationMs: 59600, avgSpeedCentiKmh: 3704, maxSpeedCentiKmh: 4010, batteryUsedWhMilli: 48900)))]
      ),
      SyncPendingTable(
        table: .boardConfigSchemas,
        rows: [SyncPendingRow(cursor: 1, json: try SyncWire.boardConfigSchema(.init(schemaHash: "b5d0e1f2a3c4", rawXml: "<ConfigParams><SerOrder/></ConfigParams>", createdAt: 900)))]
      ),
      SyncPendingTable(
        table: .boardConfigRevisions,
        rows: [SyncPendingRow(cursor: 1, json: try SyncWire.boardConfigRevision(.init(
          uuid: "0e2a7c1b-3d4f-4a5b-8c6d-7e8f9a0b1c2d",
          boardId: boardId,
          refloatVersion: "1.1.2",
          schemaHash: "b5d0e1f2a3c4",
          packageSignature: -1234567890123,
          rawConfig: Data([1, 2, 3, 4]),
          source: "read",
          changesJson: "[]",
          tuneProfileId: "tune-1",
          createdAt: 950
        )))]
      ),
      SyncPendingTable(
        table: .accessories,
        rows: [SyncPendingRow(cursor: 9, json: try SyncWire.accessory(.init(accessoryId: "acc-1", name: "Rear light", firmwareVersion: "1.0.3", protocolVersion: 2, deviceId: "11:22:33:44:55:66", capabilitiesJson: #"["brakeLight","groundClearance"]"#, enrolledAt: 700, lastConnectedAt: 1000, updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .accessoryBrakeLight,
        rows: [SyncPendingRow(cursor: 10, json: try SyncWire.accessoryBrakeLight(.init(accessoryId: "acc-1", capabilityId: "brake-1", sensitivity: 3, parked: "dim", updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .accessoryCapabilitySettings,
        rows: [SyncPendingRow(cursor: 11, json: try SyncWire.accessoryCapabilitySettings(.init(accessoryId: "acc-1", capabilityId: "brake-1", enabled: true, samplingRateHz: 20.5, updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .accessoryGroundClearance,
        rows: [SyncPendingRow(cursor: 12, json: try SyncWire.accessoryGroundClearance(.init(accessoryId: "acc-1", capabilityId: "clearance-1", nearCm: 4.5, farCm: 12.0, direction: "front", strengthPercent: 80, updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .telemetryChunks,
        rows: [SyncPendingRow(cursor: 13, json: try SyncWire.minuteChunk(.telemetryChunks, SyncMinuteChunk(
          boardId: boardId,
          minuteStartMs: 60000,
          codecVersion: 1,
          sampleCount: 3,
          firstAtMs: 60100,
          lastAtMs: 89900,
          payload: Data("VESCAPE".utf8),
          updatedAt: 90000,
          baseUpdatedAt: 80000
        ), sendsBase: sendsBase))]
      ),
      SyncPendingTable(
        table: .rideTrackChunks,
        rows: [SyncPendingRow(cursor: 13, json: try SyncWire.minuteChunk(.rideTrackChunks, SyncMinuteChunk(
          boardId: boardId,
          minuteStartMs: 0,
          codecVersion: 1,
          sampleCount: 3,
          firstAtMs: 57500,
          lastAtMs: 59500,
          payload: Data("TRACK".utf8),
          updatedAt: 90000
        ), sendsBase: sendsBase))]
      ),
      SyncPendingTable(
        table: .rideTrackPoints,
        rows: [SyncPendingRow(cursor: 1, json: try SyncWire.rideTrackPoint(.init(
          boardId: boardId,
          fixAtMs: 60500,
          latitudeE7: 511236615,
          longitudeE7: 170112050,
          accuracyCm: 510,
          gpsSpeedCentiMps: 931,
          bearingCentiDeg: 14890,
          altitudeCm: 16000
        )))]
      ),
      SyncPendingTable(
        table: .telemetryMinuteBuckets,
        rows: [SyncPendingRow(cursor: 14, json: try SyncWire.telemetryMinuteBucket(.init(
          boardId: boardId,
          bucketStartMs: 60000,
          updatedAt: 90000,
          sampleCount: 30,
          firstSampleAtMs: 60100,
          lastSampleAtMs: 89900,
          sumAbsSpeedCentiKmh: 111240,
          movingSpeedSampleCount: 28,
          sumMovingAbsSpeedCentiKmh: 110000,
          maxAbsSpeedCentiKmh: 3708,
          minBatteryVoltageMv: 76500,
          maxMotorCurrentAbsMa: 6900,
          maxBatteryCurrentAbsMa: 2500,
          batteryUsedWhMilli: 12400,
          batteryRegenWhMilli: 900,
          maxDutyAbsPermille: 690,
          firstOdometerCm: 257393,
          lastOdometerCm: 289112,
          gpsPointCount: 25,
          preciseGpsPointCount: 20,
          gpsDistanceCm: 31719,
          maxGpsSpeedCentiMps: 931,
          maxTempMosfetDeciC: 320,
          maxTempMotorDeciC: 280,
          firstLatitudeE7: 511236615,
          firstLongitudeE7: 170112050,
          firstMovingAtMs: 60200,
          lastMovingAtMs: 89800,
          routePreview: "_p~iF~ps|U_ulLnnqC"
        )))]
      ),
      SyncPendingTable(
        table: .telemetryMarkers,
        rows: [
          SyncPendingRow(cursor: 1, json: try SyncWire.telemetryMarker(.init(occurredAtMs: 61000, elapsedRealtimeMs: 60000, type: "gap", boardId: boardId, message: "signal lost", gapMs: 4000))),
          SyncPendingRow(cursor: 2, json: try SyncWire.telemetryMarker(.init(occurredAtMs: 61000, elapsedRealtimeMs: 60000, type: "recording-started", boardId: "", message: nil, gapMs: nil))),
        ]
      ),
      SyncPendingTable(
        table: .diagnosticEvents,
        rows: [SyncPendingRow(cursor: 1, json: try SyncWire.diagnosticEvent(.init(occurredAtMs: 1000, elapsedRealtimeMs: 60000, eventName: "ble_connect", operation: "connect", phase: "start", boardId: boardId, message: nil, propertiesJson: #"{"rssi":-60}"#)))]
      ),
      SyncPendingTable(
        table: .vescFaultOccurrences,
        rows: [SyncPendingRow(cursor: 13, json: try SyncWire.vescFaultOccurrence(.init(id: "fault-1", boardId: boardId, code: 25, occurredAtMs: 900, lastObservedAtMs: 1000, clearedAtMs: nil, dismissed: false, updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .vescFaultCaptures,
        rows: [SyncPendingRow(cursor: 14, json: try SyncWire.vescFaultCapture(.init(occurrenceId: "fault-1", boardId: boardId, startedAtMs: 400, openedAtMs: 900, sampleCount: 2, updatedAt: 1000)))]
      ),
      SyncPendingTable(
        table: .vescFaultCaptureSamples,
        rows: [SyncPendingRow(cursor: 1, json: try SyncWire.vescFaultCaptureSample(.init(
          occurrenceId: "fault-1",
          capturedAtMs: 800,
          speed: 37.08,
          dutyCycle: 0.69,
          erpm: 10181.0,
          batteryVoltage: 78.9,
          batteryCurrent: 25.5,
          motorCurrent: 69.25,
          tempMosfet: 32.5,
          tempMotor: 28.25,
          pitch: 0.4,
          roll: 1.3,
          balancePitch: 0.6,
          adc1: 3.12,
          adc2: 3.18,
          state: 3
        )))]
      ),
      SyncPendingTable(
        table: .deleteActions,
        rows: [
          SyncPendingRow(cursor: 1, json: try SyncWire.deleteAction(.init(target: "accessoryGroundClearance", boardId: "acc-1", entityId: "clearance-removed", scope: nil, startMs: nil, endMs: nil, deletedAt: 1000))),
          SyncPendingRow(cursor: 2, json: try SyncWire.deleteAction(.init(target: "appSetting", boardId: nil, entityId: "setting-removed", scope: nil, startMs: nil, endMs: nil, deletedAt: 1000))),
          SyncPendingRow(cursor: 3, json: try SyncWire.deleteAction(.init(target: "telemetryRange", boardId: nil, entityId: nil, scope: "unowned", startMs: 500000, endMs: 560000, deletedAt: 700000))),
          SyncPendingRow(cursor: 4, json: try SyncWire.deleteAction(.init(target: "telemetryRange", boardId: boardId, entityId: nil, scope: "board", startMs: 500000, endMs: 560000, deletedAt: 700000))),
        ]
      ),
    ]
  }

  private func assertBatchMatches(_ fixture: [String: Any], sendsBase: Bool) throws {
    let built = SyncBatchBuilder.build(pending: try pendingTables(sendsBase: sendsBase))
    guard case .ready(let body, _, _, _, _, _) = built else {
      return XCTFail("Expected ready batch")
    }
    let actualData = try XCTUnwrap(body.data(using: .utf8))
    let actual = try XCTUnwrap(try JSONSerialization.jsonObject(with: actualData) as? [String: Any])

    for table in SyncTable.allCases {
      XCTAssertTrue(actual.keys.contains(table.wire), "actual missing \(table.wire)")
      assertJsonEquals(fixture[table.wire], actual[table.wire], path: "$.\(table.wire)")
    }
    XCTAssertEqual(actual.count, SyncTable.allCases.count)
  }

  func testEncodesAllTablesAndDeleteActionsMatchingSharedFixture() throws {
    try assertBatchMatches(try loadFixture(), sendsBase: true)
  }

  func testServerWithoutChunkBaseReceivesTheBatchOlderAppsSend() throws {
    var fixture = try loadFixture()
    for table in [SyncTable.telemetryChunks, .rideTrackChunks] {
      var rows = try XCTUnwrap(fixture[table.wire] as? [[String: Any]])
      rows[0].removeValue(forKey: "baseUpdatedAt")
      fixture[table.wire] = rows
    }
    try assertBatchMatches(fixture, sendsBase: false)
  }

  func testPushReplyReadsConflictsToleratesUnknownKeysAndRefusesMalformedConflicts() {
    XCTAssertEqual(
      SyncAccepted.parse(#"{"accepted":{"boards":1}}"#),
      SyncPushReply(accepted: [.boards: 1], chunkConflicts: [], chunkBase: false))
    XCTAssertEqual(
      SyncAccepted.parse(
        #"{"accepted":{"telemetryChunks":2},"chunkBase":true,"future":1,"chunkConflicts":{"futureChunks":7,"#
          + #""telemetryChunks":[{"boardId":"b","minuteStartMs":60000,"extra":1}],"rideTrackChunks":[{"boardId":"b","minuteStartMs":0}]}}"#
      ),
      SyncPushReply(
        accepted: [.telemetryChunks: 2],
        chunkConflicts: [
          SyncChunkKey(table: .telemetryChunks, boardId: "b", minuteStartMs: 60000),
          SyncChunkKey(table: .rideTrackChunks, boardId: "b", minuteStartMs: 0),
        ],
        chunkBase: true
      )
    )
    let malformed = [
      "null", "[]", "1", #"{"telemetryChunks":{}}"#, #"{"telemetryChunks":null}"#, #"{"telemetryChunks":[1]}"#,
      #"{"telemetryChunks":[{"boardId":"b"}]}"#, #"{"telemetryChunks":[{"boardId":1,"minuteStartMs":0}]}"#,
      #"{"rideTrackChunks":[{"boardId":"b","minuteStartMs":"0"}]}"#, #"{"rideTrackChunks":[{"boardId":"b","minuteStartMs":0.5}]}"#,
      #"{"rideTrackChunks":[{"boardId":"b","minuteStartMs":true}]}"#,
    ]
    for conflicts in malformed {
      XCTAssertNil(SyncAccepted.parse(#"{"accepted":{},"chunkConflicts":\#(conflicts)}"#), conflicts)
    }
  }

  func testBatchBuilderStopsAtTruncatedParentAndDetectsOversizedRow() {
    let boards = SyncPendingTable(
      table: .boards,
      rows: [
        SyncPendingRow(cursor: 1, json: #"{"id":"b1"}"#),
        SyncPendingRow(cursor: 2, json: #"{"id":"b2","pad":""# + String(repeating: "x", count: 80) + #""}"#),
      ]
    )
    let settings = SyncPendingTable(
      table: .boardSettings,
      rows: [SyncPendingRow(cursor: 3, json: #"{"boardId":"b2","key":"k"}"#)]
    )

    let truncated = SyncBatchBuilder.build(pending: [settings, boards], rowCap: 100, byteCap: 60)
    guard case .ready(_, let counts, let advances, _, _, _) = truncated else {
      return XCTFail("Expected ready")
    }
    XCTAssertEqual(counts, [.boards: 1])
    XCTAssertEqual(advances, [.boards: 1])

    let oversized = SyncBatchBuilder.build(
      pending: [SyncPendingTable(
        table: .boardConfigSchemas,
        rows: [SyncPendingRow(cursor: 7, json: #"{"x":""# + String(repeating: "a", count: 200) + #""}"#)]
      )],
      rowCap: 100,
      byteCap: 100
    )
    guard case .rowTooLarge(let table, let cursor, _) = oversized else {
      return XCTFail("Expected rowTooLarge")
    }
    XCTAssertEqual(table, .boardConfigSchemas)
    XCTAssertEqual(cursor, 7)
  }

  func testPolicyClassifiesHttpStatusesRetryAfterBackoffAndPostDeletion() {
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 200, body: "{}"), .accepted("{}"))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 401, body: ""), .unauthorized(finalAfterDeletion: false))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 401, body: "", accountDeleting: true), .unauthorized(finalAfterDeletion: true))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 403, body: "", accountDeleting: true), .unauthorized(finalAfterDeletion: true))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 403, body: #"{"error":"forbidden"}"#), .invalid(status: 403, error: "forbidden"))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 400, body: #"{"error":"invalid-request"}"#), .invalid(status: 400, error: "invalid-request"))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 409, body: #"{"error":"dependency-conflict"}"#), .transient("http 409"))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 422, body: #"{"error":"unprocessable"}"#), .invalid(status: 422, error: "unprocessable"))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 413, body: #"{"error":"batch-too-large"}"#), .tooLarge)
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 429, body: "", headers: ["Retry-After": "120"]), .rateLimited(retryAfterMs: 120_000))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 429, body: "", headers: ["Retry-After": "0"]), .rateLimited(retryAfterMs: SyncPolicy.backoffStartMs))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 429, body: "", headers: ["Retry-After": "5"]), .rateLimited(retryAfterMs: SyncPolicy.backoffStartMs))
    XCTAssertEqual(SyncPolicy.classifyHttp(status: 503, body: ""), .transient("http 503"))

    XCTAssertEqual(SyncPolicy.nextBackoffMs(0), 30_000)
    XCTAssertEqual(SyncPolicy.nextBackoffMs(30_000), 60_000)
    XCTAssertEqual(SyncPolicy.nextBackoffMs(600_000), 900_000)
    XCTAssertEqual(SyncPolicy.nextBackoffMs(900_000), 900_000)
  }
}
