package app.vescape.core.standalone

import app.vescape.core.alerts.AlertRule
import app.vescape.core.alerts.resolveFixedAlertRule
import app.vescape.core.alerts.resolveFixedAlertRules
import app.vescape.core.faults.VescFaultCapture
import app.vescape.core.faults.VescFaultCaptureSample
import app.vescape.core.faults.VescFaultOccurrence
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.RideTrackFix
import app.vescape.core.recording.TELEMETRY_CHUNK_VALUE_COLUMNS
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.recording.mergeRideTrackFixes
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.warnings.BoardWarningKind
import app.vescape.core.warnings.BoardWarningSeverity
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.charset.StandardCharsets

/**
 * @parity /modules/vescape-core/core/swift/standalone/StandaloneContractsTests.swift
 */
class StandaloneContractsTest {
  @Test
  fun `cold state round trips full payload including preset and manual battery configs`() {
    val state = sampleColdState()
    val encoded = StandaloneColdStateCodec.encode(state)
    val decoded = StandaloneColdStateCodec.decode(encoded)
    assertEquals(state, decoded)
    assertEquals("00112233445566778899aabb", decoded.boards.first().controllerId)
  }

  @Test
  fun `cold state ignores unknown fields at root and nested levels`() {
    val encoded = JSONObject(String(StandaloneColdStateCodec.encode(sampleColdState()), StandardCharsets.UTF_8))
    encoded.put("futureRootField", "ignored")
    encoded.getJSONObject("settings").put("futureSetting", 123)
    encoded.getJSONObject("settings").getJSONObject("units").put("futureUnit", "knots")
    val board = encoded.getJSONArray("boards").getJSONObject(0)
    board.put("futureBoardField", true)
    board.getJSONObject("linkIdentity").put("futureLinkField", "x")
    board.getJSONObject("batteryConfig").put("futureBatteryField", 42)
    board.getJSONObject("lastBattery").put("futureBat", 9)
    board.getJSONArray("alertRules").getJSONObject(0).put("futureRule", "abc")

    val decoded = StandaloneColdStateCodec.decode(encoded.toString().toByteArray(StandardCharsets.UTF_8))
    assertEquals(sampleColdState(), decoded)
  }

  @Test
  fun `cold state rejects unsupported minReaderVersion`() {
    val encoded = JSONObject(String(StandaloneColdStateCodec.encode(sampleColdState()), StandardCharsets.UTF_8))
    encoded.put("schemaVersion", 2)
    encoded.put("minReaderVersion", STANDALONE_READER_VERSION + 1)

    val error = assertThrows(StandaloneWireException::class.java) {
      StandaloneColdStateCodec.decode(encoded.toString().toByteArray(StandardCharsets.UTF_8))
    }
    assertEquals(STANDALONE_READER_VERSION + 1, error.unsupportedMinReaderVersion)
  }

