package expo.modules.vescapecore.watch

import app.vescape.core.alerts.AlertRule
import app.vescape.core.config.BoardConfigValues
import app.vescape.core.config.MotorConfigValues
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.runtime.LinkIdentity
import app.vescape.core.standalone.ClockPing
import app.vescape.core.standalone.StandaloneBatteryConfig
import app.vescape.core.standalone.StandaloneColdStateCodec
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.computeClockOffsetMs
import expo.modules.vescapecore.database.AppSettings
import expo.modules.vescapecore.location.LegalPolicySpeeds
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/watch/WatchStandaloneColdStateTests.swift
 */
class WatchStandaloneConfigTest {
  @Test
  fun `builder pre-expands fixed rules with legal overlay and config-relative resolution`() = runBlocking {
    val settings = AppSettings(
      selectedBoardId = "board-b",
      distanceUnit = "mi",
      temperatureUnit = "fahrenheit",
      timeFormat = "12h",
      telemetryPollRateHz = 10,
      autoRecording = false,
      socEstimateWindowSeconds = 30,
      movingSpeedThresholdKmh = 4.0,
      vescFaultCollectionEnabled = true,
      boardWarningsEnabled = false,
      legalPolicy = mapOf("jurisdictionCode" to "DE"),
    )
    val boards = listOf(
      mapOf(
        "id" to "board-a",
        "name" to "Alpha",
        "deletedAt" to null,
        "legalMode" to mapOf("enabled" to false),
        "batteryConfig" to mapOf("mode" to "manual", "minVoltage" to 45.0, "maxVoltage" to 63.0),
        "link" to mapOf(
          "bleId" to "AA:AA:AA:AA:AA:AA",
          "transport" to "direct",
          "linkVersion" to LinkIdentity.CURRENT_LINK_VERSION,
          "hasBms" to false,
          "vescFirmwareVersion" to "6.05",
          "refloatVersion" to "Refloat 1.2.0",
          "refloatBaseVersion" to "1.2.0",
          "controllerId" to "ctrl-a",
        ),
      ),
      mapOf(
        "id" to "board-b",
        "name" to "Bravo",
        "deletedAt" to null,
        "legalMode" to mapOf("enabled" to true),
        "batteryConfig" to mapOf("mode" to "preset", "cellPresetId" to "molicel-p42a", "seriesCount" to 20, "parallelCount" to 2),
        "lastBattery" to mapOf("percent" to 81.5, "voltage" to 79.4, "at" to 1_700_000_000_000L),
        "link" to mapOf(
          "bleId" to "BB:BB:BB:BB:BB:BB",
          "transport" to 7,
          "linkVersion" to LinkIdentity.CURRENT_LINK_VERSION,
          "hasBms" to true,
          "vescFirmwareVersion" to "6.05",
          "refloatVersion" to "Refloat 1.2.1",
          "refloatBaseVersion" to "1.2.1",
          "controllerId" to "ctrl-b",
        ),
      ),
      mapOf(
        "id" to "board-unlinked",
        "name" to "Unlinked",
        "deletedAt" to null,
        "link" to null,
      ),
      mapOf(
        "id" to "board-deleted",
        "name" to "Deleted",
        "deletedAt" to 1_700_000_000_000L,
        "link" to mapOf("bleId" to "CC:CC:CC:CC:CC:CC", "transport" to "direct"),
      ),
    )

    val state = buildStandaloneColdState(
      settings = settings,
      boards = boards,
      legalSpeeds = { code -> if (code == "DE") LegalPolicySpeeds(18.0, 20.0) else null },
      enabledAlertRules = { boardId ->
        if (boardId == "board-b") {
          listOf(
            AlertRule(
              boardId = boardId,
              id = "duty-rel",
              controlId = "duty",
              threshold = 75.0,
              thresholdMax = 80.0,
              thresholdKind = "config-relative",
              configFieldId = "tiltback_duty",
              thresholdOffset = -5.0,
              thresholdMaxOffset = 0.0,
              enabled = true,
              spec = "geiger:soft",
              createdAt = 0L,
            ),
            AlertRule(
              boardId = boardId,
              id = "motor-missing",
              controlId = "motor-temp",
              threshold = 70.0,
              thresholdMax = null,
              thresholdKind = "config-relative",
              configFieldId = "l_temp_motor_start",
              thresholdOffset = -5.0,
              thresholdMaxOffset = null,
              enabled = true,
              spec = "beep:2",
              createdAt = 0L,
            ),
          )
        } else {
          emptyList()
        }
      },
      refloatConfigValues = { boardId -> if (boardId == "board-b") mapOf("tiltback_duty" to 0.85) else emptyMap() },
      motorConfigValues = { emptyMap() },
      revision = 5L,
      generatedAtMs = 1_700_000_123_000L,
    )

    assertEquals("board-b", state.selectedBoardId)
    assertEquals(listOf("board-b", "board-a"), state.boards.map { it.id })
    assertEquals("mi", state.settings.units.distance)
    assertEquals("fahrenheit", state.settings.units.temperature)
    assertEquals("12h", state.settings.units.timeFormat)
    assertEquals(10, state.settings.pollRateHz)
    assertEquals(false, state.settings.autoRecording)
    assertEquals(30, state.settings.socEstimateWindowSeconds)
    assertEquals(4.0, state.settings.movingSpeedThresholdKmh, 1e-6)
    assertEquals(true, state.settings.vescFaultCollectionEnabled)
    assertEquals(false, state.settings.boardWarningsEnabled)

    val selected = state.boards.first()
    assertEquals("BB:BB:BB:BB:BB:BB", selected.bleId)
    assertEquals(BoardTransport.Can(7), selected.transport)
    assertEquals("ctrl-b", selected.controllerId)
    assertEquals(StandaloneBatteryConfig.Preset("molicel-p42a", 20, 2), selected.batteryConfig)
    assertEquals(81.5, selected.lastBattery?.percent!!, 1e-6)

    assertEquals(listOf("duty-rel", "native:legal-mode:speed"), selected.alertRules.map { it.id })
    assertEquals(80.0, selected.alertRules[0].threshold, 1e-6)
    assertEquals(85.0, selected.alertRules[0].thresholdMax!!, 1e-6)
    assertEquals(18.0, selected.alertRules[1].threshold, 1e-6)
    assertEquals(20.0, selected.alertRules[1].thresholdMax!!, 1e-6)
  }

