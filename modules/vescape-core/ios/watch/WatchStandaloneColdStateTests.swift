import XCTest
import VescapeCore
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/watch/WatchStandaloneConfigTest.kt
final class WatchStandaloneColdStateTests: XCTestCase {
  func testBuilderPreExpandsFixedRulesWithLegalOverlayConfigRelativeResolutionAndNilBleId() throws {
    let settings: [String: Any?] = [
      "selectedBoardId": "board-b",
      "distanceUnit": "mi",
      "temperatureUnit": "fahrenheit",
      "timeFormat": "12h",
      "telemetryPollRateHz": 10,
      "autoRecording": false,
      "socEstimateWindowSeconds": 30,
      "movingSpeedThresholdKmh": 4.0,
      "vescFaultCollectionEnabled": true,
      "boardWarningsEnabled": false,
      "legalPolicy": ["jurisdictionCode": "DE"],
    ]
    let boards: [[String: Any?]] = [
      [
        "id": "board-a",
        "name": "Alpha",
        "deletedAt": nil,
        "legalMode": ["enabled": false],
        "batteryConfig": ["mode": "manual", "minVoltage": 45.0, "maxVoltage": 63.0],
        "link": [
          "bleId": "11111111-1111-1111-1111-111111111111",
          "transport": "direct",
          "linkVersion": LinkIdentity.currentLinkVersion,
          "hasBms": false,
          "vescFirmwareVersion": "6.05",
          "refloatVersion": "Refloat 1.2.0",
          "refloatBaseVersion": "1.2.0",
          "controllerId": "ctrl-a",
        ],
      ],
      [
        "id": "board-b",
        "name": "Bravo",
        "deletedAt": nil,
        "legalMode": ["enabled": true],
        "batteryConfig": ["mode": "preset", "cellPresetId": "molicel-p42a", "seriesCount": 20, "parallelCount": 2],
        "lastBattery": ["percent": 81.5, "voltage": 79.4, "at": Int64(1_700_000_000_000)],
        "link": [
          "bleId": "22222222-2222-2222-2222-222222222222",
          "transport": 7,
          "linkVersion": LinkIdentity.currentLinkVersion,
          "hasBms": true,
          "vescFirmwareVersion": "6.05",
          "refloatVersion": "Refloat 1.2.1",
          "refloatBaseVersion": "1.2.1",
          "controllerId": "ctrl-b",
        ],
      ],
      [
        "id": "board-unlinked",
        "name": "Unlinked",
        "deletedAt": nil,
        "link": nil,
      ],
      [
        "id": "board-deleted",
        "name": "Deleted",
        "deletedAt": Int64(1_700_000_000_000),
        "link": ["bleId": "33333333-3333-3333-3333-333333333333", "transport": "direct"],
      ],
    ]

    let state = try buildStandaloneColdState(
      settings: settings,
      boards: boards,
      legalSpeeds: { code in code == "DE" ? LegalPolicySpeeds(warningSpeedKmh: 18.0, limitSpeedKmh: 20.0) : nil },
      enabledAlertRules: { boardId in
        guard boardId == "board-b" else { return [] }
        return [
          AlertRule(
            boardId: boardId,
            id: "duty-rel",
            controlId: "duty",
            threshold: 75.0,
            thresholdMax: 80.0,
            thresholdKind: "config-relative",
            configFieldId: "tiltback_duty",
            thresholdOffset: -5.0,
            thresholdMaxOffset: 0.0,
            enabled: true,
            spec: "geiger:soft",
            createdAt: 0
          ),
          AlertRule(
            boardId: boardId,
            id: "motor-missing",
            controlId: "motor-temp",
            threshold: 70.0,
            thresholdMax: nil,
            thresholdKind: "config-relative",
            configFieldId: "l_temp_motor_start",
            thresholdOffset: -5.0,
            thresholdMaxOffset: nil,
            enabled: true,
            spec: "beep:2",
            createdAt: 0
          ),
        ]
      },
      refloatConfigValues: { boardId in boardId == "board-b" ? ["tiltback_duty": 0.85] : [:] },
      motorConfigValues: { _ in [:] },
      revision: 5,
      generatedAtMs: 1_700_000_123_000
    )

    XCTAssertEqual(state.selectedBoardId, "board-b")
    XCTAssertEqual(state.boards.map(\.id), ["board-b", "board-a"])
    XCTAssertEqual(state.settings.units, StandaloneUnits(distance: "mi", temperature: "fahrenheit", timeFormat: "12h"))
    XCTAssertEqual(state.settings.pollRateHz, 10)
    XCTAssertEqual(state.settings.autoRecording, false)
    XCTAssertEqual(state.settings.socEstimateWindowSeconds, 30)
    XCTAssertEqual(state.settings.movingSpeedThresholdKmh, 4.0, accuracy: 1e-6)
    XCTAssertEqual(state.settings.vescFaultCollectionEnabled, true)
    XCTAssertEqual(state.settings.boardWarningsEnabled, false)

    let selected = try XCTUnwrap(state.boards.first)
    XCTAssertNil(selected.bleId)
    XCTAssertEqual(selected.transport, .can(7))
    XCTAssertEqual(selected.controllerId, "ctrl-b")
    XCTAssertEqual(selected.batteryConfig, .preset(cellPresetId: "molicel-p42a", seriesCount: 20, parallelCount: 2))
    XCTAssertEqual(selected.lastBattery?.percent ?? -1, 81.5, accuracy: 1e-6)
    XCTAssertEqual(selected.alertRules.map(\.id), ["duty-rel", "native:legal-mode:speed"])
    XCTAssertEqual(selected.alertRules[0].threshold, 80.0, accuracy: 1e-6)
    XCTAssertEqual(selected.alertRules[0].thresholdMax ?? -1, 85.0, accuracy: 1e-6)
    XCTAssertEqual(selected.alertRules[1].threshold, 18.0, accuracy: 1e-6)
    XCTAssertEqual(selected.alertRules[1].thresholdMax ?? -1, 20.0, accuracy: 1e-6)
  }