  @Test
  fun `cold state soft cap drops unselected boards without truncating rules`() {
    val selectedRules = List(12) { i ->
      StandaloneAlertRule(
        id = "sel-rule-$i",
        controlId = "speed",
        threshold = 20.0 + i,
        thresholdMax = 25.0 + i,
        spec = "geiger:soft",
        repeatEverySeconds = 5L,
      )
    }
    val extraBoards = (1..6).map { idx ->
      StandaloneBoard(
        id = "extra-$idx",
        name = "Board $idx",
        bleId = "AA:BB:CC:DD:EE:0$idx",
        transport = BoardTransport.Direct,
        linkIdentity = LinkIdentity(
          linkVersion = LinkIdentity.CURRENT_LINK_VERSION,
          hasBms = true,
          firmware = "6.05",
          refloatVersion = "Refloat 1.2.0",
          refloatBaseVersion = "1.2.0",
          controllerId = "ctrl-$idx",
        ),
        alertRules = selectedRules.map { it.copy(id = "extra-$idx-${it.id}") },
      )
    }
    val selectedBoard = StandaloneBoard(
      id = "selected",
      name = "Selected",
      bleId = "11:22:33:44:55:66",
      transport = BoardTransport.Can(7),
      linkIdentity = LinkIdentity(
        linkVersion = LinkIdentity.CURRENT_LINK_VERSION,
        hasBms = false,
        firmware = "6.05",
        refloatVersion = "Refloat 1.2.0",
        refloatBaseVersion = "1.2.0",
        controllerId = "ctrl-selected",
      ),
      alertRules = selectedRules,
    )
    val state = StandaloneColdState(
      revision = 9L,
      generatedAtMs = 1_700_000_000_000L,
      selectedBoardId = "selected",
      settings = StandaloneSettings(),
      boards = listOf(selectedBoard) + extraBoards,
    )
    val selectedOnlySize = StandaloneColdStateCodec.encode(state.copy(boards = listOf(selectedBoard))).size
    val cap = selectedOnlySize + 100
    val fitted = StandaloneColdStateCodec.encodeFittingCap(state, maxBytes = cap)

    assertFalse(fitted.exceedsCap)
    assertTrue(fitted.bytes.size <= cap)
    assertTrue(fitted.droppedBoardIds.isNotEmpty())
    assertFalse("selected" in fitted.droppedBoardIds)
    val decoded = StandaloneColdStateCodec.decode(fitted.bytes)
    assertEquals(selectedRules, decoded.boards.first { it.id == "selected" }.alertRules)
  }

  @Test
  fun `cold state soft cap never truncates selected board rules even if over cap`() {
    val state = sampleColdState().copy(boards = listOf(sampleColdState().boards.first()))
    val fitted = StandaloneColdStateCodec.encodeFittingCap(state, maxBytes = 64)

    assertTrue(fitted.exceedsCap)
    assertTrue(fitted.droppedBoardIds.isEmpty())
    assertEquals(state.boards.first().alertRules, StandaloneColdStateCodec.decode(fitted.bytes).boards.first().alertRules)
  }

  @Test
  fun `ride batch round trips and ignores unknown fields`() {
    val batch = sampleRideBatch(clockOffsetMs = 15_000L)
    val encoded = StandaloneRideBatchCodec.encode(batch)
    val decoded = StandaloneRideBatchCodec.decode(encoded)
    assertEquals(batch, decoded)

    val mutated = JSONObject(String(encoded, StandardCharsets.UTF_8))
    mutated.put("futureField", "ok")
    mutated.getJSONArray("markers").getJSONObject(0).put("futureMarkerField", 1)
    mutated.getJSONArray("faultOccurrences").getJSONObject(0).put("futureFaultField", true)
    mutated.getJSONArray("faultCaptures").getJSONObject(0).put("futureCaptureField", "v")
    mutated.getJSONArray("boardWarnings").getJSONObject(0).put("futureWarningField", 2)
    assertEquals(batch, StandaloneRideBatchCodec.decode(mutated.toString().toByteArray(StandardCharsets.UTF_8)))
  }