  @Test
  fun `builder isolates unreadable board config per board and reports errors`() = runBlocking {
    val boards = listOf(
      mapOf(
        "id" to "board-bad",
        "name" to "Corrupt",
        "deletedAt" to null,
        "link" to mapOf("bleId" to "AA:AA:AA:AA:AA:AA", "transport" to "direct"),
      ),
      mapOf(
        "id" to "board-good",
        "name" to "Healthy",
        "deletedAt" to null,
        "link" to mapOf("bleId" to "BB:BB:BB:BB:BB:BB", "transport" to "direct"),
      ),
    )
    val reported = mutableListOf<String>()

    val state = buildStandaloneColdState(
      settings = AppSettings(selectedBoardId = "board-good"),
      boards = boards,
      legalSpeeds = { null },
      enabledAlertRules = { boardId ->
        listOf(
          AlertRule(
            boardId = boardId,
            id = "fixed-$boardId",
            controlId = "speed",
            threshold = 30.0,
            thresholdMax = null,
            enabled = true,
            spec = "beep:1",
            createdAt = 0L,
          ),
          AlertRule(
            boardId = boardId,
            id = "duty-$boardId",
            controlId = "duty",
            threshold = 75.0,
            thresholdMax = null,
            thresholdKind = "config-relative",
            configFieldId = "tiltback_duty",
            thresholdOffset = -5.0,
            thresholdMaxOffset = null,
            enabled = true,
            spec = "geiger:soft",
            createdAt = 0L,
          ),
          AlertRule(
            boardId = boardId,
            id = "motor-$boardId",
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
          ),
        )
      },
      refloatConfigValues = { boardId ->
        if (boardId == "board-bad") {
          BoardConfigValues.lastKnown(boardId, "1.2.0", 0L, "{not-json", null, null).values
        } else {
          mapOf("tiltback_duty" to 0.85)
        }
      },
      motorConfigValues = { boardId ->
        if (boardId == "board-bad") {
          MotorConfigValues.lastKnown(boardId, 1L, "6.05", 0L, "{not-json").values
        } else {
          mapOf("l_temp_motor_start" to 85.0)
        }
      },
      revision = 1L,
      generatedAtMs = 1_700_000_000_000L,
      onConfigReadError = { op, _ -> reported.add(op) },
    )

    assertEquals(listOf("standalone_cold_state_refloat_config_read", "standalone_cold_state_motor_config_read"), reported)
    val bad = state.boards.first { it.id == "board-bad" }
    val good = state.boards.first { it.id == "board-good" }
    assertEquals(listOf("fixed-board-bad"), bad.alertRules.map { it.id })
    assertEquals(listOf("fixed-board-good", "duty-board-good", "motor-board-good"), good.alertRules.map { it.id })
    assertEquals(80.0, good.alertRules[1].threshold, 1e-6)
    assertEquals(75.0, good.alertRules[2].threshold, 1e-6)
  }

