import XCTest
@testable import VescapeCore

/// @parity /modules/vescape-core/core/kotlin/src/test/kotlin/app/vescape/core/standalone/StandaloneContractsTest.kt
final class StandaloneContractsTests: XCTestCase {
  func testColdStateRoundTripsFullPayloadIncludingPresetAndManualBatteryConfigs() throws {
    let state = sampleColdState()
    let encoded = try StandaloneColdStateCodec.encode(state)
    let decoded = try StandaloneColdStateCodec.decode(encoded)
    XCTAssertEqual(decoded, state)
    XCTAssertEqual(decoded.boards.first?.controllerId, "00112233445566778899aabb")
  }

  func testColdStateIgnoresUnknownFieldsAtRootAndNestedLevels() throws {
    let encoded = try StandaloneColdStateCodec.encode(sampleColdState())
    var root = try XCTUnwrap(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
    root["futureRootField"] = "ignored"
    var settings = try XCTUnwrap(root["settings"] as? [String: Any])
    settings["futureSetting"] = 123
    var units = try XCTUnwrap(settings["units"] as? [String: Any])
    units["futureUnit"] = "knots"
    settings["units"] = units
    root["settings"] = settings
    var boards = try XCTUnwrap(root["boards"] as? [[String: Any]])
    boards[0]["futureBoardField"] = true
    var linkIdentity = try XCTUnwrap(boards[0]["linkIdentity"] as? [String: Any])
    linkIdentity["futureLinkField"] = "x"
    boards[0]["linkIdentity"] = linkIdentity
    var batteryConfig = try XCTUnwrap(boards[0]["batteryConfig"] as? [String: Any])
    batteryConfig["futureBatteryField"] = 42
    boards[0]["batteryConfig"] = batteryConfig
    var lastBattery = try XCTUnwrap(boards[0]["lastBattery"] as? [String: Any])
    lastBattery["futureBat"] = 9
    boards[0]["lastBattery"] = lastBattery
    var rules = try XCTUnwrap(boards[0]["alertRules"] as? [[String: Any]])
    rules[0]["futureRule"] = "abc"
    boards[0]["alertRules"] = rules
    root["boards"] = boards

    let mutated = try JSONSerialization.data(withJSONObject: root)
    XCTAssertEqual(try StandaloneColdStateCodec.decode(mutated), sampleColdState())
  }

  func testColdStateRejectsUnsupportedMinReaderVersion() throws {
    let encoded = try StandaloneColdStateCodec.encode(sampleColdState())
    var root = try XCTUnwrap(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
    root["schemaVersion"] = 2
    root["minReaderVersion"] = standaloneReaderVersion + 1
    let mutated = try JSONSerialization.data(withJSONObject: root)

    XCTAssertThrowsError(try StandaloneColdStateCodec.decode(mutated)) { error in
      XCTAssertEqual(
        error as? StandaloneWireError,
        .unsupportedVersion(minReaderVersion: standaloneReaderVersion + 1, supportedVersion: standaloneReaderVersion)
      )
    }
  }

  func testColdStateSoftCapDropsUnselectedBoardsWithoutTruncatingRules() throws {
    let selectedRules = (0..<12).map { i in
      StandaloneAlertRule(
        id: "sel-rule-\(i)",
        controlId: "speed",
        threshold: 20.0 + Double(i),
        thresholdMax: 25.0 + Double(i),
        spec: "geiger:soft",
        repeatEverySeconds: 5
      )
    }
    let extraBoards = (1...6).map { idx in
      StandaloneBoard(
        id: "extra-\(idx)",
        name: "Board \(idx)",
        bleId: "AA:BB:CC:DD:EE:0\(idx)",
        transport: .direct,
        linkIdentity: LinkIdentity(
          linkVersion: LinkIdentity.currentLinkVersion,
          hasBms: true,
          firmware: "6.05",
          refloatVersion: "Refloat 1.2.0",
          refloatBaseVersion: "1.2.0",
          controllerId: "ctrl-\(idx)"
        ),
        alertRules: selectedRules.map {
          StandaloneAlertRule(
            id: "extra-\(idx)-\($0.id)",
            controlId: $0.controlId,
            threshold: $0.threshold,
            thresholdMax: $0.thresholdMax,
            spec: $0.spec,
            repeatEverySeconds: $0.repeatEverySeconds
          )
        }
      )
    }
    let selectedBoard = StandaloneBoard(
      id: "selected",
      name: "Selected",
      bleId: "11:22:33:44:55:66",
      transport: .can(7),
      linkIdentity: LinkIdentity(
        linkVersion: LinkIdentity.currentLinkVersion,
        hasBms: false,
        firmware: "6.05",
        refloatVersion: "Refloat 1.2.0",
        refloatBaseVersion: "1.2.0",
        controllerId: "ctrl-selected"
      ),
      alertRules: selectedRules
    )
    let state = StandaloneColdState(
      revision: 9,
      generatedAtMs: 1_700_000_000_000,
      selectedBoardId: "selected",
      settings: StandaloneSettings(),
      boards: [selectedBoard] + extraBoards
    )
    let selectedOnlySize = try StandaloneColdStateCodec.encode(
      StandaloneColdState(
        revision: state.revision,
        generatedAtMs: state.generatedAtMs,
        selectedBoardId: state.selectedBoardId,
        settings: state.settings,
        boards: [selectedBoard]
      )
    ).count
    let cap = selectedOnlySize + 100
    let fitted = try StandaloneColdStateCodec.encodeFittingCap(state, maxBytes: cap)

    XCTAssertFalse(fitted.exceedsCap)
    XCTAssertLessThanOrEqual(fitted.bytes.count, cap)
    XCTAssertFalse(fitted.droppedBoardIds.isEmpty)
    XCTAssertFalse(fitted.droppedBoardIds.contains("selected"))
    let decoded = try StandaloneColdStateCodec.decode(fitted.bytes)
    XCTAssertEqual(decoded.boards.first(where: { $0.id == "selected" })?.alertRules, selectedRules)
  }

  func testColdStateSoftCapNeverTruncatesSelectedBoardRulesEvenIfOverCap() throws {
    let single = sampleColdState()
    let state = StandaloneColdState(
      revision: single.revision,
      generatedAtMs: single.generatedAtMs,
      selectedBoardId: single.selectedBoardId,
      settings: single.settings,
      boards: [single.boards[0]]
    )
    let fitted = try StandaloneColdStateCodec.encodeFittingCap(state, maxBytes: 64)

    XCTAssertTrue(fitted.exceedsCap)
    XCTAssertTrue(fitted.droppedBoardIds.isEmpty)
    XCTAssertEqual(try StandaloneColdStateCodec.decode(fitted.bytes).boards.first?.alertRules, state.boards.first?.alertRules)
  }

  func testRideBatchRoundTripsAndIgnoresUnknownFields() throws {
    let batch = try sampleRideBatch(clockOffsetMs: 15_000)
    let encoded = try StandaloneRideBatchCodec.encode(batch)
    XCTAssertEqual(try StandaloneRideBatchCodec.decode(encoded), batch)

    var root = try XCTUnwrap(try JSONSerialization.jsonObject(with: encoded) as? [String: Any])
    root["futureField"] = "ok"
    var markers = try XCTUnwrap(root["markers"] as? [[String: Any]])
    markers[0]["futureMarkerField"] = 1
    root["markers"] = markers
    var faults = try XCTUnwrap(root["faultOccurrences"] as? [[String: Any]])
    faults[0]["futureFaultField"] = true
    root["faultOccurrences"] = faults
    var captures = try XCTUnwrap(root["faultCaptures"] as? [[String: Any]])
    captures[0]["futureCaptureField"] = "v"
    root["faultCaptures"] = captures
    var warnings = try XCTUnwrap(root["boardWarnings"] as? [[String: Any]])
    warnings[0]["futureWarningField"] = 2
    root["boardWarnings"] = warnings

    let mutated = try JSONSerialization.data(withJSONObject: root)
    XCTAssertEqual(try StandaloneRideBatchCodec.decode(mutated), batch)
  }

  func testRideBatchNormalizeClockOffsetShiftsEveryTimestampAndRegroupsAcrossMinuteBoundary() throws {
    let minute0: Int64 = 1_700_000_040_000
    let minute0Start = floorMinuteStartMs(minute0)
    let offsetMs: Int64 = 30_000
    let tSample1 = TelemetrySample(
      capturedAtMs: minute0Start + 10_000,
      elapsedRealtimeMs: 100,
      canId: nil,
      flags: Int32(TELEMETRY_FLAG_KEYFRAME),
      values: (0..<TELEMETRY_CHUNK_VALUE_COLUMNS).map { $0 == 0 ? 2500 : nil }
    )
    let tSample2 = TelemetrySample(
      capturedAtMs: minute0Start + 45_000,
      elapsedRealtimeMs: 35_100,
      canId: 2,
      flags: 0,
      values: (0..<TELEMETRY_CHUNK_VALUE_COLUMNS).map { $0 == 0 ? 2600 : nil }
    )
    let fix1 = RideTrackFix(fixAtMs: minute0Start + 15_000, latitudeE7: 520_000_000, longitudeE7: 210_000_000, accuracyCm: 500, gpsSpeedCentiMps: 400, bearingCentiDeg: 9000, altitudeCm: 12_000)
    let fix2 = RideTrackFix(fixAtMs: minute0Start + 50_000, latitudeE7: 520_001_000, longitudeE7: 210_001_000, accuracyCm: 500, gpsSpeedCentiMps: 410, bearingCentiDeg: 9100, altitudeCm: 12_100)

    let batch = StandaloneRideBatch(
      batchId: "batch-1",
      boardId: "board-1",
      controllerId: "ctrl-1",
      clockOffsetMs: offsetMs,
      telemetryChunks: [
        StandaloneMinuteChunk(minuteStartMs: minute0Start, codecVersion: TelemetryChunkCodec.version, payload: try TelemetryChunkCodec.encode([tSample1, tSample2])),
      ],
      rideTrackChunks: [
        StandaloneMinuteChunk(minuteStartMs: minute0Start, codecVersion: RideTrackChunkCodec.version, payload: try RideTrackChunkCodec.encode([fix1, fix2])),
      ],
      markers: [StandaloneRideMarker(occurredAtMs: minute0Start + 5_000, elapsedRealtimeMs: 50, type: "recording_start", message: "go", gapMs: nil)],
      faultOccurrences: [
        VescFaultOccurrence(id: "f-1", boardId: "board-1", code: 4, occurredAtMs: minute0Start + 20_000, lastObservedAtMs: minute0Start + 22_000, clearedAtMs: minute0Start + 25_000, dismissed: false),
        VescFaultOccurrence(id: "f-2", boardId: "board-1", code: 7, occurredAtMs: minute0Start + 40_000, lastObservedAtMs: minute0Start + 41_000, clearedAtMs: nil, dismissed: false),
      ],
      faultCaptures: [
        StandaloneFaultCapture(
          capture: VescFaultCapture(occurrenceId: "f-1", boardId: "board-1", startedAtMs: minute0Start + 15_000, openedAtMs: minute0Start + 20_000, sampleCount: 1),
          samples: [
            VescFaultCaptureSample(
              capturedAtMs: minute0Start + 19_000,
              speed: 18.5,
              dutyCycle: 0.6,
              erpm: 1200.0,
              batteryVoltage: 78.2,
              batteryCurrent: 12.0,
              motorCurrent: 20.0,
              tempMosfet: 35.0,
              tempMotor: 42.0,
              pitch: 1.2,
              roll: -0.3,
              balancePitch: 0.5,
              adc1: 3.1,
              adc2: 3.0,
              state: 2
            ),
          ]
        ),
      ],
      boardWarnings: [
        StandaloneBoardWarning(
          kind: BoardWarningKind.cellSpread.rawValue,
          severity: .warn,
          firstDetectedAtMs: minute0Start + 12_000,
          lastDetectedAtMs: minute0Start + 38_000,
          payloadJson: #"{"balancing":false,"charging":false,"peakSpread":0.25,"worstGroup":3}"#
        ),
      ],
      lastBattery: StandaloneLastBattery(percent: 74.5, voltage: 77.4, at: minute0Start + 52_000),
      lastOdometer: StandaloneLastOdometer(meters: 12_345.0, at: minute0Start + 53_000)
    )

    let normalized = try batch.normalizeClockOffset()
    XCTAssertEqual(normalized.clockOffsetMs, 0)

    XCTAssertEqual(normalized.telemetryChunks.count, 2)
    XCTAssertEqual(normalized.telemetryChunks[0].minuteStartMs, minute0Start)
    XCTAssertEqual(normalized.telemetryChunks[1].minuteStartMs, minute0Start + 60_000)
    XCTAssertEqual(try TelemetryChunkCodec.decode(normalized.telemetryChunks[0].payload).map(\.capturedAtMs), [minute0Start + 40_000])
    XCTAssertEqual(try TelemetryChunkCodec.decode(normalized.telemetryChunks[1].payload).map(\.capturedAtMs), [minute0Start + 75_000])

    XCTAssertEqual(normalized.rideTrackChunks.count, 2)
    XCTAssertEqual(normalized.rideTrackChunks[0].minuteStartMs, minute0Start)
    XCTAssertEqual(normalized.rideTrackChunks[1].minuteStartMs, minute0Start + 60_000)
    XCTAssertEqual(try RideTrackChunkCodec.decode(normalized.rideTrackChunks[0].payload).map(\.fixAtMs), [minute0Start + 45_000])
    XCTAssertEqual(try RideTrackChunkCodec.decode(normalized.rideTrackChunks[1].payload).map(\.fixAtMs), [minute0Start + 80_000])

    XCTAssertEqual(normalized.markers[0].occurredAtMs, minute0Start + 35_000)
    XCTAssertEqual(normalized.faultOccurrences[0].occurredAtMs, minute0Start + 50_000)
    XCTAssertEqual(normalized.faultOccurrences[0].lastObservedAtMs, minute0Start + 52_000)
    XCTAssertEqual(normalized.faultOccurrences[0].clearedAtMs, minute0Start + 55_000)
    XCTAssertNil(normalized.faultOccurrences[1].clearedAtMs)
    XCTAssertEqual(normalized.faultCaptures[0].capture.startedAtMs, minute0Start + 45_000)
    XCTAssertEqual(normalized.faultCaptures[0].capture.openedAtMs, minute0Start + 50_000)
    XCTAssertEqual(normalized.faultCaptures[0].samples[0].capturedAtMs, minute0Start + 49_000)
    XCTAssertEqual(normalized.boardWarnings[0].firstDetectedAtMs, minute0Start + 42_000)
    XCTAssertEqual(normalized.boardWarnings[0].lastDetectedAtMs, minute0Start + 68_000)
    XCTAssertEqual(normalized.lastBattery?.at, minute0Start + 82_000)
    XCTAssertEqual(normalized.lastOdometer?.at, minute0Start + 83_000)

    XCTAssertEqual(try normalized.normalizeClockOffset(), normalized)
  }

  func testAdjacentBatchesCutOnPhoneMinuteStartMsNormalizeIntoDisjointMinutesAndMergeWithoutSeamDrops() throws {
    let phoneMinute0 = floorMinuteStartMs(1_700_000_040_000)
    let phoneMinute1 = phoneMinute0 + standaloneMinuteBucketMs
    let offsetMs: Int64 = 30_000

    let rawFixes = [
      RideTrackFix(fixAtMs: phoneMinute0 + 28_000, latitudeE7: 520_000_000, longitudeE7: 210_000_000, accuracyCm: 400, gpsSpeedCentiMps: 400, bearingCentiDeg: 9000, altitudeCm: 12_000),
      RideTrackFix(fixAtMs: phoneMinute0 + 29_000, latitudeE7: 520_000_500, longitudeE7: 210_000_500, accuracyCm: 400, gpsSpeedCentiMps: 405, bearingCentiDeg: 9010, altitudeCm: 12_010),
      RideTrackFix(fixAtMs: phoneMinute0 + 30_000, latitudeE7: 520_001_000, longitudeE7: 210_001_000, accuracyCm: 400, gpsSpeedCentiMps: 410, bearingCentiDeg: 9020, altitudeCm: 12_020),
      RideTrackFix(fixAtMs: phoneMinute0 + 31_000, latitudeE7: 520_001_500, longitudeE7: 210_001_500, accuracyCm: 400, gpsSpeedCentiMps: 415, bearingCentiDeg: 9030, altitudeCm: 12_030),
    ]
    let byPhoneMinute = Dictionary(grouping: rawFixes) { phoneMinuteStartMs(watchMs: $0.fixAtMs, clockOffsetMs: offsetMs) }
    XCTAssertEqual(Set(byPhoneMinute.keys), Set([phoneMinute0, phoneMinute1]))

    let fixes0 = try XCTUnwrap(byPhoneMinute[phoneMinute0])
    let fixes1 = try XCTUnwrap(byPhoneMinute[phoneMinute1])
    let batch1 = try StandaloneRideBatch(
      batchId: "batch-min-0",
      boardId: "board-1",
      clockOffsetMs: offsetMs,
      rideTrackChunks: [
        StandaloneMinuteChunk(
          minuteStartMs: floorMinuteStartMs(fixes0[0].fixAtMs),
          codecVersion: RideTrackChunkCodec.version,
          payload: try RideTrackChunkCodec.encode(fixes0)
        ),
      ]
    ).normalizeClockOffset()
    let batch2 = try StandaloneRideBatch(
      batchId: "batch-min-1",
      boardId: "board-1",
      clockOffsetMs: offsetMs,
      rideTrackChunks: [
        StandaloneMinuteChunk(
          minuteStartMs: floorMinuteStartMs(fixes1[0].fixAtMs),
          codecVersion: RideTrackChunkCodec.version,
          payload: try RideTrackChunkCodec.encode(fixes1)
        ),
      ]
    ).normalizeClockOffset()

    let minutes1 = Set(batch1.rideTrackChunks.map(\.minuteStartMs))
    let minutes2 = Set(batch2.rideTrackChunks.map(\.minuteStartMs))
    XCTAssertEqual(minutes1, Set([phoneMinute0]))
    XCTAssertEqual(minutes2, Set([phoneMinute1]))
    XCTAssertTrue(minutes1.isDisjoint(with: minutes2))

    var storedByMinute: [Int64: [RideTrackFix]] = [:]
    for batch in [batch1, batch2] {
      for chunk in batch.rideTrackChunks {
        let incoming = try RideTrackChunkCodec.decode(chunk.payload)
        storedByMinute[chunk.minuteStartMs] = mergeRideTrackFixes(
          stored: storedByMinute[chunk.minuteStartMs] ?? [],
          incoming: incoming
        )
      }
    }

    let mergedTimes = storedByMinute.keys.sorted().flatMap { storedByMinute[$0] ?? [] }.map(\.fixAtMs)
    XCTAssertEqual(
      mergedTimes,
      [phoneMinute0 + 58_000, phoneMinute0 + 59_000, phoneMinute1, phoneMinute1 + 1_000]
    )
  }

  func testMessagesRoundTripIgnoreUnknownKeysAndEnforceMinReaderVersion() throws {
    for status in BatchAckStatus.allCases {
      let ack = BatchAck(batchId: "b-\(status.rawValue)", status: status, reason: status == .blocked ? "corrupt" : nil)
      let decoded = try StandaloneMessageCodec.decodeBatchAck(try withExtraKey(StandaloneMessageCodec.encodeBatchAck(ack)))
      XCTAssertEqual(decoded, ack)
    }

    for state in WatchSessionState.allCases {
      let session = WatchSessionStatus(
        sessionId: "s-1",
        boardId: "board-1",
        state: state,
        recording: state == .connected,
        sinceMs: 1_700_000_000_000,
        updatedAtMs: 1_700_000_030_000
      )
      XCTAssertEqual(
        try StandaloneMessageCodec.decodeWatchSessionStatus(try withExtraKey(StandaloneMessageCodec.encodeWatchSessionStatus(session))),
        session
      )
    }

    let yieldReq = YieldRequest(requestId: "req-1", sessionId: "s-1", boardId: "board-1")
    XCTAssertEqual(
      try StandaloneMessageCodec.decodeYieldRequest(try withExtraKey(StandaloneMessageCodec.encodeYieldRequest(yieldReq))),
      yieldReq
    )

    for intent in StandaloneRecordingIntent.allCases {
      let reply = YieldedReply(
        requestId: "req-1",
        recordingIntent: intent,
        recordingStartedAtMs: intent == .continue ? 1_700_000_001_000 : nil,
        openFault: VescFaultOccurrence(id: "f-open", boardId: "board-1", code: 5, occurredAtMs: 1_700_000_010_000, lastObservedAtMs: 1_700_000_012_000, clearedAtMs: nil, dismissed: false),
        lastBattery: StandaloneLastBattery(percent: 62.5, voltage: 76.1, at: 1_700_000_015_000),
        lastOdometer: StandaloneLastOdometer(meters: 9_800.0, at: 1_700_000_016_000),
        watchClockMs: 1_700_000_017_000,
        finalBatchId: "final-batch-1",
        clockOffsetMs: intent == .continue ? 30_000 : nil
      )
      XCTAssertEqual(
        try StandaloneMessageCodec.decodeYieldedReply(try withExtraKey(StandaloneMessageCodec.encodeYieldedReply(reply))),
        reply
      )
    }

    var legacyReplyObj = try XCTUnwrap(
      try JSONSerialization.jsonObject(
        with: try StandaloneMessageCodec.encodeYieldedReply(
          YieldedReply(
            requestId: "req-legacy",
            recordingIntent: .default,
            watchClockMs: 1_700_000_017_000,
            clockOffsetMs: 12_000
          )
        )
      ) as? [String: Any]
    )
    legacyReplyObj.removeValue(forKey: "clockOffsetMs")
    let legacyReplyBytes = try JSONSerialization.data(withJSONObject: legacyReplyObj)
    XCTAssertNil(try StandaloneMessageCodec.decodeYieldedReply(legacyReplyBytes).clockOffsetMs)

    let replyToNormalize = YieldedReply(
      requestId: "req-norm",
      recordingIntent: .continue,
      recordingStartedAtMs: 1_700_000_001_000,
      openFault: VescFaultOccurrence(id: "f-open", boardId: "board-1", code: 5, occurredAtMs: 1_700_000_010_000, lastObservedAtMs: 1_700_000_012_000, clearedAtMs: 1_700_000_014_000, dismissed: false),
      lastBattery: StandaloneLastBattery(percent: 62.5, voltage: 76.1, at: 1_700_000_015_000),
      lastOdometer: StandaloneLastOdometer(meters: 9_800.0, at: 1_700_000_016_000),
      watchClockMs: 1_700_000_017_000,
      finalBatchId: "final-batch-1",
      clockOffsetMs: 30_000
    )
    let normalizedReply = replyToNormalize.normalizeClockOffset()
    XCTAssertEqual(normalizedReply.clockOffsetMs, 0)
    XCTAssertEqual(normalizedReply.watchClockMs, 1_700_000_017_000)
    XCTAssertEqual(normalizedReply.recordingStartedAtMs, 1_700_000_031_000)
    XCTAssertEqual(normalizedReply.openFault?.occurredAtMs, 1_700_000_040_000)
    XCTAssertEqual(normalizedReply.openFault?.lastObservedAtMs, 1_700_000_042_000)
    XCTAssertEqual(normalizedReply.openFault?.clearedAtMs, 1_700_000_044_000)
    XCTAssertEqual(normalizedReply.lastBattery?.at, 1_700_000_045_000)
    XCTAssertEqual(normalizedReply.lastOdometer?.at, 1_700_000_046_000)
    XCTAssertEqual(normalizedReply.normalizeClockOffset(), normalizedReply)

    let withoutOffset = YieldedReply(
      requestId: "req-no-offset",
      recordingIntent: .continue,
      recordingStartedAtMs: 1_700_000_001_000,
      watchClockMs: 1_700_000_017_000,
      clockOffsetMs: nil
    ).normalizeClockOffset()
    XCTAssertEqual(withoutOffset.clockOffsetMs, 0)
    XCTAssertEqual(withoutOffset.recordingStartedAtMs, 1_700_000_001_000)

    let complete = TakeoverComplete(requestId: "req-1", sessionId: "s-1", boardId: "board-1", success: true, reason: nil)
    XCTAssertEqual(
      try StandaloneMessageCodec.decodeTakeoverComplete(try withExtraKey(StandaloneMessageCodec.encodeTakeoverComplete(complete))),
      complete
    )

    let ping = ClockPing(watchSentAtMs: 1_700_000_100_000)
    XCTAssertEqual(
      try StandaloneMessageCodec.decodeClockPing(try withExtraKey(StandaloneMessageCodec.encodeClockPing(ping))),
      ping
    )

    let pong = ClockPong(watchSentAtMs: 1_700_000_100_000, phoneAtMs: 1_700_000_105_250)
    XCTAssertEqual(
      try StandaloneMessageCodec.decodeClockPong(try withExtraKey(StandaloneMessageCodec.encodeClockPong(pong))),
      pong
    )

    var futureObj = try XCTUnwrap(try JSONSerialization.jsonObject(with: try StandaloneMessageCodec.encodeClockPong(pong)) as? [String: Any])
    futureObj["minReaderVersion"] = standaloneReaderVersion + 1
    let futureBytes = try JSONSerialization.data(withJSONObject: futureObj)
    XCTAssertThrowsError(try StandaloneMessageCodec.decodeClockPong(futureBytes)) { error in
      XCTAssertEqual(
        error as? StandaloneWireError,
        .unsupportedVersion(minReaderVersion: standaloneReaderVersion + 1, supportedVersion: standaloneReaderVersion)
      )
    }
  }

  func testComputeClockOffsetMsComputesPhoneMinusWatchMidpoint() {
    XCTAssertEqual(computeClockOffsetMs(watchSentAtMs: 1_000, watchReceivedAtMs: 1_200, phoneAtMs: 6_100), 5_000)
    XCTAssertEqual(computeClockOffsetMs(watchSentAtMs: 10_000, watchReceivedAtMs: 10_100, phoneAtMs: 7_550), -2_500)
    XCTAssertEqual(computeClockOffsetMs(watchSentAtMs: 1_700_000_000_000, watchReceivedAtMs: 1_700_000_000_040, phoneAtMs: 1_700_000_000_020), 0)
  }

  func testResolveFixedAlertRulesResolvesConfigRelativeRulesAndDropsUnresolvedOrDisabled() {
    let fixed = AlertRule(boardId: "b1", id: "r1", controlId: "speed", threshold: 30.0, thresholdMax: nil, enabled: true, spec: "beep:1", createdAt: 0)
    let disabled = AlertRule(boardId: "b1", id: "r2", controlId: "speed", threshold: 25.0, thresholdMax: nil, enabled: false, spec: "beep:1", createdAt: 0)
    let dutyRelative = AlertRule(
      boardId: "b1",
      id: "r3",
      controlId: "duty",
      threshold: 80.0,
      thresholdMax: 85.0,
      thresholdKind: "config-relative",
      configFieldId: "tiltback_duty",
      thresholdOffset: -5.0,
      thresholdMaxOffset: 0.0,
      enabled: true,
      spec: "geiger:soft",
      createdAt: 0
    )
    let motorRelative = AlertRule(
      boardId: "b1",
      id: "r4",
      controlId: "motor-temp",
      threshold: 70.0,
      thresholdMax: nil,
      thresholdKind: "config-relative",
      configFieldId: "l_temp_motor_start",
      thresholdOffset: -10.0,
      thresholdMaxOffset: nil,
      enabled: true,
      spec: "beep:2",
      createdAt: 0
    )

    let resolvedWithConfigs = resolveFixedAlertRules(
      [fixed, disabled, dutyRelative, motorRelative],
      refloatConfigValues: ["tiltback_duty": 0.82],
      motorConfigValues: ["l_temp_motor_start": 85.0]
    )
    XCTAssertEqual(resolvedWithConfigs.map(\.id), ["r1", "r3", "r4"])
    XCTAssertEqual(resolvedWithConfigs[1].threshold, 77.0, accuracy: 1e-6)
    XCTAssertEqual(resolvedWithConfigs[1].thresholdMax ?? -1, 82.0, accuracy: 1e-6)
    XCTAssertEqual(resolvedWithConfigs[1].thresholdKind, "fixed")
    XCTAssertNil(resolvedWithConfigs[1].configFieldId)
    XCTAssertEqual(resolvedWithConfigs[2].threshold, 75.0, accuracy: 1e-6)

    let resolvedWithoutConfigs = resolveFixedAlertRules(
      [fixed, dutyRelative, motorRelative],
      refloatConfigValues: [:],
      motorConfigValues: [:]
    )
    XCTAssertEqual(resolvedWithoutConfigs.map(\.id), ["r1"])
    XCTAssertNotNil(resolveFixedAlertRule(fixed, refloatConfigValues: [:], motorConfigValues: [:]))
  }

  private func withExtraKey(_ data: Data) throws -> Data {
    var obj = try XCTUnwrap(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    obj["unknownExtra"] = [1, "two"]
    return try JSONSerialization.data(withJSONObject: obj)
  }

  private func sampleColdState() -> StandaloneColdState {
    StandaloneColdState(
      revision: 42,
      generatedAtMs: 1_700_000_000_000,
      selectedBoardId: "board-1",
      settings: StandaloneSettings(
        units: StandaloneUnits(distance: "mi", temperature: "fahrenheit", timeFormat: "12h"),
        pollRateHz: 10,
        autoRecording: false,
        socEstimateWindowSeconds: 30,
        movingSpeedThresholdKmh: 4.5,
        vescFaultCollectionEnabled: true,
        boardWarningsEnabled: false
      ),
      boards: [
        StandaloneBoard(
          id: "board-1",
          name: "Floatwheel",
          bleId: "AA:BB:CC:DD:EE:FF",
          transport: .direct,
          linkIdentity: LinkIdentity(
            linkVersion: LinkIdentity.currentLinkVersion,
            hasBms: true,
            firmware: "6.05",
            refloatVersion: "Refloat 1.2.3",
            refloatBaseVersion: "1.2.3",
            controllerId: "00112233445566778899aabb"
          ),
          batteryConfig: .preset(cellPresetId: "molicel-p42a", seriesCount: 20, parallelCount: 2),
          lastBattery: StandaloneLastBattery(percent: 84.5, voltage: 80.2, at: 1_700_000_000_000),
          alertRules: [
            StandaloneAlertRule(id: "r-speed", controlId: "speed", threshold: 32.0, thresholdMax: 38.0, spec: "geiger:soft", repeatEverySeconds: nil),
            StandaloneAlertRule(id: "r-bat", controlId: "battery", threshold: 20.0, thresholdMax: nil, spec: "beep:2", repeatEverySeconds: 30),
          ]
        ),
        StandaloneBoard(
          id: "board-2",
          name: "PintV",
          bleId: nil,
          transport: .can(12),
          linkIdentity: LinkIdentity(
            linkVersion: LinkIdentity.currentLinkVersion,
            hasBms: false,
            firmware: "6.02",
            refloatVersion: "Refloat 1.1.0",
            refloatBaseVersion: "1.1.0",
            controllerId: nil
          ),
          batteryConfig: .manual(minVoltage: 45.0, maxVoltage: 63.0),
          lastBattery: nil,
          alertRules: []
        ),
      ]
    )
  }

  private func sampleRideBatch(clockOffsetMs: Int64) throws -> StandaloneRideBatch {
    let minuteStart: Int64 = 1_700_000_040_000
    let sample = TelemetrySample(
      capturedAtMs: minuteStart + 1_000,
      elapsedRealtimeMs: 1_000,
      canId: nil,
      flags: Int32(TELEMETRY_FLAG_KEYFRAME),
      values: (0..<TELEMETRY_CHUNK_VALUE_COLUMNS).map { $0 == 0 ? 2000 : nil }
    )
    let fix = RideTrackFix(fixAtMs: minuteStart + 2_000, latitudeE7: 520_000_000, longitudeE7: 210_000_000, accuracyCm: 400, gpsSpeedCentiMps: 350, bearingCentiDeg: 18000, altitudeCm: 10_000)
    return StandaloneRideBatch(
      batchId: "batch-abc",
      boardId: "board-1",
      controllerId: "00112233445566778899aabb",
      clockOffsetMs: clockOffsetMs,
      telemetryChunks: [StandaloneMinuteChunk(minuteStartMs: minuteStart, codecVersion: TelemetryChunkCodec.version, payload: try TelemetryChunkCodec.encode([sample]))],
      rideTrackChunks: [StandaloneMinuteChunk(minuteStartMs: minuteStart, codecVersion: RideTrackChunkCodec.version, payload: try RideTrackChunkCodec.encode([fix]))],
      markers: [StandaloneRideMarker(occurredAtMs: minuteStart + 500, elapsedRealtimeMs: 500, type: "recording_start", message: nil, gapMs: nil)],
      faultOccurrences: [VescFaultOccurrence(id: "occ-1", boardId: "board-1", code: 3, occurredAtMs: minuteStart + 3_000, lastObservedAtMs: minuteStart + 4_000, clearedAtMs: nil, dismissed: false)],
      faultCaptures: [
        StandaloneFaultCapture(
          capture: VescFaultCapture(occurrenceId: "occ-1", boardId: "board-1", startedAtMs: minuteStart + 1_000, openedAtMs: minuteStart + 3_000, sampleCount: 1),
          samples: [VescFaultCaptureSample(capturedAtMs: minuteStart + 2_500, speed: 12.0, dutyCycle: 0.4, erpm: 900.0, batteryVoltage: 79.0, batteryCurrent: 8.0, motorCurrent: 15.0, tempMosfet: 30.0, tempMotor: 36.0, pitch: 0.5, roll: 0.1, balancePitch: 0.2, adc1: 3.2, adc2: 3.1, state: 1)]
        ),
      ],
      boardWarnings: [
        StandaloneBoardWarning(
          kind: BoardWarningKind.cellSpread.rawValue,
          severity: .critical,
          firstDetectedAtMs: minuteStart + 5_000,
          lastDetectedAtMs: minuteStart + 6_000,
          payloadJson: #"{"balancing":true,"charging":false,"peakSpread":0.52,"worstGroup":1}"#
        ),
      ],
      lastBattery: StandaloneLastBattery(percent: 72.0, voltage: 76.5, at: minuteStart + 7_000),
      lastOdometer: StandaloneLastOdometer(meters: 54_321.5, at: minuteStart + 8_000)
    )
  }
}