  @Test
  fun `ride batch normalizeClockOffset shifts every timestamp and regroups across minute boundary`() {
    val minute0 = 1_700_000_040_000L
    val minute0Start = floorMinuteStartMs(minute0)
    val offsetMs = 30_000L
    val tSample1 = TelemetrySample(
      capturedAtMs = minute0Start + 10_000L,
      elapsedRealtimeMs = 100L,
      canId = null,
      flags = TELEMETRY_FLAG_KEYFRAME,
      values = List(TELEMETRY_CHUNK_VALUE_COLUMNS) { if (it == 0) 2500L else null },
    )
    val tSample2 = TelemetrySample(
      capturedAtMs = minute0Start + 45_000L,
      elapsedRealtimeMs = 35_100L,
      canId = 2,
      flags = 0,
      values = List(TELEMETRY_CHUNK_VALUE_COLUMNS) { if (it == 0) 2600L else null },
    )
    val fix1 = RideTrackFix(minute0Start + 15_000L, 520_000_000, 210_000_000, 500, 400, 9000, 12_000)
    val fix2 = RideTrackFix(minute0Start + 50_000L, 520_001_000, 210_001_000, 500, 410, 9100, 12_100)

    val batch = StandaloneRideBatch(
      batchId = "batch-1",
      boardId = "board-1",
      controllerId = "ctrl-1",
      clockOffsetMs = offsetMs,
      telemetryChunks = listOf(
        StandaloneMinuteChunk(minute0Start, TelemetryChunkCodec.VERSION, TelemetryChunkCodec.encode(listOf(tSample1, tSample2))),
      ),
      rideTrackChunks = listOf(
        StandaloneMinuteChunk(minute0Start, RideTrackChunkCodec.VERSION, RideTrackChunkCodec.encode(listOf(fix1, fix2))),
      ),
      markers = listOf(StandaloneRideMarker(minute0Start + 5_000L, 50L, "recording_start", "go", null)),
      faultOccurrences = listOf(
        VescFaultOccurrence("f-1", "board-1", 4, minute0Start + 20_000L, minute0Start + 22_000L, minute0Start + 25_000L, false),
        VescFaultOccurrence("f-2", "board-1", 7, minute0Start + 40_000L, minute0Start + 41_000L, null, false),
      ),
      faultCaptures = listOf(
        StandaloneFaultCapture(
          capture = VescFaultCapture("f-1", "board-1", minute0Start + 15_000L, minute0Start + 20_000L, 1),
          samples = listOf(
            VescFaultCaptureSample(
              capturedAtMs = minute0Start + 19_000L,
              speed = 18.5,
              dutyCycle = 0.6,
              erpm = 1200.0,
              batteryVoltage = 78.2,
              batteryCurrent = 12.0,
              motorCurrent = 20.0,
              tempMosfet = 35.0,
              tempMotor = 42.0,
              pitch = 1.2,
              roll = -0.3,
              balancePitch = 0.5,
              adc1 = 3.1,
              adc2 = 3.0,
              state = 2,
            ),
          ),
        ),
      ),
      boardWarnings = listOf(
        StandaloneBoardWarning(
          kind = BoardWarningKind.CELL_SPREAD.wire,
          severity = BoardWarningSeverity.WARN,
          firstDetectedAtMs = minute0Start + 12_000L,
          lastDetectedAtMs = minute0Start + 38_000L,
          payloadJson = """{"balancing":false,"charging":false,"peakSpread":0.25,"worstGroup":3}""",
        ),
      ),
      lastBattery = StandaloneLastBattery(percent = 74.5, voltage = 77.4, at = minute0Start + 52_000L),
      lastOdometer = StandaloneLastOdometer(meters = 12_345.0, at = minute0Start + 53_000L),
    )

    val normalized = batch.normalizeClockOffset()
    assertEquals(0L, normalized.clockOffsetMs)

    assertEquals(2, normalized.telemetryChunks.size)
    assertEquals(minute0Start, normalized.telemetryChunks[0].minuteStartMs)
    assertEquals(minute0Start + 60_000L, normalized.telemetryChunks[1].minuteStartMs)
    assertEquals(listOf(minute0Start + 40_000L), TelemetryChunkCodec.decode(normalized.telemetryChunks[0].payload).map { it.capturedAtMs })
    assertEquals(listOf(minute0Start + 75_000L), TelemetryChunkCodec.decode(normalized.telemetryChunks[1].payload).map { it.capturedAtMs })

    assertEquals(2, normalized.rideTrackChunks.size)
    assertEquals(minute0Start, normalized.rideTrackChunks[0].minuteStartMs)
    assertEquals(minute0Start + 60_000L, normalized.rideTrackChunks[1].minuteStartMs)
    assertEquals(listOf(minute0Start + 45_000L), RideTrackChunkCodec.decode(normalized.rideTrackChunks[0].payload).map { it.fixAtMs })
    assertEquals(listOf(minute0Start + 80_000L), RideTrackChunkCodec.decode(normalized.rideTrackChunks[1].payload).map { it.fixAtMs })

    assertEquals(minute0Start + 35_000L, normalized.markers[0].occurredAtMs)
    assertEquals(minute0Start + 50_000L, normalized.faultOccurrences[0].occurredAtMs)
    assertEquals(minute0Start + 52_000L, normalized.faultOccurrences[0].lastObservedAtMs)
    assertEquals(minute0Start + 55_000L, normalized.faultOccurrences[0].clearedAtMs)
    assertNull(normalized.faultOccurrences[1].clearedAtMs)
    assertEquals(minute0Start + 45_000L, normalized.faultCaptures[0].capture.startedAtMs)
    assertEquals(minute0Start + 50_000L, normalized.faultCaptures[0].capture.openedAtMs)
    assertEquals(minute0Start + 49_000L, normalized.faultCaptures[0].samples[0].capturedAtMs)
    assertEquals(minute0Start + 42_000L, normalized.boardWarnings[0].firstDetectedAtMs)
    assertEquals(minute0Start + 68_000L, normalized.boardWarnings[0].lastDetectedAtMs)
    assertEquals(minute0Start + 82_000L, normalized.lastBattery?.at)
    assertEquals(minute0Start + 83_000L, normalized.lastOdometer?.at)

    assertEquals(normalized, normalized.normalizeClockOffset())
  }