  @Test
  fun `pusher deduplicates unchanged content retries after failure and logs cap drops`() {
    var pollRate = 20
    var extraBoards = 0
    var failing = false
    val written = mutableListOf<ByteArray>()
    val events = mutableListOf<Pair<String, Map<String, Any?>>>()
    var now = 1_700_000_000_000L

    val pusher = WatchStandaloneConfigPusher(
      load = { revision, generatedAtMs ->
        val boards = (0..extraBoards).map { i ->
          mapOf(
            "id" to "board-$i",
            "name" to "Board $i",
            "deletedAt" to null,
            "link" to mapOf("bleId" to "AA:BB:CC:DD:EE:0$i", "transport" to "direct"),
          )
        }
        buildStandaloneColdState(
          settings = AppSettings(selectedBoardId = "board-0", telemetryPollRateHz = pollRate),
          boards = boards,
          legalSpeeds = { null },
          enabledAlertRules = { emptyList() },
          refloatConfigValues = { emptyMap() },
          motorConfigValues = { emptyMap() },
          revision = revision,
          generatedAtMs = generatedAtMs,
        )
      },
      write = { bytes ->
        if (failing) error("wear unavailable")
        written.add(bytes)
      },
      scope = CoroutineScope(Dispatchers.Unconfined),
      record = { name, props -> events.add(name to props) },
      nowMs = { now },
      maxBytes = 500,
    )

    pusher.push()
    pusher.push()
    assertEquals(1, written.size)

    failing = true
    pollRate = 10
    now += 1_000L
    pusher.push()
    assertEquals(1, written.size)
    assertEquals(listOf("standalone_cold_state_push_failed"), events.map { it.first })

    failing = false
    now += 1_000L
    pusher.push()
    assertEquals(2, written.size)
    val firstRev = StandaloneColdStateCodec.decode(written[0]).revision
    val secondRev = StandaloneColdStateCodec.decode(written[1]).revision
    assertTrue(secondRev > firstRev)

    extraBoards = 8
    now += 1_000L
    pusher.push()
    assertEquals(3, written.size)
    assertTrue(events.any { it.first == "standalone_cold_state_cap" })
    val capped = StandaloneColdStateCodec.decode(written[2])
    assertTrue(capped.boards.any { it.id == "board-0" })
    assertTrue(capped.boards.size < 9)
  }

  @Test
  fun `handleStandaloneClockPing replies with ClockPong and rejects invalid payloads`() {
    val pingBytes = StandaloneMessageCodec.encodeClockPing(ClockPing(watchSentAtMs = 10_000L))
    val pongBytes = handleStandaloneClockPing(pingBytes, nowMs = { 15_100L })
    assertNotNull(pongBytes)
    val pong = StandaloneMessageCodec.decodeClockPong(pongBytes!!)
    assertEquals(10_000L, pong.watchSentAtMs)
    assertEquals(15_100L, pong.phoneAtMs)
    assertEquals(5_000L, computeClockOffsetMs(pong.watchSentAtMs, watchReceivedAtMs = 10_200L, phoneAtMs = pong.phoneAtMs))

    assertNull(handleStandaloneClockPing("not json".toByteArray()))
  }
}