  func testBuilderIsolatesUnreadableBoardConfigPerBoardAndReportsErrors() throws {
    let boards: [[String: Any?]] = [
      [
        "id": "board-bad",
        "name": "Corrupt",
        "deletedAt": nil,
        "link": ["bleId": "11111111-1111-1111-1111-111111111111", "transport": "direct"],
      ],
      [
        "id": "board-good",
        "name": "Healthy",
        "deletedAt": nil,
        "link": ["bleId": "22222222-2222-2222-2222-222222222222", "transport": "direct"],
      ],
    ]
    var reported: [String] = []

    let state = try buildStandaloneColdState(
      settings: ["selectedBoardId": "board-good"],
      boards: boards,
      legalSpeeds: { _ in nil },
      enabledAlertRules: { boardId in
        [
          AlertRule(
            boardId: boardId,
            id: "fixed-\(boardId)",
            controlId: "speed",
            threshold: 30.0,
            thresholdMax: nil,
            enabled: true,
            spec: "beep:1",
            createdAt: 0
          ),
          AlertRule(
            boardId: boardId,
            id: "duty-\(boardId)",
            controlId: "duty",
            threshold: 75.0,
            thresholdMax: nil,
            thresholdKind: "config-relative",
            configFieldId: "tiltback_duty",
            thresholdOffset: -5.0,
            thresholdMaxOffset: nil,
            enabled: true,
            spec: "geiger:soft",
            createdAt: 0
          ),
          AlertRule(
            boardId: boardId,
            id: "motor-\(boardId)",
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
          ),
        ]
      },
      refloatConfigValues: { boardId in
        if boardId == "board-bad" {
          return try BoardConfigValues.lastKnown(
            boardId: boardId,
            refloatBaseVersion: "1.2.0",
            capturedAtMs: 0,
            valuesJson: "{not-json",
            schemaHash: nil,
            schema: nil
          ).values
        }
        return ["tiltback_duty": 0.85]
      },
      motorConfigValues: { boardId in
        if boardId == "board-bad" {
          return try MotorConfigValues.lastKnown(
            boardId: boardId,
            signature: 1,
            firmware: "6.05",
            capturedAtMs: 0,
            valuesJson: "{not-json"
          ).values
        }
        return ["l_temp_motor_start": 85.0]
      },
      revision: 1,
      generatedAtMs: 1_700_000_000_000,
      onConfigReadError: { op, _ in reported.append(op) }
    )

    XCTAssertEqual(reported, ["standalone_cold_state_refloat_config_read", "standalone_cold_state_motor_config_read"])
    let bad = try XCTUnwrap(state.boards.first(where: { $0.id == "board-bad" }))
    let good = try XCTUnwrap(state.boards.first(where: { $0.id == "board-good" }))
    XCTAssertEqual(bad.alertRules.map(\.id), ["fixed-board-bad"])
    XCTAssertEqual(good.alertRules.map(\.id), ["fixed-board-good", "duty-board-good", "motor-board-good"])
    XCTAssertEqual(good.alertRules[1].threshold, 80.0, accuracy: 1e-6)
    XCTAssertEqual(good.alertRules[2].threshold, 75.0, accuracy: 1e-6)
  }