  @Test
  fun `adjacent batches cut on phoneMinuteStartMs normalize into disjoint minutes and merge without seam drops`() {
    val phoneMinute0 = floorMinuteStartMs(1_700_000_040_000L)
    val phoneMinute1 = phoneMinute0 + STANDALONE_MINUTE_BUCKET_MS
    val offsetMs = 30_000L

    val rawFixes = listOf(
      RideTrackFix(phoneMinute0 + 28_000L, 520_000_000, 210_000_000, 400, 400, 9000, 12_000),
      RideTrackFix(phoneMinute0 + 29_000L, 520_000_500, 210_000_500, 400, 405, 9010, 12_010),
      RideTrackFix(phoneMinute0 + 30_000L, 520_001_000, 210_001_000, 400, 410, 9020, 12_020),
      RideTrackFix(phoneMinute0 + 31_000L, 520_001_500, 210_001_500, 400, 415, 9030, 12_030),
    )
    val byPhoneMinute = rawFixes.groupBy { phoneMinuteStartMs(it.fixAtMs, offsetMs) }
    assertEquals(setOf(phoneMinute0, phoneMinute1), byPhoneMinute.keys)

    val batch1 = StandaloneRideBatch(
      batchId = "batch-min-0",
      boardId = "board-1",
      clockOffsetMs = offsetMs,
      rideTrackChunks = listOf(
        StandaloneMinuteChunk(
          minuteStartMs = floorMinuteStartMs(byPhoneMinute.getValue(phoneMinute0).first().fixAtMs),
          codecVersion = RideTrackChunkCodec.VERSION,
          payload = RideTrackChunkCodec.encode(byPhoneMinute.getValue(phoneMinute0)),
        ),
      ),
    ).normalizeClockOffset()
    val batch2 = StandaloneRideBatch(
      batchId = "batch-min-1",
      boardId = "board-1",
      clockOffsetMs = offsetMs,
      rideTrackChunks = listOf(
        StandaloneMinuteChunk(
          minuteStartMs = floorMinuteStartMs(byPhoneMinute.getValue(phoneMinute1).first().fixAtMs),
          codecVersion = RideTrackChunkCodec.VERSION,
          payload = RideTrackChunkCodec.encode(byPhoneMinute.getValue(phoneMinute1)),
        ),
      ),
    ).normalizeClockOffset()

    val minutes1 = batch1.rideTrackChunks.map { it.minuteStartMs }.toSet()
    val minutes2 = batch2.rideTrackChunks.map { it.minuteStartMs }.toSet()
    assertEquals(setOf(phoneMinute0), minutes1)
    assertEquals(setOf(phoneMinute1), minutes2)
    assertTrue((minutes1 intersect minutes2).isEmpty())

    val storedByMinute = LinkedHashMap<Long, List<RideTrackFix>>()
    for (batch in listOf(batch1, batch2)) {
      for (chunk in batch.rideTrackChunks) {
        val incoming = RideTrackChunkCodec.decode(chunk.payload)
        storedByMinute[chunk.minuteStartMs] = mergeRideTrackFixes(
          storedByMinute[chunk.minuteStartMs].orEmpty(),
          incoming,
        )
      }
    }

    val mergedTimes = storedByMinute.values.flatten().map { it.fixAtMs }
    assertEquals(
      listOf(phoneMinute0 + 58_000L, phoneMinute0 + 59_000L, phoneMinute1, phoneMinute1 + 1_000L),
      mergedTimes,
    )
  }

