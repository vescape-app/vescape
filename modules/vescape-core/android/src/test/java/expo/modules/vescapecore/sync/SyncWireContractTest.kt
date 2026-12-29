package expo.modules.vescapecore.sync

import expo.modules.vescapecore.database.AccessoryBrakeLightEntity
import expo.modules.vescapecore.database.AccessoryCapabilitySettingsEntity
import expo.modules.vescapecore.database.AccessoryGroundClearanceEntity
import expo.modules.vescapecore.database.AlertRuleEntity
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.BoardConfigRevisionEntity
import expo.modules.vescapecore.database.BoardConfigSchemaEntity
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.BoardSettingEntity
import expo.modules.vescapecore.database.BoardWarningEntity
import expo.modules.vescapecore.database.DiagnosticEventEntity
import expo.modules.vescapecore.database.FavoriteEntity
import expo.modules.vescapecore.database.PlaceEntity
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.SavedAccessoryEntity
import expo.modules.vescapecore.database.SyncActionEntity
import expo.modules.vescapecore.database.TelemetryMarkerEntity
import expo.modules.vescapecore.database.TelemetryMinuteBucketEntity
import expo.modules.vescapecore.database.TuneProfileEntity
import expo.modules.vescapecore.database.VescFaultCaptureEntity
import expo.modules.vescapecore.database.VescFaultCaptureSampleEntity
import expo.modules.vescapecore.database.VescFaultOccurrenceEntity
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/sync/SyncWireContractTests.swift
 */
class SyncWireContractTest {
  private fun loadFixture(): JSONObject {
    val stream = checkNotNull(javaClass.classLoader?.getResourceAsStream("sync-batch-contract.json")) {
      "sync-batch-contract.json not found on test classpath"
    }
    return JSONObject(stream.bufferedReader().use { it.readText() })
  }

  private fun assertJsonEquals(expected: Any?, actual: Any?, path: String = "$") {
    when (expected) {
      JSONObject.NULL, null -> assertTrue("$path expected null, got $actual", actual == null || actual == JSONObject.NULL)
      is JSONObject -> {
        assertTrue("$path expected JSONObject, got $actual", actual is JSONObject)
        val act = actual as JSONObject
        assertEquals("$path key count mismatch", expected.length(), act.length())
        val keys = expected.keys()
        while (keys.hasNext()) {
          val key = keys.next()
          assertTrue("$path missing key $key", act.has(key))
          assertJsonEquals(expected.get(key), act.get(key), "$path.$key")
        }
      }
      is JSONArray -> {
        assertTrue("$path expected JSONArray, got $actual", actual is JSONArray)
        val act = actual as JSONArray
        assertEquals("$path array length mismatch", expected.length(), act.length())
        for (i in 0 until expected.length()) {
          assertJsonEquals(expected.get(i), act.get(i), "$path[$i]")
        }
      }
      is Number -> {
        assertTrue("$path expected Number, got $actual", actual is Number)
        assertEquals("$path numeric mismatch", expected.toDouble(), (actual as Number).toDouble(), 1e-9)
      }
      else -> assertEquals("$path mismatch", expected, actual)
    }
  }

  private val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"