  func testPusherDeduplicatesBumpsRevisionLogsCapDropsAndCoexistsInWatchColdState() throws {
    var pollRate = 20
    var extraBoards = 0
    var now: Int64 = 1_700_000_000_000
    var context: [String: Any] = ["route": ["points": 12], watchSettingsChannel: ["distanceUnit": "km"]]
    var writes = 0
    var events: [String] = []

    let coldState = WatchColdState(
      canWrite: { true },
      context: { context },
      write: { merged in writes += 1; context = merged },
      record: { name, _ in events.append(name) }
    )
    let pusher = WatchStandaloneColdStatePusher(
      load: { revision, generatedAtMs in
        let boards: [[String: Any?]] = (0...extraBoards).map { i in
          [
            "id": "board-\(i)",
            "name": "Board \(i)",
            "deletedAt": nil,
            "link": ["bleId": "id-\(i)", "transport": "direct"],
          ]
        }
        return try buildStandaloneColdState(
          settings: ["selectedBoardId": "board-0", "telemetryPollRateHz": pollRate],
          boards: boards,
          legalSpeeds: { _ in nil },
          enabledAlertRules: { _ in [] },
          refloatConfigValues: { _ in [:] },
          motorConfigValues: { _ in [:] },
          revision: revision,
          generatedAtMs: generatedAtMs
        )
      },
      write: { data in
        coldState.put(
          channel: StandaloneWireChannel.configChannel,
          payload: [StandaloneWireChannel.configDataKey: data]
        )
      },
      record: { name, _ in events.append(name) },
      nowMs: { now },
      maxBytes: 500
    )

    pusher.push()
    pusher.push()
    XCTAssertEqual(writes, 1)
    XCTAssertEqual((context["route"] as? [String: Any])?["points"] as? Int, 12)
    XCTAssertEqual((context[watchSettingsChannel] as? [String: Any])?["distanceUnit"] as? String, "km")
    let firstPayload = try XCTUnwrap((context[StandaloneWireChannel.configChannel] as? [String: Any])?[StandaloneWireChannel.configDataKey] as? Data)
    let firstState = try StandaloneColdStateCodec.decode(firstPayload)

    pollRate = 10
    now += 1_000
    pusher.push()
    XCTAssertEqual(writes, 2)
    let secondPayload = try XCTUnwrap((context[StandaloneWireChannel.configChannel] as? [String: Any])?[StandaloneWireChannel.configDataKey] as? Data)
    let secondState = try StandaloneColdStateCodec.decode(secondPayload)
    XCTAssertGreaterThan(secondState.revision, firstState.revision)

    extraBoards = 8
    now += 1_000
    pusher.push()
    XCTAssertEqual(writes, 3)
    XCTAssertTrue(events.contains("standalone_cold_state_cap"))
    let thirdPayload = try XCTUnwrap((context[StandaloneWireChannel.configChannel] as? [String: Any])?[StandaloneWireChannel.configDataKey] as? Data)
    let thirdState = try StandaloneColdStateCodec.decode(thirdPayload)
    XCTAssertTrue(thirdState.boards.contains(where: { $0.id == "board-0" }))
    XCTAssertLessThan(thirdState.boards.count, 9)
  }