  @Test
  fun `messages round trip ignore unknown keys and enforce minReaderVersion`() {
    for (status in BatchAckStatus.entries) {
      val ack = BatchAck(batchId = "b-$status", status = status, reason = if (status == BatchAckStatus.BLOCKED) "corrupt" else null)
      val decoded = StandaloneMessageCodec.decodeBatchAck(withExtraKey(StandaloneMessageCodec.encodeBatchAck(ack)))
      assertEquals(ack, decoded)
    }

    for (state in WatchSessionState.entries) {
      val session = WatchSessionStatus(
        sessionId = "s-1",
        boardId = "board-1",
        state = state,
        recording = state == WatchSessionState.CONNECTED,
        sinceMs = 1_700_000_000_000L,
        updatedAtMs = 1_700_000_030_000L,
      )
      assertEquals(session, StandaloneMessageCodec.decodeWatchSessionStatus(withExtraKey(StandaloneMessageCodec.encodeWatchSessionStatus(session))))
    }

    val yieldReq = YieldRequest(requestId = "req-1", sessionId = "s-1", boardId = "board-1")
    assertEquals(yieldReq, StandaloneMessageCodec.decodeYieldRequest(withExtraKey(StandaloneMessageCodec.encodeYieldRequest(yieldReq))))

    for (intent in StandaloneRecordingIntent.entries) {
      val reply = YieldedReply(
        requestId = "req-1",
        recordingIntent = intent,
        recordingStartedAtMs = if (intent == StandaloneRecordingIntent.CONTINUE) 1_700_000_001_000L else null,
        openFault = VescFaultOccurrence("f-open", "board-1", 5, 1_700_000_010_000L, 1_700_000_012_000L, null, false),
        lastBattery = StandaloneLastBattery(62.5, 76.1, 1_700_000_015_000L),
        lastOdometer = StandaloneLastOdometer(9_800.0, 1_700_000_016_000L),
        watchClockMs = 1_700_000_017_000L,
        finalBatchId = "final-batch-1",
        clockOffsetMs = if (intent == StandaloneRecordingIntent.CONTINUE) 30_000L else null,
      )
      assertEquals(reply, StandaloneMessageCodec.decodeYieldedReply(withExtraKey(StandaloneMessageCodec.encodeYieldedReply(reply))))
    }

    val legacyReplyJson = JSONObject(
      String(
        StandaloneMessageCodec.encodeYieldedReply(
          YieldedReply(
            requestId = "req-legacy",
            recordingIntent = StandaloneRecordingIntent.DEFAULT,
            watchClockMs = 1_700_000_017_000L,
            clockOffsetMs = 12_000L,
          ),
        ),
        StandardCharsets.UTF_8,
      ),
    )
    legacyReplyJson.remove("clockOffsetMs")
    assertNull(
      StandaloneMessageCodec.decodeYieldedReply(legacyReplyJson.toString().toByteArray(StandardCharsets.UTF_8)).clockOffsetMs,
    )

    val replyToNormalize = YieldedReply(
      requestId = "req-norm",
      recordingIntent = StandaloneRecordingIntent.CONTINUE,
      recordingStartedAtMs = 1_700_000_001_000L,
      openFault = VescFaultOccurrence("f-open", "board-1", 5, 1_700_000_010_000L, 1_700_000_012_000L, 1_700_000_014_000L, false),
      lastBattery = StandaloneLastBattery(62.5, 76.1, 1_700_000_015_000L),
      lastOdometer = StandaloneLastOdometer(9_800.0, 1_700_000_016_000L),
      watchClockMs = 1_700_000_017_000L,
      finalBatchId = "final-batch-1",
      clockOffsetMs = 30_000L,
    )
    val normalizedReply = replyToNormalize.normalizeClockOffset()
    assertEquals(0L, normalizedReply.clockOffsetMs)
    assertEquals(1_700_000_017_000L, normalizedReply.watchClockMs)
    assertEquals(1_700_000_031_000L, normalizedReply.recordingStartedAtMs)
    assertEquals(1_700_000_040_000L, normalizedReply.openFault?.occurredAtMs)
    assertEquals(1_700_000_042_000L, normalizedReply.openFault?.lastObservedAtMs)
    assertEquals(1_700_000_044_000L, normalizedReply.openFault?.clearedAtMs)
    assertEquals(1_700_000_045_000L, normalizedReply.lastBattery?.at)
    assertEquals(1_700_000_046_000L, normalizedReply.lastOdometer?.at)
    assertEquals(normalizedReply, normalizedReply.normalizeClockOffset())

    val withoutOffset = replyToNormalize.copy(clockOffsetMs = null).normalizeClockOffset()
    assertEquals(0L, withoutOffset.clockOffsetMs)
    assertEquals(1_700_000_001_000L, withoutOffset.recordingStartedAtMs)

    val complete = TakeoverComplete(requestId = "req-1", sessionId = "s-1", boardId = "board-1", success = true, reason = null)
    assertEquals(complete, StandaloneMessageCodec.decodeTakeoverComplete(withExtraKey(StandaloneMessageCodec.encodeTakeoverComplete(complete))))

    val ping = ClockPing(watchSentAtMs = 1_700_000_100_000L)
    assertEquals(ping, StandaloneMessageCodec.decodeClockPing(withExtraKey(StandaloneMessageCodec.encodeClockPing(ping))))

    val pong = ClockPong(watchSentAtMs = 1_700_000_100_000L, phoneAtMs = 1_700_000_105_250L)
    assertEquals(pong, StandaloneMessageCodec.decodeClockPong(withExtraKey(StandaloneMessageCodec.encodeClockPong(pong))))

    val futurePong = JSONObject(String(StandaloneMessageCodec.encodeClockPong(pong), StandardCharsets.UTF_8))
      .put("minReaderVersion", STANDALONE_READER_VERSION + 1)
      .toString()
      .toByteArray(StandardCharsets.UTF_8)
    assertThrows(StandaloneWireException::class.java) {
      StandaloneMessageCodec.decodeClockPong(futurePong)
    }
  }