  private fun pendingTables(sendsBase: Boolean): List<SyncPendingTable> {
    return listOf(
      SyncPendingTable(
        SyncTable.APP_SETTINGS,
        listOf(SyncPendingRow(1, SyncWire.appSetting(AppSettingEntity("units", "\"metric\"", 1000)))),
      ),
      SyncPendingTable(
        SyncTable.BOARDS,
        listOf(
          SyncPendingRow(
            2,
            SyncWire.board(BoardEntity(boardId, "Onewheel", "AA:BB:CC:DD:EE:FF", 500, null).also { it.updatedAt = 1000 }),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.BOARD_SETTINGS,
        listOf(SyncPendingRow(3, SyncWire.boardSetting(BoardSettingEntity(boardId, "topSpeedKmh", "42", 1000)))),
      ),
      SyncPendingTable(
        SyncTable.BOARD_WARNINGS,
        listOf(
          SyncPendingRow(
            4,
            SyncWire.boardWarning(
              BoardWarningEntity(boardId, "battery-sag", "warning", 800, 1000, """{"sagMv":300}""").also {
                it.updatedAt = 1000
              },
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.ALERTS,
        listOf(
          SyncPendingRow(
            5,
            SyncWire.alert(
              AlertRuleEntity(
                boardId = boardId,
                id = "alert-1",
                controlId = "speed",
                threshold = 32.5,
                thresholdMax = null,
                thresholdKind = "fixed",
                configFieldId = null,
                thresholdOffset = null,
                thresholdMaxOffset = null,
                enabled = true,
                spec = """{"sound":"chime","beepCount":1}""",
                createdAt = 900,
                repeatEverySeconds = null,
              ).also { it.updatedAt = 1000 },
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.TUNE_PROFILES,
        listOf(
          SyncPendingRow(
            6,
            SyncWire.tuneProfile(
              TuneProfileEntity("tune-1", boardId, "6.2", "Mellow", "sliders-horizontal", "purple", """{"a":1}""", 900, 1000),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.PLACES,
        listOf(
          SyncPendingRow(
            7,
            SyncWire.place(
              PlaceEntity("zone-1", "home", "Home", "home", 521234567, 210987654, true, 250, 900, 1000),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.FAVORITES,
        listOf(
          SyncPendingRow(
            8,
            SyncWire.favorite(
              FavoriteEntity("favorite-1", boardId, "Coast run", 60000, 120000, 900, 1000, 118, 98, 124611, 59600, 3704, 4010, 48900),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.BOARD_CONFIG_SCHEMAS,
        listOf(
          SyncPendingRow(
            1,
            SyncWire.boardConfigSchema(
              BoardConfigSchemaEntity("b5d0e1f2a3c4", "<ConfigParams><SerOrder/></ConfigParams>", 900),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.BOARD_CONFIG_REVISIONS,
        listOf(
          SyncPendingRow(
            1,
            SyncWire.boardConfigRevision(
              BoardConfigRevisionEntity(
                id = 1,
                boardId = boardId,
                refloatVersion = "1.1.2",
                schemaHash = "b5d0e1f2a3c4",
                packageSignature = -1234567890123L,
                rawConfig = byteArrayOf(1, 2, 3, 4),
                source = "read",
                changesJson = "[]",
                tuneProfileId = "tune-1",
                createdAt = 950,
                uuid = "0e2a7c1b-3d4f-4a5b-8c6d-7e8f9a0b1c2d",
              ),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.ACCESSORIES,
        listOf(
          SyncPendingRow(
            9,
            SyncWire.accessory(
              SavedAccessoryEntity(
                "acc-1",
                "Rear light",
                "1.0.3",
                2,
                "11:22:33:44:55:66",
                """["brakeLight","groundClearance"]""",
                700,
                1000,
              ).also { it.updatedAt = 1000 },
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.ACCESSORY_BRAKE_LIGHT,
        listOf(
          SyncPendingRow(
            10,
            SyncWire.accessoryBrakeLight(
              AccessoryBrakeLightEntity("acc-1", "brake-1", 3, "dim").also { it.updatedAt = 1000 },
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.ACCESSORY_CAPABILITY_SETTINGS,
        listOf(
          SyncPendingRow(
            11,
            SyncWire.accessoryCapabilitySettings(
              AccessoryCapabilitySettingsEntity("acc-1", "brake-1", true, 20.5).also { it.updatedAt = 1000 },
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.ACCESSORY_GROUND_CLEARANCE,
        listOf(
          SyncPendingRow(
            12,
            SyncWire.accessoryGroundClearance(
              AccessoryGroundClearanceEntity("acc-1", "clearance-1", 4.5, 12.0, "front", 80, 1000),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.TELEMETRY_CHUNKS,
        listOf(
          SyncPendingRow(
            13,
            SyncWire.minuteChunk(
              SyncTable.TELEMETRY_CHUNKS,
              SyncMinuteChunk(
                boardId = boardId,
                minuteStartMs = 60000,
                codecVersion = 1,
                sampleCount = 3,
                firstAtMs = 60100,
                lastAtMs = 89900,
                payload = "VESCAPE".toByteArray(Charsets.UTF_8),
                updatedAt = 90000,
                baseUpdatedAt = 80000,
              ),
              sendsBase,
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.RIDE_TRACK_CHUNKS,
        listOf(
          SyncPendingRow(
            13,
            SyncWire.minuteChunk(
              SyncTable.RIDE_TRACK_CHUNKS,
              SyncMinuteChunk(
                boardId = boardId,
                minuteStartMs = 0,
                codecVersion = 1,
                sampleCount = 3,
                firstAtMs = 57500,
                lastAtMs = 59500,
                payload = "TRACK".toByteArray(Charsets.UTF_8),
                updatedAt = 90000,
              ),
              sendsBase,
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.RIDE_TRACK_POINTS,
        listOf(
          SyncPendingRow(
            1,
            SyncWire.rideTrackPoint(
              RideTrackPoint(
                id = 1,
                boardId = boardId,
                fixAtMs = 60500,
                latitudeE7 = 511236615,
                longitudeE7 = 170112050,
                accuracyCm = 510,
                gpsSpeedCentiMps = 931,
                bearingCentiDeg = 14890,
                altitudeCm = 16000,
              ),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.TELEMETRY_MINUTE_BUCKETS,
        listOf(
          SyncPendingRow(
            14,
            SyncWire.telemetryMinuteBucket(
              TelemetryMinuteBucketEntity(
                bucketStartMs = 60000,
                boardId = boardId,
                sampleCount = 30,
                firstSampleAtMs = 60100,
                lastSampleAtMs = 89900,
                sumAbsSpeedCentiKmh = 111240,
                movingSpeedSampleCount = 28,
                sumMovingAbsSpeedCentiKmh = 110000,
                maxAbsSpeedCentiKmh = 3708,
                minBatteryVoltageMv = 76500,
                maxMotorCurrentAbsMa = 6900,
                maxBatteryCurrentAbsMa = 2500,
                batteryUsedWhMilli = 12400,
                batteryRegenWhMilli = 900,
                maxDutyAbsPermille = 690,
                firstOdometerCm = 257393,
                lastOdometerCm = 289112,
                gpsPointCount = 25,
                preciseGpsPointCount = 20,
                gpsDistanceCm = 31719,
                maxGpsSpeedCentiMps = 931,
                maxTempMosfetDeciC = 320,
                maxTempMotorDeciC = 280,
                firstLatitudeE7 = 511236615,
                firstLongitudeE7 = 170112050,
                firstMovingAtMs = 60200,
                lastMovingAtMs = 89800,
                routePreview = "_p~iF~ps|U_ulLnnqC",
              ).also { it.updatedAt = 90000 },
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.TELEMETRY_MARKERS,
        listOf(
          SyncPendingRow(
            1,
            SyncWire.telemetryMarker(
              TelemetryMarkerEntity(1, 61000, 60000, "gap", boardId, "signal lost", 4000),
            ),
          ),
          SyncPendingRow(
            2,
            SyncWire.telemetryMarker(
              TelemetryMarkerEntity(2, 61000, 60000, "recording-started", "", null, null),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.DIAGNOSTIC_EVENTS,
        listOf(
          SyncPendingRow(
            1,
            SyncWire.diagnosticEvent(
              DiagnosticEventEntity(1, 1000, 60000, "ble_connect", "connect", "start", boardId, null, """{"rssi":-60}"""),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.VESC_FAULT_OCCURRENCES,
        listOf(
          SyncPendingRow(
            13,
            SyncWire.vescFaultOccurrence(
              VescFaultOccurrenceEntity("fault-1", boardId, 25, 900, 1000, null, false).also { it.updatedAt = 1000 },
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.VESC_FAULT_CAPTURES,
        listOf(
          SyncPendingRow(
            14,
            SyncWire.vescFaultCapture(
              VescFaultCaptureEntity("fault-1", boardId, 400, 900, 2).also { it.updatedAt = 1000 },
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.VESC_FAULT_CAPTURE_SAMPLES,
        listOf(
          SyncPendingRow(
            1,
            SyncWire.vescFaultCaptureSample(
              VescFaultCaptureSampleEntity(
                id = 1,
                occurrenceId = "fault-1",
                capturedAtMs = 800,
                speed = 37.08,
                dutyCycle = 0.69,
                erpm = 10181.0,
                batteryVoltage = 78.9,
                batteryCurrent = 25.5,
                motorCurrent = 69.25,
                tempMosfet = 32.5,
                tempMotor = 28.25,
                pitch = 0.4,
                roll = 1.3,
                balancePitch = 0.6,
                adc1 = 3.12,
                adc2 = 3.18,
                state = 3,
              ),
            ),
          ),
        ),
      ),
      SyncPendingTable(
        SyncTable.DELETE_ACTIONS,
        listOf(
          SyncPendingRow(1, SyncWire.deleteAction(SyncActionEntity(1, "accessoryGroundClearance", "acc-1", "clearance-removed", null, null, null, 1000))),
          SyncPendingRow(2, SyncWire.deleteAction(SyncActionEntity(2, "appSetting", null, "setting-removed", null, null, null, 1000))),
          SyncPendingRow(3, SyncWire.deleteAction(SyncActionEntity(3, "telemetryRange", null, null, "unowned", 500000, 560000, 700000))),
          SyncPendingRow(4, SyncWire.deleteAction(SyncActionEntity(4, "telemetryRange", boardId, null, "board", 500000, 560000, 700000))),
        ),
      ),
    )
  }

  private fun assertBatchMatches(fixture: JSONObject, sendsBase: Boolean) {
    val built = SyncBatchBuilder.build(pendingTables(sendsBase))
    assertTrue(built is SyncBatchBuild.Ready)
    val actual = JSONObject((built as SyncBatchBuild.Ready).body)

    for (table in SyncTable.entries) {
      assertTrue("actual missing ${table.wire}", actual.has(table.wire))
      assertJsonEquals(fixture.get(table.wire), actual.get(table.wire), "$.${table.wire}")
    }
    assertEquals(SyncTable.entries.size, actual.length())
  }

  @Test
  fun `encodes all tables and deleteActions matching shared sync-batch-contract fixture`() =
    assertBatchMatches(loadFixture(), sendsBase = true)

  @Test
  fun `a server without chunkBase receives the batch older apps send`() {
    val fixture = loadFixture()
    for (table in listOf(SyncTable.TELEMETRY_CHUNKS, SyncTable.RIDE_TRACK_CHUNKS)) {
      fixture.getJSONArray(table.wire).getJSONObject(0).remove("baseUpdatedAt")
    }
    assertBatchMatches(fixture, sendsBase = false)
  }

  @Test
  fun `push reply reads conflicts, tolerates unknown keys and refuses malformed conflicts`() {
    assertEquals(SyncPushReply(mapOf(SyncTable.BOARDS to 1), emptySet(), chunkBase = false), SyncAccepted.parse("""{"accepted":{"boards":1}}"""))
    assertEquals(
      SyncPushReply(
        mapOf(SyncTable.TELEMETRY_CHUNKS to 2),
        setOf(SyncChunkKey(SyncTable.TELEMETRY_CHUNKS, "b", 60000), SyncChunkKey(SyncTable.RIDE_TRACK_CHUNKS, "b", 0)),
        chunkBase = true,
      ),
      SyncAccepted.parse(
        """{"accepted":{"telemetryChunks":2},"chunkBase":true,"future":1,"chunkConflicts":{"futureChunks":7,""" +
          """"telemetryChunks":[{"boardId":"b","minuteStartMs":60000,"extra":1}],"rideTrackChunks":[{"boardId":"b","minuteStartMs":0}]}}""",
      ),
    )
    val malformed = listOf(
      "null", "[]", "1", """{"telemetryChunks":{}}""", """{"telemetryChunks":null}""", """{"telemetryChunks":[1]}""",
      """{"telemetryChunks":[{"boardId":"b"}]}""", """{"telemetryChunks":[{"boardId":1,"minuteStartMs":0}]}""",
      """{"rideTrackChunks":[{"boardId":"b","minuteStartMs":"0"}]}""", """{"rideTrackChunks":[{"boardId":"b","minuteStartMs":0.5}]}""",
      """{"rideTrackChunks":[{"boardId":"b","minuteStartMs":true}]}""",
    )
    for (conflicts in malformed) {
      assertNull(conflicts, SyncAccepted.parse("""{"accepted":{},"chunkConflicts":$conflicts}"""))
    }
  }

  @Test
  fun `batch builder stops at truncated parent table and detects oversized single row`() {
    val boards = SyncPendingTable(
      SyncTable.BOARDS,
      listOf(
        SyncPendingRow(1, """{"id":"b1"}"""),
        SyncPendingRow(2, """{"id":"b2","pad":"${"x".repeat(80)}"}"""),
      ),
    )
    val settings = SyncPendingTable(
      SyncTable.BOARD_SETTINGS,
      listOf(SyncPendingRow(3, """{"boardId":"b2","key":"k"}""")),
    )

    val truncated = SyncBatchBuilder.build(listOf(settings, boards), rowCap = 100, byteCap = 60)
    assertTrue(truncated is SyncBatchBuild.Ready)
    val ready = truncated as SyncBatchBuild.Ready
    assertEquals(mapOf(SyncTable.BOARDS to 1), ready.counts)
    assertEquals(mapOf(SyncTable.BOARDS to 1L), ready.advances)

    val oversized = SyncBatchBuilder.build(
      listOf(SyncPendingTable(SyncTable.BOARD_CONFIG_SCHEMAS, listOf(SyncPendingRow(7, """{"x":"${"a".repeat(200)}"}""")))),
      rowCap = 100,
      byteCap = 100,
    )
    assertTrue(oversized is SyncBatchBuild.RowTooLarge)
    assertEquals(SyncTable.BOARD_CONFIG_SCHEMAS, (oversized as SyncBatchBuild.RowTooLarge).table)
    assertEquals(7L, oversized.cursor)
  }

  @Test
  fun `policy classifies HTTP statuses, Retry-After, backoff, and post-deletion 401 and 403`() {
    assertEquals(SyncResponse.Accepted("{}"), SyncPolicy.classifyHttp(200, "{}"))
    assertEquals(SyncResponse.Unauthorized(false), SyncPolicy.classifyHttp(401, ""))
    assertEquals(SyncResponse.Unauthorized(true), SyncPolicy.classifyHttp(401, "", accountDeleting = true))
    assertEquals(SyncResponse.Unauthorized(true), SyncPolicy.classifyHttp(403, "", accountDeleting = true))
    assertEquals(SyncResponse.Invalid(403, "forbidden"), SyncPolicy.classifyHttp(403, """{"error":"forbidden"}"""))
    assertEquals(SyncResponse.Invalid(400, "invalid-request"), SyncPolicy.classifyHttp(400, """{"error":"invalid-request"}"""))
    assertEquals(SyncResponse.Transient("http 409"), SyncPolicy.classifyHttp(409, """{"error":"dependency-conflict"}"""))
    assertEquals(SyncResponse.Invalid(422, "unprocessable"), SyncPolicy.classifyHttp(422, """{"error":"unprocessable"}"""))
    assertEquals(SyncResponse.TooLarge, SyncPolicy.classifyHttp(413, """{"error":"batch-too-large"}"""))
    assertEquals(
      SyncResponse.RateLimited(120_000L),
      SyncPolicy.classifyHttp(429, "", mapOf("Retry-After" to "120")),
    )
    assertEquals(
      SyncResponse.RateLimited(SyncPolicy.BACKOFF_START_MS),
      SyncPolicy.classifyHttp(429, "", mapOf("Retry-After" to "0")),
    )
    assertEquals(
      SyncResponse.RateLimited(SyncPolicy.BACKOFF_START_MS),
      SyncPolicy.classifyHttp(429, "", mapOf("Retry-After" to "5")),
    )
    assertEquals(SyncResponse.Transient("http 503"), SyncPolicy.classifyHttp(503, ""))

    assertEquals(30_000L, SyncPolicy.nextBackoffMs(0L))
    assertEquals(60_000L, SyncPolicy.nextBackoffMs(30_000L))
    assertEquals(900_000L, SyncPolicy.nextBackoffMs(600_000L))
    assertEquals(900_000L, SyncPolicy.nextBackoffMs(900_000L))
  }
}