  func testPusherSkipsWhenWatchUnavailableRunsOffMainThreadAndCoalescesRapidTriggers() throws {
    let queue = DispatchQueue(label: "test.watch.standalone.coldstate")
    let lock = NSLock()
    var watchInstalled = false
    var pollRate = 20
    var loadCount = 0
    var loadedOffMain = true
    var payloads: [Data] = []
    let firstLoadEntered = DispatchSemaphore(value: 0)
    let releaseFirstLoad = DispatchSemaphore(value: 0)
    let secondWriteDone = DispatchSemaphore(value: 0)

    let pusher = WatchStandaloneColdStatePusher(
      canPush: {
        lock.lock()
        defer { lock.unlock() }
        return watchInstalled
      },
      load: { revision, generatedAtMs in
        let isOffMain = !Thread.isMainThread
        lock.lock()
        loadCount += 1
        let currentLoad = loadCount
        loadedOffMain = loadedOffMain && isOffMain
        let rate = pollRate
        lock.unlock()

        if currentLoad == 1 {
          firstLoadEntered.signal()
          _ = releaseFirstLoad.wait(timeout: .now() + 2)
        }
        return try buildStandaloneColdState(
          settings: ["selectedBoardId": "board-0", "telemetryPollRateHz": rate],
          boards: [
            [
              "id": "board-0",
              "name": "Board 0",
              "deletedAt": nil,
              "link": ["bleId": "id-0", "transport": "direct"],
            ],
          ],
          legalSpeeds: { _ in nil },
          enabledAlertRules: { _ in [] },
          refloatConfigValues: { _ in [:] },
          motorConfigValues: { _ in [:] },
          revision: revision,
          generatedAtMs: generatedAtMs
        )
      },
      write: { data in
        lock.lock()
        payloads.append(data)
        let count = payloads.count
        lock.unlock()
        if count == 2 { secondWriteDone.signal() }
      },
      record: { _, _ in },
      schedule: { work in queue.async(execute: work) }
    )

    pusher.push()
    pusher.push()
    queue.sync {}
    XCTAssertEqual(loadCount, 0)
    XCTAssertTrue(payloads.isEmpty)

    lock.lock()
    watchInstalled = true
    lock.unlock()

    pusher.push()
    XCTAssertEqual(firstLoadEntered.wait(timeout: .now() + 2), .success)

    lock.lock()
    pollRate = 10
    lock.unlock()
    pusher.push()
    pusher.push()
    pusher.push()
    releaseFirstLoad.signal()

    XCTAssertEqual(secondWriteDone.wait(timeout: .now() + 2), .success)
    queue.sync {}

    XCTAssertTrue(loadedOffMain)
    XCTAssertEqual(loadCount, 2)
    XCTAssertEqual(payloads.count, 2)
    XCTAssertEqual(try StandaloneColdStateCodec.decode(payloads[0]).settings.pollRateHz, 20)
    XCTAssertEqual(try StandaloneColdStateCodec.decode(payloads[1]).settings.pollRateHz, 10)
  }

  func testHandleStandaloneClockPingRepliesWithClockPongAndRejectsInvalidPayloads() throws {
    let pingBytes = try StandaloneMessageCodec.encodeClockPing(ClockPing(watchSentAtMs: 10_000))
    let pongBytes = try XCTUnwrap(handleStandaloneClockPing(pingBytes, nowMs: { 15_100 }))
    let pong = try StandaloneMessageCodec.decodeClockPong(pongBytes)
    XCTAssertEqual(pong.watchSentAtMs, 10_000)
    XCTAssertEqual(pong.phoneAtMs, 15_100)
    XCTAssertEqual(computeClockOffsetMs(watchSentAtMs: pong.watchSentAtMs, watchReceivedAtMs: 10_200, phoneAtMs: pong.phoneAtMs), 5_000)

    XCTAssertNil(handleStandaloneClockPing(Data("not json".utf8)))
  }
}