  @Test
  fun `computeClockOffsetMs computes phone minus watch midpoint`() {
    assertEquals(5_000L, computeClockOffsetMs(watchSentAtMs = 1_000L, watchReceivedAtMs = 1_200L, phoneAtMs = 6_100L))
    assertEquals(-2_500L, computeClockOffsetMs(watchSentAtMs = 10_000L, watchReceivedAtMs = 10_100L, phoneAtMs = 7_550L))
    assertEquals(0L, computeClockOffsetMs(watchSentAtMs = 1_700_000_000_000L, watchReceivedAtMs = 1_700_000_000_040L, phoneAtMs = 1_700_000_000_020L))
  }

  @Test
  fun `resolveFixedAlertRules resolves config relative rules and drops unresolved or disabled`() {
    val fixed = AlertRule("b1", "r1", "speed", 30.0, null, enabled = true, spec = "beep:1", createdAt = 0L)
    val disabled = AlertRule("b1", "r2", "speed", 25.0, null, enabled = false, spec = "beep:1", createdAt = 0L)
    val dutyRelative = AlertRule(
      boardId = "b1",
      id = "r3",
      controlId = "duty",
      threshold = 80.0,
      thresholdMax = 85.0,
      thresholdKind = "config-relative",
      configFieldId = "tiltback_duty",
      thresholdOffset = -5.0,
      thresholdMaxOffset = 0.0,
      enabled = true,
      spec = "geiger:soft",
      createdAt = 0L,
    )
    val motorRelative = AlertRule(
      boardId = "b1",
      id = "r4",
      controlId = "motor-temp",
      threshold = 70.0,
      thresholdMax = null,
      thresholdKind = "config-relative",
      configFieldId = "l_temp_motor_start",
      thresholdOffset = -10.0,
      thresholdMaxOffset = null,
      enabled = true,
      spec = "beep:2",
      createdAt = 0L,
    )

    val resolvedWithConfigs = resolveFixedAlertRules(
      listOf(fixed, disabled, dutyRelative, motorRelative),
      refloatConfigValues = mapOf("tiltback_duty" to 0.82),
      motorConfigValues = mapOf("l_temp_motor_start" to 85.0),
    )
    assertEquals(listOf("r1", "r3", "r4"), resolvedWithConfigs.map { it.id })
    assertEquals(77.0, resolvedWithConfigs[1].threshold, 1e-6)
    assertEquals(82.0, resolvedWithConfigs[1].thresholdMax!!, 1e-6)
    assertEquals("fixed", resolvedWithConfigs[1].thresholdKind)
    assertNull(resolvedWithConfigs[1].configFieldId)
    assertEquals(75.0, resolvedWithConfigs[2].threshold, 1e-6)

    val resolvedWithoutConfigs = resolveFixedAlertRules(
      listOf(fixed, dutyRelative, motorRelative),
      refloatConfigValues = emptyMap(),
      motorConfigValues = emptyMap(),
    )
    assertEquals(listOf("r1"), resolvedWithoutConfigs.map { it.id })
    assertNotNull(resolveFixedAlertRule(fixed, emptyMap(), emptyMap()))
  }

