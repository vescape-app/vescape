package expo.modules.vescapecore.sync

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useWriterConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescapeRoomDatabase
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinatorTests.swift
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SyncCoordinatorTest {
  private class FakeSyncServer {
    val receivedBatches = mutableListOf<JSONObject>()
    var handler: ((JSONObject) -> SyncResponse)? = null

    fun transport(): SyncTransport = SyncTransport { body ->
      val json = JSONObject(body)
      receivedBatches.add(json)
      handler?.invoke(json) ?: acceptAll(json)
    }

    fun acceptAll(json: JSONObject): SyncResponse {
      val accepted = JSONObject()
      for (table in SyncTable.entries) {
        val count = json.optJSONArray(table.wire)?.length() ?: 0
        accepted.put(table.wire, count)
      }
      return SyncResponse.Accepted(JSONObject().put("accepted", accepted).toString())
    }
  }

  private lateinit var db: VescapeRoomDatabase
  private lateinit var fence: DatabaseReplacementFence
  private lateinit var store: SyncStore
  private lateinit var server: FakeSyncServer
  private var nowMs: Long = 10_000L
  private var env = SyncEnvironment(
    ridingSamples = false,
    online = true,
    wifiOnly = false,
    onWifi = true,
    credentialReady = true,
    onlineBlocked = false,
  )
  private var storageFailed = false
  private val recordedFailures = mutableListOf<Pair<SyncPauseReason, String>>()

  @Before
  fun setUp() {
    val context = RuntimeEnvironment.getApplication()
    db = Room.inMemoryDatabaseBuilder(context, VescapeRoomDatabase::class.java)
      .setDriver(BundledSQLiteDriver())
      .addCallback(SyncSchema.onCreate)
      .build()
    fence = DatabaseReplacementFence()
    store = SyncStore(databaseProvider = { db }, fence = fence)
    server = FakeSyncServer()
    nowMs = 10_000L
    storageFailed = false
    recordedFailures.clear()
    env = SyncEnvironment(
      ridingSamples = false,
      online = true,
      wifiOnly = false,
      onWifi = true,
      credentialReady = true,
      onlineBlocked = false,
    )
  }

  @After
  fun tearDown() {
    db.close()
  }

  private fun coordinator(): SyncCoordinator = SyncCoordinator(
    store = store,
    transportProvider = { server.transport() },
    environmentProvider = { env.copy(wifiOnly = store.readSyncWifiOnly()) },
    clock = { nowMs },
    storageFailed = { storageFailed },
    recordFailure = { reason, detail -> recordedFailures.add(reason to detail) },
  )

  @Test
  fun `drains entities including tombstoned boards, excludes local-only app settings, and advances cursors accurately`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 1000)")
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('maintenanceJob.cleanup', '1', 1000)")
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncWifiOnly', 'false', 1000)")
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncChoicePrompted', 'true', 1000)")
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'Tombstoned', NULL, 500, 900)")
      w.execSQL("INSERT INTO board_settings (board_id, key, value_json, updated_at) VALUES ('board-1', 'topSpeedKmh', '42', 1000)")
      w.execSQL("INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('favorite', NULL, 'fav-1', NULL, NULL, NULL, 1100)")
    }

    val coord = coordinator()
    val pass = coord.drainOnce()
    assertTrue(pass is SyncPass.Sent)
    assertEquals(4, (pass as SyncPass.Sent).rowCount)
    assertFalse(pass.morePending)

    val batch = server.receivedBatches.single()
    assertEquals(1, batch.getJSONArray("appSettings").length())
    assertEquals("units", batch.getJSONArray("appSettings").getJSONObject(0).getString("key"))
    assertEquals(900L, batch.getJSONArray("boards").getJSONObject(0).getLong("deletedAt"))
    assertEquals(1, batch.getJSONArray("boardSettings").length())
    assertEquals(1, batch.getJSONArray("deleteActions").length())
    assertEquals(0, store.pendingCount())
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)
  }

  @Test
  fun `mid-flight restore drops cursor commit via DatabaseReplacementFence`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }

    server.handler = { json ->
      runBlocking { fence.fence {} }
      server.acceptAll(json)
    }

    val coord = coordinator()
    val pass = coord.drainOnce()
    assertEquals(SyncPass.Idle, pass)
    assertEquals(0L, store.readCursor(SyncTable.BOARDS))
    assertEquals(1, store.pendingCount())
  }

  @Test
  fun `cursor advances only to rows actually sent when new writes land mid-flight`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }

    server.handler = { json ->
      runBlocking {
        db.useWriterConnection { w ->
          w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-2', 'XR', NULL, 600, NULL)")
        }
      }
      server.acceptAll(json)
    }

    val coord = coordinator()
    val first = coord.drainOnce()
    assertTrue(first is SyncPass.Sent)
    assertTrue((first as SyncPass.Sent).morePending)
    assertEquals(1, store.pendingCount())

    server.handler = null
    val second = coord.drainOnce()
    assertTrue(second is SyncPass.Sent)
    assertFalse((second as SyncPass.Sent).morePending)
    assertEquals(0, store.pendingCount())
  }

  @Test
  fun `413 shrinks batch and retries, 429 honours Retry-After, 5xx and 409 back off, and 400 pauses with diagnostic`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-2', 'XR', NULL, 600, NULL)")
    }

    val coord = coordinator()

    server.handler = { SyncResponse.TooLarge }
    assertEquals(SyncPass.Retry, coord.drainOnce())

    server.handler = { SyncResponse.RateLimited(45_000L) }
    assertEquals(SyncPass.Waiting(nowMs + 45_000L), coord.drainOnce())
    nowMs += 45_000L

    server.handler = { SyncResponse.Transient("http 503") }
    assertEquals(SyncPass.Waiting(nowMs + 30_000L), coord.drainOnce())
    nowMs += 30_000L
    server.handler = { SyncPolicy.classifyHttp(409, """{"error":"dependency-conflict"}""") }
    assertEquals(SyncPass.Waiting(nowMs + 60_000L), coord.drainOnce())
    nowMs += 60_000L

    server.handler = { SyncResponse.Invalid(400, "invalid-request") }
    assertEquals(SyncPass.Paused(SyncPauseReason.PROTOCOL), coord.drainOnce())
    assertEquals(1, recordedFailures.size)
    assertEquals(SyncPauseReason.PROTOCOL to "400:invalid-request", recordedFailures.single())
  }

  @Test
  fun `syncWifiOnly gates upload on cellular and resumes on wifi`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncWifiOnly', 'true', 1000)")
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    env = env.copy(onWifi = false)

    val coord = coordinator()
    val waiting = coord.drainOnce()
    assertTrue(waiting is SyncPass.Waiting)
    assertEquals(SyncActivity.WAITING_FOR_WIFI, coord.statusSnapshot().activity)
    assertTrue(server.receivedBatches.isEmpty())

    env = env.copy(onWifi = true)
    val sent = coord.drainOnce()
    assertTrue(sent is SyncPass.Sent)
    assertEquals(1, server.receivedBatches.size)
  }

  @Test
  fun `account switch resets binding and cursors, and account deletion teardown clears binding and ignores post-delete 401`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }

    val coord = coordinator()
    env = env.copy(online = false)
    coord.onCredentialProvisioned("acc-1", "https://api.vescape.app")
    coord.stop()
    assertEquals(SyncBinding("acc-1", "https://api.vescape.app", nowMs), store.readBinding())
    env = env.copy(online = true)
    assertTrue(coord.drainOnce() is SyncPass.Sent)
    assertTrue(store.readCursor(SyncTable.BOARDS) > 0L)

    env = env.copy(online = false)
    coord.onCredentialProvisioned("acc-2", "https://api.vescape.app")
    coord.stop()
    assertEquals("acc-2", store.readBinding()?.accountId)
    assertEquals(0L, store.readCursor(SyncTable.BOARDS))
    assertEquals(1, store.pendingCount())

    coord.teardownForAccountDeletion()
    assertNull(store.readBinding())
    assertEquals(0L, store.readCursor(SyncTable.BOARDS))
    env = env.copy(online = true)
    assertEquals(SyncPass.Idle, coord.drainOnce())
    assertTrue(recordedFailures.isEmpty())
  }

  @Test
  fun `skips drain when RecordingStorageFailure is active`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    storageFailed = true
    val coord = coordinator()
    assertEquals(SyncPass.Idle, coord.drainOnce())
    assertTrue(server.receivedBatches.isEmpty())
  }

  @Test
  fun `uploads all five telemetry tables with telemetryRange actions, advances diagnostic cursor, and tracks pending volume`() = runBlocking {
    val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('$boardId', 'GT', NULL, 500, NULL)")
      val boardKey = w.usePrepared("SELECT key FROM boards WHERE id = '$boardId'") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }
      w.usePrepared(
        "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) " +
          "VALUES (?, 60000, 1, 3, 60100, 89900, ?)",
      ) { stmt ->
        stmt.bindLong(1, boardKey)
        stmt.bindBlob(2, "VESCAPE".toByteArray(Charsets.UTF_8))
        stmt.step()
      }
      w.execSQL(
        "INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7, accuracy_cm, gps_speed_centi_mps, bearing_centi_deg, altitude_cm) " +
          "VALUES ($boardKey, 60500, 511236615, 170112050, 510, 931, 14890, 16000)",
      )
      w.execSQL(
        "INSERT INTO telemetry_minute_buckets (" +
          "bucket_start_ms, board_id, sample_count, first_sample_at_ms, last_sample_at_ms, sum_abs_speed_centi_kmh, " +
          "moving_speed_sample_count, sum_moving_abs_speed_centi_kmh, max_abs_speed_centi_kmh, min_battery_voltage_mv, " +
          "max_motor_current_abs_ma, max_battery_current_abs_ma, battery_used_wh_milli, battery_regen_wh_milli, " +
          "max_duty_abs_permille, first_odometer_cm, last_odometer_cm, gps_point_count, precise_gps_point_count, " +
          "gps_distance_cm, max_gps_speed_centi_mps, max_temp_mosfet_deci_c, max_temp_motor_deci_c, " +
          "first_latitude_e7, first_longitude_e7, first_moving_at_ms, last_moving_at_ms, route_preview" +
          ") VALUES (60000, '$boardId', 30, 60100, 89900, 111240, 28, 110000, 3708, 76500, 6900, 2500, 12400, 900, " +
          "690, 257393, 289112, 25, 20, 31719, 931, 320, 280, 511236615, 170112050, 60200, 89800, '_p~iF~ps|U_ulLnnqC')",
      )
      w.execSQL(
        "INSERT INTO telemetry_markers (occurred_at_ms, elapsed_realtime_ms, type, board_id, message, gap_ms) " +
          "VALUES (61000, 60000, 'recording-started', '', NULL, NULL)",
      )
      w.execSQL(
        "INSERT INTO diagnostic_events (occurred_at_ms, elapsed_realtime_ms, event_name, operation, phase, board_id, message, properties_json) " +
          "VALUES (1000, 60000, 'ble_connect', 'connect', 'start', '', NULL, '{\"rssi\":-60}')",
      )
      w.execSQL(
        "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) " +
          "VALUES ('telemetryRange', '$boardId', NULL, 'board', 500000, 560000, 1000)",
      )
    }

    val beforeSummary = store.pendingSummary()
    assertEquals(7, beforeSummary.pendingRows)
    assertTrue(beforeSummary.pendingBytes > 0L)

    val snapshots = mutableListOf<SyncStatusSnapshot>()
    val coord = coordinator()
    val unsub = coord.addListener { snapshots.add(it) }
    val pass = coord.drainOnce()
    unsub()

    assertEquals(SyncPass.Sent(7, morePending = false), pass)
    assertTrue(snapshots.any { it.syncing && it.totalRows == 7 && it.pendingBytes == beforeSummary.pendingBytes })

    val batch = server.receivedBatches.single()
    val chunk = batch.getJSONArray("telemetryChunks").getJSONObject(0)
    assertEquals(boardId, chunk.getString("boardId"))
    assertEquals("VkVTQ0FQRQ==", chunk.getString("payload"))
    assertTrue(chunk.getLong("updatedAt") > 0L)

    val track = batch.getJSONArray("rideTrackPoints").getJSONObject(0)
    assertEquals(boardId, track.getString("boardId"))
    assertEquals(60500L, track.getLong("fixAtMs"))

    val bucket = batch.getJSONArray("telemetryMinuteBuckets").getJSONObject(0)
    assertEquals(boardId, bucket.getString("boardId"))
    assertEquals("_p~iF~ps|U_ulLnnqC", bucket.getString("routePreview"))
    assertTrue(bucket.getLong("updatedAt") > 0L)

    val marker = batch.getJSONArray("telemetryMarkers").getJSONObject(0)
    assertTrue(marker.isNull("boardId"))

    val diagnostic = batch.getJSONArray("diagnosticEvents").getJSONObject(0)
    assertTrue(diagnostic.isNull("boardId"))

    val action = batch.getJSONArray("deleteActions").getJSONObject(0)
    assertEquals("telemetryRange", action.getString("target"))
    assertEquals("board", action.getString("scope"))
    assertEquals(boardId, action.getString("boardId"))

    assertTrue(store.readCursor(SyncTable.DIAGNOSTIC_EVENTS) > 0L)
    assertEquals(0, store.pendingCount())
    assertEquals(0L, store.pendingSummary().pendingBytes)
  }

  @Test
  fun `skips unowned chunks, tracks, and buckets without stalling cursors`() = runBlocking {
    val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    db.useWriterConnection { w ->
      w.usePrepared(
        "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) " +
          "VALUES (NULL, 60000, 1, 2, 60100, 60200, ?)",
      ) { stmt ->
        stmt.bindBlob(1, byteArrayOf(1, 2, 3))
        stmt.step()
      }
      w.execSQL(
        "INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7) VALUES (NULL, 60500, 511236615, 170112050)",
      )
      w.execSQL(
        "INSERT INTO telemetry_minute_buckets (" +
          "bucket_start_ms, board_id, sample_count, first_sample_at_ms, last_sample_at_ms, sum_abs_speed_centi_kmh, " +
          "max_abs_speed_centi_kmh, max_motor_current_abs_ma, max_battery_current_abs_ma, battery_used_wh_milli, " +
          "battery_regen_wh_milli, max_duty_abs_permille, gps_point_count, precise_gps_point_count, gps_distance_cm" +
          ") VALUES (60000, '', 5, 60100, 60200, 1000, 200, 100, 50, 10, 0, 100, 0, 0, 0)",
      )
    }

    val coord = coordinator()
    assertEquals(0, store.pendingCount())
    val waiting = coord.drainOnce()
    assertTrue(waiting is SyncPass.Waiting)
    assertTrue(server.receivedBatches.isEmpty())

    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('$boardId', 'GT', NULL, 500, NULL)")
    }
    val boardOnly = coord.drainOnce()
    assertEquals(SyncPass.Sent(1, morePending = false), boardOnly)
    assertTrue(store.readCursor(SyncTable.TELEMETRY_CHUNKS) > 0L)
    assertTrue(store.readCursor(SyncTable.RIDE_TRACK_POINTS) > 0L)
    assertTrue(store.readCursor(SyncTable.TELEMETRY_MINUTE_BUCKETS) > 0L)

    db.useWriterConnection { w ->
      val boardKey = w.usePrepared("SELECT key FROM boards WHERE id = '$boardId'") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }
      w.usePrepared(
        "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) " +
          "VALUES (?, 120000, 1, 4, 120100, 120400, ?)",
      ) { stmt ->
        stmt.bindLong(1, boardKey)
        stmt.bindBlob(2, byteArrayOf(4, 5, 6))
        stmt.step()
      }
    }
    val ownedPass = coord.drainOnce()
    assertEquals(SyncPass.Sent(1, morePending = false), ownedPass)
    val chunkBatch = server.receivedBatches.last()
    assertEquals(1, chunkBatch.getJSONArray("telemetryChunks").length())
    assertEquals(120000L, chunkBatch.getJSONArray("telemetryChunks").getJSONObject(0).getLong("minuteStartMs"))
  }

  @Test
  fun `re-uploads re-sealed or trimmed chunks via sync_seq`() = runBlocking {
    val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    var chunkId = 0L
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('$boardId', 'GT', NULL, 500, NULL)")
      val boardKey = w.usePrepared("SELECT key FROM boards WHERE id = '$boardId'") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }
      w.usePrepared(
        "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) " +
          "VALUES (?, 60000, 1, 10, 60100, 89900, ?)",
      ) { stmt ->
        stmt.bindLong(1, boardKey)
        stmt.bindBlob(2, byteArrayOf(1, 2, 3, 4))
        stmt.step()
      }
      chunkId = w.usePrepared("SELECT id FROM telemetry_chunks LIMIT 1") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }
    }

    val coord = coordinator()
    assertEquals(SyncPass.Sent(2, morePending = false), coord.drainOnce())
    val initialCursor = store.readCursor(SyncTable.TELEMETRY_CHUNKS)

    db.useWriterConnection { w ->
      w.usePrepared("UPDATE telemetry_chunks SET sample_count = 4, last_at_ms = 72000, payload = ? WHERE id = ?") { stmt ->
        stmt.bindBlob(1, byteArrayOf(9, 8))
        stmt.bindLong(2, chunkId)
        stmt.step()
      }
    }

    assertEquals(1, store.pendingCount())
    assertEquals(SyncPass.Sent(1, morePending = false), coord.drainOnce())
    assertTrue(store.readCursor(SyncTable.TELEMETRY_CHUNKS) > initialCursor)
    val reupload = server.receivedBatches.last().getJSONArray("telemetryChunks").getJSONObject(0)
    assertEquals(4, reupload.getInt("sampleCount"))
    assertEquals(72000L, reupload.getLong("lastAtMs"))
  }

  @Test
  fun `413 shrinks telemetry chunk batch and completes upload in smaller batches`() = runBlocking {
    val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    val payload = ByteArray(18 * 1024) { (it % 251).toByte() }
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('$boardId', 'GT', NULL, 500, NULL)")
      val boardKey = w.usePrepared("SELECT key FROM boards WHERE id = '$boardId'") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }
      for (i in 0 until 4) {
        val minuteStart = 60_000L * (i + 1)
        w.usePrepared(
          "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) " +
            "VALUES (?, ?, 1, 100, ?, ?, ?)",
        ) { stmt ->
          stmt.bindLong(1, boardKey)
          stmt.bindLong(2, minuteStart)
          stmt.bindLong(3, minuteStart + 100)
          stmt.bindLong(4, minuteStart + 59_000)
          stmt.bindBlob(5, payload)
          stmt.step()
        }
      }
    }

    val coord = coordinator()
    server.handler = { json ->
      if (json.toString().toByteArray(Charsets.UTF_8).size > 40 * 1024) {
        SyncResponse.TooLarge
      } else {
        server.acceptAll(json)
      }
    }

    var retries = 0
    var sentBatches = 0
    for (step in 0 until 30) {
      when (val pass = coord.drainOnce()) {
        SyncPass.Retry -> retries += 1
        is SyncPass.Sent -> {
          sentBatches += 1
          if (!pass.morePending) break
        }
        else -> break
      }
    }

    assertTrue(retries > 0)
    assertTrue(sentBatches >= 2)
    assertEquals(0, store.pendingCount())
  }

  @Test
  fun `setWifiOnly and markChoicePrompted persist phone-locally, update snapshot, and notify listeners`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    env = env.copy(onWifi = false)

    val coord = coordinator()
    val seen = mutableListOf<SyncStatusSnapshot>()
    val unsub = coord.addListener { seen.add(it) }
    try {
      val initial = coord.refreshStatus()
      assertFalse(initial.wifiOnly)
      assertFalse(initial.choicePrompted)
      assertEquals(SyncActivity.WAITING_FOR_WIFI, initial.activity)
      val gatedPass = coord.drainOnce()
      assertTrue(gatedPass is SyncPass.Waiting)
      assertTrue(server.receivedBatches.isEmpty())

      val wifiSnap = coord.setWifiOnly(true)
      assertTrue(wifiSnap.wifiOnly)
      assertTrue(store.readSyncWifiOnly())
      assertEquals(SyncActivity.WAITING_FOR_WIFI, wifiSnap.activity)
      assertEquals(wifiSnap, seen.last())

      val promptedSnap = coord.markChoicePrompted()
      assertTrue(promptedSnap.choicePrompted)
      assertTrue(store.readSyncChoicePrompted())
      assertEquals(promptedSnap, seen.last())

      val cellularSnap = coord.setWifiOnly(false)
      assertFalse(cellularSnap.wifiOnly)
      assertFalse(store.readSyncWifiOnly())
      assertEquals(SyncActivity.SYNCING, cellularSnap.activity)
      assertEquals(1, store.pendingCount())
      assertTrue(coord.drainOnce() is SyncPass.Sent)
      assertEquals(1, server.receivedBatches.size)
    } finally {
      unsub()
    }
  }

  @Test
  fun `populates sync_binding on upgraded or restored signed-in install and resets on account switch`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
      w.execSQL("INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('favorite', NULL, 'fav-1', NULL, NULL, NULL, 1100)")
    }
    env = env.copy(accountId = "acc-1", serverBaseUrl = "https://api.vescape.app/")

    val coord = coordinator()
    assertNull(store.readBinding())
    assertTrue(coord.drainOnce() is SyncPass.Sent)
    assertEquals(SyncBinding("acc-1", "https://api.vescape.app", nowMs), store.readBinding())
    assertTrue(store.readCursor(SyncTable.BOARDS) > 0L)

    db.useWriterConnection { w ->
      w.execSQL("DELETE FROM sync_binding")
    }
    coord.onDatabaseReplaced()
    assertEquals(SyncBinding("acc-1", "https://api.vescape.app", nowMs), store.readBinding())

    env = env.copy(accountId = "acc-2", serverBaseUrl = "https://api.vescape.app")
    assertTrue(coord.drainOnce() is SyncPass.Sent)
    assertEquals("acc-2", store.readBinding()?.accountId)
    val lastBatch = server.receivedBatches.last()
    assertEquals(1, lastBatch.getJSONArray("boards").length())
    assertFalse(lastBatch.has("deleteActions"))
  }

  @Test
  fun `board_config_schemas uses monotonic sync_seq across deletes, avoids idle syncing flash, clears pause on sign-out, and caps Retry-After`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO board_config_schemas (schema_hash, raw_xml, created_at) VALUES ('hash-1', '<a/>', 100)")
    }
    val coord = coordinator()
    assertEquals(SyncPass.Sent(1, morePending = false), coord.drainOnce())
    val firstCursor = store.readCursor(SyncTable.BOARD_CONFIG_SCHEMAS)
    assertTrue(firstCursor > 0L)

    db.useWriterConnection { w ->
      w.execSQL("DELETE FROM board_config_schemas WHERE schema_hash = 'hash-1'")
      w.execSQL("INSERT INTO board_config_schemas (schema_hash, raw_xml, created_at) VALUES ('hash-2', '<b/>', 200)")
    }
    assertEquals(1, store.pendingCount())
    assertEquals(SyncPass.Sent(1, morePending = false), coord.drainOnce())
    assertTrue(store.readCursor(SyncTable.BOARD_CONFIG_SCHEMAS) > firstCursor)

    val idleSnapshots = mutableListOf<SyncStatusSnapshot>()
    val unsub = coord.addListener { idleSnapshots.add(it) }
    try {
      assertTrue(coord.drainOnce() is SyncPass.Waiting)
      assertTrue(idleSnapshots.none { it.syncing })
    } finally {
      unsub()
    }

    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    server.handler = { SyncResponse.Unauthorized(finalAfterDeletion = false) }
    assertEquals(SyncPass.Paused(SyncPauseReason.AUTHENTICATION), coord.drainOnce())
    assertEquals(SyncPauseReason.AUTHENTICATION, coord.statusSnapshot().pauseReason)

    env = env.copy(credentialReady = false)
    coord.onCredentialCleared()
    assertEquals(SyncActivity.SIGNED_OUT, coord.statusSnapshot().activity)
    assertNull(coord.statusSnapshot().pauseReason)

    assertEquals(
      SyncPolicy.MAX_RETRY_AFTER_MS,
      SyncPolicy.retryAfterMs(mapOf("Retry-After" to "999999999999999999")),
    )
  }

  @Test
  fun `teardown clears sync_actions and committing DELETE_ACTIONS prunes uploaded rows`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('favorite', NULL, 'fav-1', NULL, NULL, NULL, 1000)")
      w.execSQL("INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('accessoryGroundClearance', 'acc-1', 'clearance-1', NULL, NULL, NULL, 1100)")
    }

    val firstId = db.useWriterConnection { w ->
      w.usePrepared("SELECT MIN(id) FROM sync_actions") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }
    }
    assertTrue(store.commitAdvances(fence.ticket(), mapOf(SyncTable.DELETE_ACTIONS to firstId)))
    val remainingAfterPrune = db.useWriterConnection { w ->
      w.usePrepared("SELECT COUNT(*) FROM sync_actions") { stmt ->
        stmt.step()
        stmt.getInt(0)
      }
    }
    assertEquals(1, remainingAfterPrune)

    val coord = coordinator()
    coord.teardownForAccountDeletion()
    val remainingAfterTeardown = db.useWriterConnection { w ->
      w.usePrepared("SELECT COUNT(*) FROM sync_actions") { stmt ->
        stmt.step()
        stmt.getInt(0)
      }
    }
    assertEquals(0, remainingAfterTeardown)
  }

  @Test
  fun `setRidingSamples switches wake cadence between RIDE_INTERVAL_MS and IDLE_INTERVAL_MS`() = runBlocking {
    val coord = coordinator()
    assertFalse(coord.isRidingSamples())
    assertEquals(SyncPass.Waiting(nowMs + SyncPolicy.IDLE_INTERVAL_MS), coord.drainOnce())

    coord.setRidingSamples(true)
    assertTrue(coord.isRidingSamples())
    assertEquals(SyncPass.Waiting(nowMs + SyncPolicy.RIDE_INTERVAL_MS), coord.drainOnce())

    coord.setRidingSamples(false)
    assertFalse(coord.isRidingSamples())
    assertEquals(SyncPass.Waiting(nowMs + SyncPolicy.IDLE_INTERVAL_MS), coord.drainOnce())
  }
}