  private fun withExtraKey(bytes: ByteArray): ByteArray =
    JSONObject(String(bytes, StandardCharsets.UTF_8))
      .put("unknownExtra", JSONArray(listOf(1, "two")))
      .toString()
      .toByteArray(StandardCharsets.UTF_8)

  private fun sampleColdState(): StandaloneColdState = StandaloneColdState(
    revision = 42L,
    generatedAtMs = 1_700_000_000_000L,
    selectedBoardId = "board-1",
    settings = StandaloneSettings(
      units = StandaloneUnits(distance = "mi", temperature = "fahrenheit", timeFormat = "12h"),
      pollRateHz = 10,
      autoRecording = false,
      socEstimateWindowSeconds = 30,
      movingSpeedThresholdKmh = 4.5,
      vescFaultCollectionEnabled = true,
      boardWarningsEnabled = false,
    ),
    boards = listOf(
      StandaloneBoard(
        id = "board-1",
        name = "Floatwheel",
        bleId = "AA:BB:CC:DD:EE:FF",
        transport = BoardTransport.Direct,
        linkIdentity = LinkIdentity(
          linkVersion = LinkIdentity.CURRENT_LINK_VERSION,
          hasBms = true,
          firmware = "6.05",
          refloatVersion = "Refloat 1.2.3",
          refloatBaseVersion = "1.2.3",
          controllerId = "00112233445566778899aabb",
        ),
        batteryConfig = StandaloneBatteryConfig.Preset("molicel-p42a", seriesCount = 20, parallelCount = 2),
        lastBattery = StandaloneLastBattery(percent = 84.5, voltage = 80.2, at = 1_700_000_000_000L),
        alertRules = listOf(
          StandaloneAlertRule("r-speed", "speed", 32.0, 38.0, "geiger:soft", repeatEverySeconds = null),
          StandaloneAlertRule("r-bat", "battery", 20.0, null, "beep:2", repeatEverySeconds = 30L),
        ),
      ),
      StandaloneBoard(
        id = "board-2",
        name = "PintV",
        bleId = null,
        transport = BoardTransport.Can(12),
        linkIdentity = LinkIdentity(
          linkVersion = LinkIdentity.CURRENT_LINK_VERSION,
          hasBms = false,
          firmware = "6.02",
          refloatVersion = "Refloat 1.1.0",
          refloatBaseVersion = "1.1.0",
          controllerId = null,
        ),
        batteryConfig = StandaloneBatteryConfig.Manual(minVoltage = 45.0, maxVoltage = 63.0),
        lastBattery = null,
        alertRules = emptyList(),
      ),
    ),
  )

  private fun sampleRideBatch(clockOffsetMs: Long): StandaloneRideBatch {
    val minuteStart = 1_700_000_040_000L
    val sample = TelemetrySample(
      capturedAtMs = minuteStart + 1_000L,
      elapsedRealtimeMs = 1_000L,
      canId = null,
      flags = TELEMETRY_FLAG_KEYFRAME,
      values = List(TELEMETRY_CHUNK_VALUE_COLUMNS) { if (it == 0) 2000L else null },
    )
    val fix = RideTrackFix(minuteStart + 2_000L, 520_000_000, 210_000_000, 400, 350, 18000, 10_000)
    return StandaloneRideBatch(
      batchId = "batch-abc",
      boardId = "board-1",
      controllerId = "00112233445566778899aabb",
      clockOffsetMs = clockOffsetMs,
      telemetryChunks = listOf(StandaloneMinuteChunk(minuteStart, TelemetryChunkCodec.VERSION, TelemetryChunkCodec.encode(listOf(sample)))),
      rideTrackChunks = listOf(StandaloneMinuteChunk(minuteStart, RideTrackChunkCodec.VERSION, RideTrackChunkCodec.encode(listOf(fix)))),
      markers = listOf(StandaloneRideMarker(minuteStart + 500L, 500L, "recording_start", null, null)),
      faultOccurrences = listOf(VescFaultOccurrence("occ-1", "board-1", 3, minuteStart + 3_000L, minuteStart + 4_000L, null, false)),
      faultCaptures = listOf(
        StandaloneFaultCapture(
          capture = VescFaultCapture("occ-1", "board-1", minuteStart + 1_000L, minuteStart + 3_000L, 1),
          samples = listOf(VescFaultCaptureSample(minuteStart + 2_500L, 12.0, 0.4, 900.0, 79.0, 8.0, 15.0, 30.0, 36.0, 0.5, 0.1, 0.2, 3.2, 3.1, 1)),
        ),
      ),
      boardWarnings = listOf(
        StandaloneBoardWarning(
          kind = BoardWarningKind.CELL_SPREAD.wire,
          severity = BoardWarningSeverity.CRITICAL,
          firstDetectedAtMs = minuteStart + 5_000L,
          lastDetectedAtMs = minuteStart + 6_000L,
          payloadJson = """{"balancing":true,"charging":false,"peakSpread":0.52,"worstGroup":1}""",
        ),
      ),
      lastBattery = StandaloneLastBattery(72.0, 76.5, minuteStart + 7_000L),
      lastOdometer = StandaloneLastOdometer(54_321.5, minuteStart + 8_000L),
    )
  }
}
