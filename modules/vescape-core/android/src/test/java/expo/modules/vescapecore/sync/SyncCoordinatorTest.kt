package expo.modules.vescapecore.sync

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useWriterConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import app.vescape.core.recording.TELEMETRY_CHUNK_VALUE_COLUMNS
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescapeRoomDatabase
import expo.modules.vescapecore.telemetry.AppDataScope
import java.util.Base64
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

private fun page(tier: SyncTier, nextSeq: Long, hasMore: Boolean, vararg settings: Pair<String, String>): String =
  JSONObject()
    .put("tier", tier.wire)
    .put("nextSeq", nextSeq)
    .put("hasMore", hasMore)
    .put(
      "rows",
      JSONObject().apply {
        if (settings.isNotEmpty()) {
          put(
            "appSettings",
            org.json.JSONArray(
              settings.map { (key, value) ->
                JSONObject().put("key", key).put("valueJson", value).put("updatedAt", 5_000L)
              },
            ),
          )
        }
      },
    )
    .toString()

/**
 * @parity /modules/vescape-core/ios/sync/SyncCoordinatorTests.swift
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SyncCoordinatorTest {
  private class FakeSyncServer {
    val receivedBatches = mutableListOf<JSONObject>()
    var handler: ((JSONObject) -> SyncResponse)? = null
    val sendReplicaIds = mutableListOf<String?>()
    val pullRequests = mutableListOf<PullRequest>()
    val pullPages = mutableMapOf<SyncTier, ArrayDeque<SyncResponse>>()
    val calls = mutableListOf<String>()
    var onPull: (() -> Unit)? = null
    var onDelete: suspend (SyncDeleteScope) -> SyncResponse = { SyncResponse.Accepted("{}") }

    fun transport(): SyncTransport = object : SyncTransport {
      override suspend fun send(body: String, replicaId: String?): SyncResponse {
        val json = JSONObject(body)
        receivedBatches.add(json)
        sendReplicaIds.add(replicaId)
        calls.add("push")
        return handler?.invoke(json) ?: acceptAll(json)
      }

      override suspend fun pull(tier: SyncTier, afterSeq: Long, limit: Int, replicaId: String?): SyncResponse {
        pullRequests.add(PullRequest(tier, afterSeq, limit, replicaId))
        calls.add("pull:${tier.wire}")
        onPull?.invoke()
        return pullPages[tier]?.removeFirstOrNull() ?: emptyPage(tier, afterSeq)
      }

      override suspend fun deleteCopy(scope: SyncDeleteScope): SyncResponse {
        calls.add("delete:${scope.wire}")
        return onDelete(scope)
      }
    }

    fun queuePull(tier: SyncTier, vararg pages: String) {
      pullPages.getOrPut(tier) { ArrayDeque() }.addAll(pages.map { SyncResponse.Accepted(it) })
    }

    fun emptyPage(tier: SyncTier, afterSeq: Long): SyncResponse =
      SyncResponse.Accepted(page(tier, nextSeq = afterSeq, hasMore = false))

    fun acceptAll(json: JSONObject): SyncResponse {
      val accepted = JSONObject()
      for (table in SyncTable.entries) {
        val count = json.optJSONArray(table.wire)?.length() ?: 0
        accepted.put(table.wire, count)
      }
      return SyncResponse.Accepted(JSONObject().put("accepted", accepted).toString())
    }
  }

  private data class PullRequest(val tier: SyncTier, val afterSeq: Long, val limit: Int, val replicaId: String?)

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
  private val pulled = mutableListOf<SyncPullResult>()
  private val recordedFailures = mutableListOf<Pair<SyncPauseReason, String>>()
  private val drains = mutableListOf<SyncDrainReport>()
  private var drainsEnded = 0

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
    pulled.clear()
    recordedFailures.clear()
    drains.clear()
    drainsEnded = 0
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
    environmentProvider = {
      env.copy(
        wifiOnly = store.readSyncWifiOnly(),
        syncEnabled = store.readSyncEnabled(),
        ridesSyncEnabled = store.readSyncRidesEnabled(),
        placesSyncEnabled = store.readSyncPlacesEnabled(),
      )
    },
    clock = { nowMs },
    storageFailed = { storageFailed },
    recordFailure = { reason, detail -> recordedFailures.add(reason to detail) },
    onPulled = { pulled.add(it) },
    onDrainEnded = { drainsEnded += 1 },
    recordDrain = { drains.add(it) },
  )

  private suspend fun appSettingJson(key: String): String? = db.useWriterConnection { w ->
    w.usePrepared("SELECT value_json FROM app_settings WHERE key = ?") { stmt ->
      stmt.bindText(1, key)
      if (stmt.step()) stmt.getText(0) else null
    }
  }

  private suspend fun boundCoordinator(): Pair<SyncCoordinator, String> {
    env = env.copy(accountId = "acc-1", serverBaseUrl = "https://api.vescape.app")
    val binding = store.bindAccount("acc-1", "https://api.vescape.app", 1_000L).binding
    return coordinator() to binding.replicaId
  }

  private suspend fun enableRidesSync() {
    store.writeSyncRidesEnabled(true, 1000L)
  }

  private suspend fun rememberServerWithoutBases() =
    db.useWriterConnection { it.execSQL(SyncSchema.writeChunkBaseSql(supported = false)) }

  private suspend fun insertAction(target: String) {
    db.useWriterConnection { w ->
      w.usePrepared(
        "INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) " +
          "VALUES (?, 'board-1', ?, 'board', 0, 1000, 1000)",
      ) { stmt ->
        stmt.bindText(1, target)
        stmt.bindText(2, "$target-1")
        stmt.step()
      }
    }
  }

  private suspend fun remainingActionTargets(): List<String> = db.useWriterConnection { w ->
    w.usePrepared("SELECT target FROM sync_actions ORDER BY id") { stmt ->
      buildList { while (stmt.step()) add(stmt.getText(0)) }
    }
  }

  private fun sentActionTargets(): List<String> = server.receivedBatches.flatMap { batch ->
    val actions = batch.optJSONArray("deleteActions") ?: return@flatMap emptyList()
    (0 until actions.length()).map { actions.getJSONObject(it).getString("target") }
  }

  private suspend fun insertRideRows(boardId: String) {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('$boardId', 'GT', NULL, 500, NULL)")
      w.execSQL("INSERT INTO board_settings (board_id, key, value_json, updated_at) VALUES ('$boardId', 'topSpeedKmh', '42', 1000)")
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 1000)")
      val boardKey = w.usePrepared("SELECT key FROM boards WHERE id = '$boardId'") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }
      w.usePrepared(
        "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) " +
          "VALUES (?, 60000, 1, 3, 60100, 89900, ?)",
      ) { stmt ->
        stmt.bindLong(1, boardKey)
        stmt.bindBlob(2, byteArrayOf(1, 2, 3))
        stmt.step()
      }
      w.execSQL(
        "INSERT INTO ride_track_points (board_key, fix_at_ms, latitude_e7, longitude_e7) VALUES ($boardKey, 60500, 511236615, 170112050)",
      )
      w.execSQL(
        "INSERT INTO favorites (id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count, " +
          "distance_cm, moving_duration_ms, avg_speed_centi_kmh, max_speed_centi_kmh, battery_used_wh_milli) " +
          "VALUES ('fav-1', '$boardId', 'Loop', 60000, 90000, 1000, 1000, 3, 1, 1200, 30000, 1500, 2500, 100)",
      )
      w.execSQL(
        "INSERT INTO places (id, preset, name, icon, center_latitude_e7, center_longitude_e7, privacy_zone_enabled, privacy_radius_meters, created_at, updated_at) " +
          "VALUES ('zone-1', 'home', 'Home', 'home', 511236615, 170112050, 1, 200, 1000, 1000)",
      )
    }
  }

  @Test
  fun `drains entities including tombstoned boards, excludes local-only app settings, and advances cursors accurately`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 1000)")
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('maintenanceJob.cleanup', '1', 1000)")
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncWifiOnly', 'false', 1000)")
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncRidesEnabled', 'true', 1000)")
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('syncRidesBannerDismissed', 'true', 1000)")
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
  fun `core tables and places sync on cellular with wifiOnly while rides and favorites wait for wifi`() = runBlocking {
    val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    insertRideRows(boardId)
    enableRidesSync()
    store.writeSyncPlacesEnabled(true, 1000L)
    store.writeSyncWifiOnly(true, 1000L)
    env = env.copy(onWifi = false)

    val coord = coordinator()
    assertEquals(SyncPass.Sent(4, morePending = false), coord.drainOnce())
    val coreBatch = server.receivedBatches.single()
    assertEquals(setOf("appSettings", "boards", "boardSettings", "places"), coreBatch.keys().asSequence().toSet())

    assertTrue(coord.drainOnce() is SyncPass.Waiting)
    assertEquals(1, server.receivedBatches.size)
    val waiting = coord.statusSnapshot()
    assertEquals(SyncActivity.WAITING_FOR_WIFI, waiting.activity)
    assertEquals(3, waiting.pendingRows)
    assertEquals(store.pendingSummary(setOf(SyncTier.RIDES)).pendingBytes, waiting.pendingBytes)

    env = env.copy(onWifi = true)
    assertEquals(SyncPass.Sent(3, morePending = false), coord.drainOnce())
    val ridesBatch = server.receivedBatches.last()
    assertEquals(
      setOf("favorites", "telemetryChunks", "rideTrackPoints"),
      ridesBatch.keys().asSequence().toSet(),
    )
    assertEquals(0, store.pendingCount())
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)
  }

  @Test
  fun `sync off keeps changes on the phone and turning it back on sends them`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    val coord = coordinator()

    val off = coord.setSyncEnabled(false)
    assertFalse(off.syncEnabled)
    assertFalse(store.readSyncEnabled())
    assertEquals(SyncActivity.OFF, off.activity)
    assertEquals(1, off.pendingRows)
    assertTrue(coord.drainOnce() is SyncPass.Waiting)
    assertTrue(server.receivedBatches.isEmpty())

    val on = coord.setSyncEnabled(true)
    assertTrue(on.syncEnabled)
    assertEquals(SyncPass.Sent(1, morePending = false), coord.drainOnce())
    assertEquals(1, server.receivedBatches.size)
  }

  @Test
  fun `rides sync off uploads only core tables, excludes rides from pending, and enabling it uploads rides`() = runBlocking {
    val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    insertRideRows(boardId)
    env = env.copy(onWifi = false)

    val coord = coordinator()
    val initial = coord.refreshStatus()
    assertFalse(initial.ridesSyncEnabled)
    assertEquals(3, initial.pendingRows)
    assertEquals(store.pendingSummary(setOf(SyncTier.CORE)).pendingBytes, initial.pendingBytes)

    assertEquals(SyncPass.Sent(3, morePending = false), coord.drainOnce())
    assertTrue(coord.drainOnce() is SyncPass.Waiting)
    assertEquals(1, server.receivedBatches.size)
    val upToDate = coord.statusSnapshot()
    assertEquals(SyncActivity.UP_TO_DATE, upToDate.activity)
    assertEquals(0, upToDate.pendingRows)
    assertEquals(0L, store.readCursor(SyncTable.FAVORITES))
    assertEquals(0L, store.readCursor(SyncTable.PLACES))
    assertEquals(0L, store.readCursor(SyncTable.TELEMETRY_CHUNKS))
    assertEquals(0L, store.readCursor(SyncTable.RIDE_TRACK_POINTS))
    assertEquals(3, store.pendingCount(setOf(SyncTier.RIDES)))

    val enabled = coord.setRidesSyncEnabled(true)
    assertTrue(enabled.ridesSyncEnabled)
    assertTrue(store.readSyncRidesEnabled())
    assertEquals(3, enabled.pendingRows)
    assertEquals(SyncActivity.SYNCING, enabled.activity)
    assertEquals(nowMs + SyncPolicy.IDLE_INTERVAL_MS, coord.drainBurst())
    assertEquals(3, server.receivedBatches.last().keys().asSequence().sumOf { server.receivedBatches.last().getJSONArray(it).length() })
    assertEquals(setOf("favorites", "telemetryChunks", "rideTrackPoints"), server.receivedBatches.last().keys().asSequence().toSet())
    assertEquals(0L, store.readCursor(SyncTable.PLACES))

    db.useWriterConnection { w ->
      w.execSQL("UPDATE favorites SET name = 'Renamed', updated_at = 2000 WHERE id = 'fav-1'")
    }
    val disabled = coord.setRidesSyncEnabled(false)
    assertFalse(disabled.ridesSyncEnabled)
    assertEquals(0, disabled.pendingRows)
    assertEquals(SyncActivity.UP_TO_DATE, disabled.activity)
    assertTrue(coord.drainOnce() is SyncPass.Waiting)
    assertEquals(2, server.receivedBatches.size)
    assertEquals(1, store.pendingCount(setOf(SyncTier.RIDES)))
  }

  private suspend fun syncedCoordinator(): SyncCoordinator {
    insertRideRows("6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f")
    enableRidesSync()
    store.writeSyncPlacesEnabled(true, 1000L)
    val coord = coordinator()
    coord.drainBurst()
    assertEquals(0, store.pendingCount())
    db.useWriterConnection { w ->
      w.execSQL("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 1)")
      w.execSQL("UPDATE favorites SET sync_seq = 0")
      w.execSQL("UPDATE places SET sync_seq = 0")
      w.execSQL("UPDATE ride_track_points SET pulled = 1")
      w.execSQL("UPDATE sync_sequences SET value = 0 WHERE name = 'pull_active'")
    }
    server.receivedBatches.clear()
    server.calls.clear()
    return coord
  }

  private fun sentTables(): Set<String> = server.receivedBatches.flatMap { it.keys().asSequence() }.toSet()

  @Test
  fun `deleting rides from the server turns rides off first, keeps core syncing, and lets them upload again`() = runBlocking {
    val coord = syncedCoordinator()
    val seen = mutableListOf<SyncActivity>()
    var ridesOnDuringDelete = true
    coord.addListener { seen.add(it.activity) }
    server.onDelete = {
      ridesOnDuringDelete = store.readSyncRidesEnabled()
      assertEquals(SyncActivity.DELETING, coord.statusSnapshot().activity)
      SyncResponse.Accepted("{}")
    }

    val after = coord.deleteServerCopy(SyncDeleteScope.RIDES)

    assertFalse(ridesOnDuringDelete)
    assertEquals(listOf("delete:rides"), server.calls)
    assertTrue(SyncActivity.DELETING in seen)
    assertFalse(after.ridesSyncEnabled)
    assertTrue(after.placesSyncEnabled)
    assertTrue(after.syncEnabled)
    assertEquals(0, after.pendingRows)
    coord.drainBurst()
    assertTrue(server.receivedBatches.isEmpty())

    coord.setRidesSyncEnabled(true)
    coord.drainBurst()
    assertEquals(setOf("favorites", "telemetryChunks", "rideTrackPoints"), sentTables())
  }

  @Test
  fun `deleting places from the server turns places off, keeps rides syncing, and lets them upload again`() = runBlocking {
    val coord = syncedCoordinator()

    val after = coord.deleteServerCopy(SyncDeleteScope.PLACES)

    assertEquals(listOf("delete:places"), server.calls)
    assertFalse(after.placesSyncEnabled)
    assertFalse(store.readSyncPlacesEnabled())
    assertTrue(after.ridesSyncEnabled)
    assertTrue(after.syncEnabled)
    assertEquals(0, after.pendingRows)
    coord.drainBurst()
    assertTrue(server.receivedBatches.isEmpty())

    coord.setPlacesSyncEnabled(true)
    coord.drainBurst()
    assertEquals(setOf("places"), sentTables())
  }

  @Test
  fun `deleting everything from the server turns sync off, and turning it on uploads core without rides`() = runBlocking {
    val coord = syncedCoordinator()

    val after = coord.deleteServerCopy(SyncDeleteScope.ALL)

    assertEquals(listOf("delete:all"), server.calls)
    assertEquals(SyncActivity.OFF, after.activity)
    assertFalse(after.syncEnabled)
    assertFalse(after.ridesSyncEnabled)
    assertFalse(after.placesSyncEnabled)
    assertEquals(null, after.lastSyncedAtMs)
    assertEquals(null, store.readLastSyncedAtMs())
    coord.drainBurst()
    assertTrue(server.receivedBatches.isEmpty())

    coord.setSyncEnabled(true)
    coord.drainBurst()
    assertEquals(setOf("appSettings", "boards", "boardSettings"), sentTables())
  }

  @Test
  fun `a failed server delete leaves sync off, and an offline one changes nothing`() = runBlocking {
    val coord = syncedCoordinator()

    env = env.copy(online = false)
    assertTrue(runCatching { coord.deleteServerCopy(SyncDeleteScope.ALL) }.exceptionOrNull() is SyncDeleteException)
    assertTrue(server.calls.isEmpty())
    assertTrue(store.readSyncEnabled())
    assertTrue(store.readSyncRidesEnabled())

    env = env.copy(online = true)
    server.onDelete = { SyncResponse.Transient("network") }
    assertTrue(runCatching { coord.deleteServerCopy(SyncDeleteScope.ALL) }.exceptionOrNull() is SyncDeleteException)
    assertEquals(listOf("delete:all"), server.calls)
    assertFalse(store.readSyncEnabled())
    assertEquals(SyncActivity.OFF, coord.statusSnapshot().activity)
  }

  @Test
  fun `mixed core and rides sync_actions neither block nor drop each other across rides toggles`() = runBlocking {
    insertAction("favorite")
    insertAction("board")
    insertAction("telemetryRange")
    insertAction("alert")

    val coord = coordinator()
    assertEquals(SyncPass.Sent(2, morePending = false), coord.drainOnce())
    assertEquals(listOf("board", "alert"), sentActionTargets())
    assertEquals(listOf("favorite", "telemetryRange"), remainingActionTargets())
    assertEquals(0, store.pendingCount(setOf(SyncTier.CORE)))
    assertEquals(2, store.pendingCount(setOf(SyncTier.RIDES)))
    assertEquals(0L, store.readActionCursor(SyncTier.RIDES))
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)

    coord.setRidesSyncEnabled(true)
    assertEquals(SyncPass.Sent(2, morePending = false), coord.drainOnce())
    assertEquals(listOf("board", "alert", "favorite", "telemetryRange"), sentActionTargets())
    assertEquals("the range waits for a finished rides pull", listOf("telemetryRange"), remainingActionTargets())
    assertEquals(0, store.pendingCount(setOf(SyncTier.RIDES)))

    coord.setRidesSyncEnabled(false)
    insertAction("place")
    insertAction("tuneProfile")
    assertEquals(SyncPass.Sent(1, morePending = false), coord.drainOnce())
    assertEquals("tuneProfile", sentActionTargets().last())
    assertEquals(listOf("telemetryRange", "place"), remainingActionTargets())

    coord.setPlacesSyncEnabled(true)
    insertAction("accessory")
    assertEquals(SyncPass.Sent(2, morePending = false), coord.drainOnce())
    assertEquals(listOf("place", "accessory"), sentActionTargets().takeLast(2))
    assertEquals(listOf("telemetryRange"), remainingActionTargets())
    assertEquals(0, store.pendingCount())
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
    assertBinding("acc-1")
    env = env.copy(online = true)
    assertTrue(coord.drainOnce() is SyncPass.Sent)
    assertTrue(store.readCursor(SyncTable.BOARDS) > 0L)

    env = env.copy(online = false)
    coord.onCredentialProvisioned("acc-2", "https://api.vescape.app")
    coord.stop()
    assertEquals("acc-2", store.readBinding()?.accountId)
    assertTrue(store.readCursor(SyncTable.BOARDS) > 0L)
    assertEquals(0, store.pendingCount())
    assertFalse(store.readSyncRidesEnabled())

    coord.teardownForAccountDeletion()
    assertNull(store.readBinding())
    assertTrue(store.readCursor(SyncTable.BOARDS) > 0L)
    assertEquals(0, store.pendingCount())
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
    rememberServerWithoutBases()
    enableRidesSync()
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
          "VALUES ('telemetryRange', '$boardId', NULL, 'board', 500000, 560000, 700000)",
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
    assertTrue(snapshots.any { it.syncing && it.totalRows == 7 && it.pendingRows == 6 && it.pendingBytes in 1L until beforeSummary.pendingBytes })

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
    rememberServerWithoutBases()
    enableRidesSync()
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
    rememberServerWithoutBases()
    enableRidesSync()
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

  private suspend fun insertOversizedTelemetryChunks(count: Int) {
    enableRidesSync()
    val boardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
    val payload = ByteArray(18 * 1024) { (it % 251).toByte() }
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('$boardId', 'GT', NULL, 500, NULL)")
      val boardKey = w.usePrepared("SELECT key FROM boards WHERE id = '$boardId'") { stmt ->
        stmt.step()
        stmt.getLong(0)
      }
      for (i in 0 until count) {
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
  }

  private fun limitBatchBytes(then: (JSONObject) -> SyncResponse = server::acceptAll) {
    server.handler = { json ->
      if (json.toString().toByteArray(Charsets.UTF_8).size > 40 * 1024) {
        SyncResponse.TooLarge
      } else {
        then(json)
      }
    }
  }

  @Test
  fun `413 shrinks telemetry chunk batch and completes upload in smaller batches`() = runBlocking {
    insertOversizedTelemetryChunks(4)
    val coord = coordinator()
    limitBatchBytes()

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
      assertFalse(coord.statusSnapshot().syncing)
    }

    assertTrue(retries > 0)
    assertTrue(sentBatches >= 2)
    assertEquals(0, store.pendingCount())
  }

  @Test
  fun `setWifiOnly and setRidesSyncEnabled persist phone-locally, update snapshot, and notify listeners`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL(
        "INSERT INTO favorites (id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count, " +
          "distance_cm, moving_duration_ms, avg_speed_centi_kmh, max_speed_centi_kmh, battery_used_wh_milli) " +
          "VALUES ('fav-1', 'board-1', 'Loop', 60000, 90000, 1000, 1000, 3, 1, 1200, 30000, 1500, 2500, 100)",
      )
    }
    env = env.copy(onWifi = false)

    val coord = coordinator()
    val seen = mutableListOf<SyncStatusSnapshot>()
    val unsub = coord.addListener { seen.add(it) }
    try {
      val initial = coord.refreshStatus()
      assertFalse(initial.wifiOnly)
      assertFalse(initial.ridesSyncEnabled)
      assertEquals(SyncActivity.UP_TO_DATE, initial.activity)

      val wifiSnap = coord.setWifiOnly(true)
      assertTrue(wifiSnap.wifiOnly)
      assertTrue(store.readSyncWifiOnly())
      assertEquals(wifiSnap, seen.last())

      val ridesSnap = coord.setRidesSyncEnabled(true)
      assertTrue(ridesSnap.ridesSyncEnabled)
      assertEquals(SyncActivity.WAITING_FOR_WIFI, ridesSnap.activity)
      assertEquals(1, ridesSnap.pendingRows)
      assertEquals(ridesSnap, seen.last())
      assertTrue(coord.drainOnce() is SyncPass.Waiting)
      assertTrue(server.receivedBatches.isEmpty())

      val cellularSnap = coord.setWifiOnly(false)
      assertFalse(cellularSnap.wifiOnly)
      assertFalse(store.readSyncWifiOnly())
      assertEquals(SyncActivity.SYNCING, cellularSnap.activity)
      assertTrue(coord.drainOnce() is SyncPass.Sent)
      assertEquals(1, server.receivedBatches.size)
    } finally {
      unsub()
    }
  }

  @Test
  fun `populates sync_binding on upgraded or restored signed-in install and resets on account switch`() = runBlocking {
    enableRidesSync()
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
      w.execSQL("INSERT INTO sync_actions (target, board_id, entity_id, scope, start_ms, end_ms, deleted_at) VALUES ('favorite', NULL, 'fav-1', NULL, NULL, NULL, 1100)")
    }
    env = env.copy(accountId = "acc-1", serverBaseUrl = "https://api.vescape.app/")

    val coord = coordinator()
    assertNull(store.readBinding())
    assertTrue(coord.drainOnce() is SyncPass.Sent)
    val firstReplicaId = assertBinding("acc-1")
    assertTrue(store.readCursor(SyncTable.BOARDS) > 0L)

    db.useWriterConnection { w ->
      w.execSQL("DELETE FROM sync_binding")
    }
    coord.onDatabaseReplaced()
    assertNotEquals(firstReplicaId, assertBinding("acc-1"))

    val batchesBeforeSwitch = server.receivedBatches.size
    env = env.copy(accountId = "acc-2", serverBaseUrl = "https://api.vescape.app")
    assertTrue(coord.drainOnce() is SyncPass.Waiting)
    assertEquals("acc-2", store.readBinding()?.accountId)
    assertFalse(store.readSyncRidesEnabled())
    assertEquals(batchesBeforeSwitch, server.receivedBatches.size)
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
    assertTrue(store.commitPush(fence.ticket(), SyncTier.ALL, SyncPushCommit(mapOf(SyncTable.DELETE_ACTIONS to firstId))))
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

  @Test
  fun `multi-batch drain keeps syncing true across intermediate batches and clears it when the drain completes`() = runBlocking {
    insertOversizedTelemetryChunks(4)
    val coord = coordinator()
    limitBatchBytes()
    val syncing = mutableListOf<Boolean>()
    val unsub = coord.addListener { syncing.add(it.syncing) }
    try {
      assertEquals(nowMs + SyncPolicy.IDLE_INTERVAL_MS, coord.drainBurst())
    } finally {
      unsub()
    }

    assertEquals(4, server.receivedBatches.count { it.optJSONArray("telemetryChunks")?.length() == 1 })
    assertEquals(0, store.pendingCount())
    val burst = syncing.dropWhile { !it }
    assertTrue(burst.size > 4)
    assertTrue(burst.dropLast(1).all { it })
    assertFalse(burst.last())
    assertFalse(coord.statusSnapshot().syncing)
  }

  @Test
  fun `multi-batch drain clears syncing when it stops waiting on backoff or paused`() = runBlocking {
    insertOversizedTelemetryChunks(4)
    val coord = coordinator()
    var accepted = 0
    limitBatchBytes { json ->
      accepted += 1
      if (accepted == 2) SyncResponse.Transient("http 503") else server.acceptAll(json)
    }
    val syncing = mutableListOf<Boolean>()
    val unsub = coord.addListener { syncing.add(it.syncing) }
    try {
      assertEquals(nowMs + SyncPolicy.BACKOFF_START_MS, coord.drainBurst())
      assertTrue(syncing.dropWhile { !it }.dropLast(1).all { it })
      assertFalse(syncing.last())
      assertTrue(store.pendingCount() > 0)

      syncing.clear()
      coord.triggerManualSync()
      limitBatchBytes { SyncResponse.Unauthorized(finalAfterDeletion = false) }
      assertEquals(Long.MAX_VALUE, coord.drainBurst())
      assertTrue(syncing.contains(true))
      assertFalse(syncing.last())
      assertEquals(SyncActivity.PAUSED, coord.statusSnapshot().activity)
    } finally {
      unsub()
    }
  }

  @Test
  fun `failed uploads report serverUnreachable until the server answers`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    val (coord, _) = boundCoordinator()
    coord.requestPull()
    for (failure in listOf(SyncResponse.Transient("network"), SyncResponse.RateLimited(45_000L))) {
      server.handler = { failure }
      coord.drainOnce()
      assertEquals(SyncActivity.SERVER_UNREACHABLE, coord.statusSnapshot().activity)
      assertEquals(1, coord.statusSnapshot().pendingRows)
      assertFalse(coord.statusSnapshot().syncing)
      nowMs += 45_000L
      assertEquals(SyncActivity.SERVER_UNREACHABLE, coord.refreshStatus().activity)
    }

    env = env.copy(online = false)
    assertEquals(SyncActivity.OFFLINE, coord.refreshStatus().activity)
    env = env.copy(online = true)

    coord.triggerManualSync()
    assertEquals(SyncActivity.SYNCING, coord.refreshStatus().activity)

    server.handler = null
    coord.drainBurst()
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)
  }

  @Test
  fun `a drain that moves data is reported once and its own diagnostic upload is not`() = runBlocking {
    val (coord, _) = boundCoordinator()
    enableRidesSync()
    insertAppSetting("units")
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 10, hasMore = false, "theme" to "\"dark\""))

    coord.requestPull()
    coord.drainBurst()
    val report = drains.single()
    assertEquals(SyncDrainOutcome.COMPLETED, report.outcome)
    assertEquals(1, report.totals.uploadedRows)
    assertEquals(1, report.totals.downloadedRows)
    assertEquals(1, drainsEnded)

    insertDiagnosticEvent()
    server.receivedBatches.clear()
    coord.drainBurst()
    assertEquals(1, server.receivedBatches.single().getJSONArray("diagnosticEvents").length())
    assertEquals(1, drains.size)
    assertEquals(2, drainsEnded)
  }

  @Test
  fun `waiting diagnostic events read as synced and still upload with the next drain`() = runBlocking {
    val (coord, _) = boundCoordinator()
    enableRidesSync()
    insertDiagnosticEvent()

    val idle = coord.refreshStatus()
    assertEquals(SyncActivity.UP_TO_DATE, idle.activity)
    assertEquals(0, idle.pendingRows)
    assertEquals(0L, idle.pendingBytes)
    assertEquals(1, store.pendingCount())

    coord.drainBurst()
    assertEquals(1, server.receivedBatches.single().getJSONArray("diagnosticEvents").length())
    assertEquals(0, store.pendingCount())
  }

  @Test
  fun `rows waiting for the next drain are pending, not syncing`() = runBlocking {
    val (coord, _) = boundCoordinator()
    insertAppSetting("units")
    val waiting = coord.refreshStatus()
    assertEquals(SyncActivity.PENDING, waiting.activity)
    assertEquals(1, waiting.pendingRows)
    coord.drainBurst()
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)
  }

  @Test
  fun `an outage is reported once, followed by its recovery`() = runBlocking {
    val (coord, _) = boundCoordinator()
    insertAppSetting("units")
    server.handler = { SyncResponse.Transient("http 503") }

    coord.drainBurst()
    nowMs += SyncPolicy.BACKOFF_START_MS
    coord.drainBurst()
    assertEquals(listOf(SyncDrainOutcome.SERVER_UNREACHABLE), drains.map { it.outcome })

    server.handler = null
    nowMs += SyncPolicy.BACKOFF_MAX_MS
    coord.drainBurst()
    assertEquals(
      listOf(SyncDrainOutcome.SERVER_UNREACHABLE, SyncDrainOutcome.COMPLETED),
      drains.map { it.outcome },
    )
  }

  @Test
  fun `routine uploads while riding are not reported`() = runBlocking {
    val (coord, _) = boundCoordinator()
    env = env.copy(ridingSamples = true)
    insertAppSetting("units")
    coord.drainBurst()
    assertEquals(1, server.receivedBatches.size)
    assertTrue(drains.isEmpty())
    assertEquals(1, drainsEnded)
  }

  private suspend fun insertAppSetting(key: String) {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('$key', '1', 1000)")
    }
  }

  private suspend fun insertDiagnosticEvent() {
    db.useWriterConnection { w ->
      w.execSQL(
        "INSERT INTO diagnostic_events (occurred_at_ms, elapsed_realtime_ms, event_name, properties_json) " +
          "VALUES (1000, 1000, 'sync_finished', '{}')",
      )
    }
  }

  @Test
  fun `a local database failure backs off without blaming the server`() = runBlocking {
    val (coord, _) = boundCoordinator()
    db.useWriterConnection { w ->
      w.execSQL("CREATE TRIGGER reject_settings BEFORE INSERT ON app_settings BEGIN SELECT RAISE(ABORT, 'full'); END")
    }
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 5, hasMore = false, "units" to "\"imperial\""))
    coord.requestPull()
    assertEquals(nowMs + SyncPolicy.BACKOFF_START_MS, coord.drainBurst())
    assertEquals(0L, store.readPullCursor(SyncTier.CORE))
    assertEquals(SyncActivity.SYNCING, coord.statusSnapshot().activity)
  }

  private suspend fun assertBinding(accountId: String): String {
    val binding = requireNotNull(store.readBinding())
    assertEquals(SyncBinding(accountId, "https://api.vescape.app", nowMs, binding.replicaId), binding)
    assertTrue(UUID_V4.matches(binding.replicaId))
    return binding.replicaId
  }

  private companion object {
    val UUID_V4 = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
  }

  @Test
  fun `burst pushes first then drains multipage core pull with the replica header and stamps lastSyncedAtMs`() = runBlocking {
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO boards (id, name, ble_id, created_at, deleted_at) VALUES ('board-1', 'GT', NULL, 500, NULL)")
    }
    val (coord, replicaId) = boundCoordinator()
    server.queuePull(
      SyncTier.CORE,
      page(SyncTier.CORE, nextSeq = 5, hasMore = true, "units" to "\"imperial\""),
      page(SyncTier.CORE, nextSeq = 7, hasMore = false, "theme" to "\"dark\"", "syncWifiOnly" to "true"),
    )
    coord.requestPull()
    val syncing = mutableListOf<Boolean>()
    val downloaded = mutableListOf<Int>()
    val unsub = coord.addListener {
      syncing.add(it.syncing)
      downloaded.add(it.downloadedRows)
    }
    try {
      assertEquals(nowMs + SyncPolicy.IDLE_INTERVAL_MS, coord.drainBurst())
    } finally {
      unsub()
    }

    assertEquals(listOf("push", "pull:core", "pull:core"), server.calls)
    assertEquals(listOf<String?>(replicaId), server.sendReplicaIds)
    assertEquals(listOf(0L, 5L), server.pullRequests.map { it.afterSeq })
    assertTrue(server.pullRequests.all { it.replicaId == replicaId && it.limit == MAX_SYNC_BATCH_ROWS })
    assertEquals(7L, store.readPullCursor(SyncTier.CORE))
    assertEquals(0, store.pendingCount())
    assertNull(appSettingJson("syncWifiOnly"))
    assertEquals(setOf("units", "theme"), pulled.flatMap { it.mutatedSettingKeys }.toSet())
    assertTrue(pulled.all { SyncTable.APP_SETTINGS in it.mutatedTables })

    val snapshot = coord.statusSnapshot()
    assertEquals(2, downloaded.max())
    assertEquals(0, snapshot.downloadedRows)
    assertEquals(nowMs, snapshot.lastSyncedAtMs)
    assertEquals(nowMs, store.readLastSyncedAtMs())
    assertEquals(SyncActivity.UP_TO_DATE, snapshot.activity)
    assertFalse(snapshot.syncing)
    val burst = syncing.dropWhile { !it }
    assertTrue(burst.size > 2)
    assertTrue(burst.dropLast(1).all { it })
    assertFalse(burst.last())
  }

  @Test
  fun `credential provisioned wakes a loop parked on the auth pause and pulls without another trigger`() = runBlocking {
    env = env.copy(credentialReady = false)
    var environmentReads = 0
    val coord = SyncCoordinator(
      store = store,
      transportProvider = { server.transport() },
      environmentProvider = {
        environmentReads += 1
        env.copy(
        wifiOnly = store.readSyncWifiOnly(),
        syncEnabled = store.readSyncEnabled(),
        ridesSyncEnabled = store.readSyncRidesEnabled(),
        placesSyncEnabled = store.readSyncPlacesEnabled(),
      )
      },
      clock = { nowMs },
      storageFailed = { storageFailed },
    )
    try {
      coord.start()
      withTimeout(5_000L) { while (environmentReads == 0) delay(10L) }
      delay(200L)
      assertTrue(server.calls.isEmpty())

      env = env.copy(credentialReady = true, accountId = "acc-1", serverBaseUrl = "https://api.vescape.app")
      coord.onCredentialProvisioned("acc-1", "https://api.vescape.app")
      withTimeout(5_000L) { while ("pull:core" !in server.calls) delay(10L) }
      assertEquals(listOf("pull:core"), server.calls)
    } finally {
      coord.stop()
    }
  }

  @Test
  fun `a pull requested while a pull is in flight is not lost when that pull finishes`() = runBlocking {
    val (coord, _) = boundCoordinator()
    coord.requestPull()
    server.onPull = {
      server.onPull = null
      coord.requestPull()
    }
    coord.drainBurst()
    assertEquals(listOf("pull:core"), server.calls)
    assertEquals(SyncActivity.SYNCING, coord.refreshStatus().activity)
    coord.drainBurst()
    assertEquals(listOf("pull:core", "pull:core"), server.calls)
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)
  }

  @Test
  fun `requested pull shows syncing until caught up and the idle timer pulls again with nothing pending`() = runBlocking {
    val (coord, _) = boundCoordinator()
    coord.requestPull()
    assertEquals(SyncActivity.SYNCING, coord.refreshStatus().activity)
    assertEquals(nowMs + SyncPolicy.IDLE_INTERVAL_MS, coord.drainBurst())
    assertEquals(listOf("pull:core"), server.calls)
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)

    assertEquals(nowMs + SyncPolicy.IDLE_INTERVAL_MS, coord.drainBurst())
    assertEquals(listOf("pull:core"), server.calls)

    nowMs += SyncPolicy.IDLE_INTERVAL_MS
    coord.drainBurst()
    assertEquals(listOf("pull:core", "pull:core"), server.calls)

    coord.triggerManualSync()
    coord.drainBurst()
    assertEquals(3, server.calls.count { it == "pull:core" })
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)
  }

  @Test
  fun `rides pull is skipped while riding and gated by wifiOnly while core still pulls on cellular`() = runBlocking {
    enableRidesSync()
    store.writeSyncWifiOnly(true, 1_000L)
    env = env.copy(onWifi = false)
    val (coord, _) = boundCoordinator()
    coord.requestPull()
    coord.drainBurst()
    assertEquals(listOf("pull:core"), server.calls)

    env = env.copy(onWifi = true)
    coord.requestPull()
    coord.drainBurst()
    assertEquals(listOf("pull:core", "pull:core", "pull:rides"), server.calls)

    coord.setRidingSamples(true)
    coord.requestPull()
    coord.drainBurst()
    assertEquals(listOf("pull:core", "pull:core", "pull:rides", "pull:core"), server.calls)
  }

  @Test
  fun `pull failures reuse push classification and never advance the cursor`() = runBlocking {
    val (coord, _) = boundCoordinator()
    server.pullPages[SyncTier.CORE] = ArrayDeque(listOf(SyncResponse.Transient("http 503")))
    coord.requestPull()
    assertEquals(nowMs + SyncPolicy.BACKOFF_START_MS, coord.drainBurst())
    assertEquals(0L, store.readPullCursor(SyncTier.CORE))
    assertEquals(SyncActivity.SERVER_UNREACHABLE, coord.statusSnapshot().activity)

    nowMs += SyncPolicy.BACKOFF_START_MS
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 4, hasMore = true))
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 4, hasMore = true))
    coord.drainBurst()
    assertEquals(listOf(0L, 0L, 4L), server.pullRequests.map { it.afterSeq })
    assertEquals(4L, store.readPullCursor(SyncTier.CORE))
    assertEquals(SyncActivity.PAUSED, coord.statusSnapshot().activity)
    assertEquals(SyncPauseReason.PROTOCOL to "pull:cursorMismatch", recordedFailures.last())

    coord.triggerManualSync()
    server.pullPages[SyncTier.CORE] = ArrayDeque(listOf(SyncResponse.Unauthorized()))
    coord.drainBurst()
    assertEquals(SyncPauseReason.AUTHENTICATION, coord.statusSnapshot().pauseReason)
    assertEquals(SyncPauseReason.AUTHENTICATION to "pull:401", recordedFailures.last())
    assertEquals(4L, store.readPullCursor(SyncTier.CORE))
  }

  @Test
  fun `database replacement during a pull drops the page without advancing the cursor`() = runBlocking {
    val (coord, _) = boundCoordinator()
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 9, hasMore = false, "units" to "\"imperial\""))
    server.onPull = { runBlocking { fence.fence { } } }
    coord.requestPull()
    coord.drainBurst()
    assertEquals(0L, store.readPullCursor(SyncTier.CORE))
    assertNull(appSettingJson("units"))
    assertTrue(pulled.isEmpty())
    assertNull(coord.statusSnapshot().lastSyncedAtMs)
  }

  @Test
  fun `downloadedRows resets after each burst and account reset clears lastSyncedAtMs`() = runBlocking {
    val (coord, _) = boundCoordinator()
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 2, hasMore = false, "units" to "\"imperial\""))
    val downloaded = mutableListOf<Int>()
    val unsub = coord.addListener { downloaded.add(it.downloadedRows) }
    coord.requestPull()
    coord.drainBurst()
    assertEquals(1, downloaded.max())
    assertEquals(0, coord.statusSnapshot().downloadedRows)
    downloaded.clear()
    coord.requestPull()
    coord.drainBurst()
    unsub()
    assertEquals(0, downloaded.max())
    assertEquals(nowMs, store.readLastSyncedAtMs())

    env = env.copy(accountId = "acc-2")
    coord.drainOnce()
    val snapshot = coord.statusSnapshot()
    assertEquals(0, snapshot.downloadedRows)
    assertNull(snapshot.lastSyncedAtMs)
    assertNull(store.readLastSyncedAtMs())
    assertEquals(0L, store.readPullCursor(SyncTier.CORE))
  }

  @Test
  fun `pull fan-out maps mutated tables to AppDataChanged scopes and history refreshes`() {
    val tables = setOf(
      SyncTable.APP_SETTINGS,
      SyncTable.BOARD_SETTINGS,
      SyncTable.ACCESSORY_BRAKE_LIGHT,
      SyncTable.VESC_FAULT_CAPTURES,
      SyncTable.BOARD_CONFIG_SCHEMAS,
      SyncTable.PLACES,
      SyncTable.TELEMETRY_MARKERS,
    )
    assertEquals(
      setOf(
        AppDataScope.SETTINGS,
        AppDataScope.BOARDS,
        AppDataScope.ACCESSORIES,
        AppDataScope.VESC_FAULTS,
        AppDataScope.BOARD_CONFIG_REVISIONS,
        AppDataScope.PLACES,
      ),
      SyncPullFanOut.scopes(tables),
    )
    assertTrue(SyncPullFanOut.historyChanged(tables))
    assertFalse(SyncPullFanOut.historyChanged(setOf(SyncTable.BOARDS, SyncTable.DIAGNOSTIC_EVENTS)))
  }

  @Test
  fun `wifi-only skipped rides pull reports waitingForWifi and does not stamp lastSyncedAtMs`() = runBlocking {
    enableRidesSync()
    store.writeSyncWifiOnly(true, 1000L)
    env = env.copy(ridesSyncEnabled = true, wifiOnly = true, onWifi = false)
    val (coord, _) = boundCoordinator()
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 3, hasMore = false, "units" to "\"imperial\""))
    coord.requestPull()
    coord.drainBurst()

    assertEquals(listOf(SyncTier.CORE), server.pullRequests.map { it.tier })
    assertEquals(SyncActivity.WAITING_FOR_WIFI, coord.statusSnapshot().activity)
    assertNull(coord.statusSnapshot().lastSyncedAtMs)
    assertNull(store.readLastSyncedAtMs())
  }

  @Test
  fun `pull exceeding maxDrainSteps keeps syncing true and preserves downloadedRows across yield`() = runBlocking {
    val (coord, _) = boundCoordinator()
    for (i in 1..52) {
      server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = i.toLong(), hasMore = i < 52, "k$i" to "\"v$i\""))
    }
    coord.requestPull()

    val firstWake = coord.drainBurst()
    assertEquals(nowMs, firstWake)
    val midSnapshot = coord.statusSnapshot()
    assertTrue(midSnapshot.syncing)
    assertEquals(50, midSnapshot.downloadedRows)

    val secondWake = coord.drainBurst()
    assertEquals(nowMs + SyncPolicy.IDLE_INTERVAL_MS, secondWake)
    val endSnapshot = coord.statusSnapshot()
    assertFalse(endSnapshot.syncing)
    assertEquals(0, endSnapshot.downloadedRows)
    assertEquals(52L, store.readPullCursor(SyncTier.CORE))
  }

  @Test
  fun `transient pull failure halves pull limit on retry and restores it after success`() = runBlocking {
    val (coord, _) = boundCoordinator()
    server.pullPages[SyncTier.CORE] = ArrayDeque(listOf(SyncResponse.Transient("network")))
    coord.requestPull()
    coord.drainBurst()

    nowMs += SyncPolicy.BACKOFF_START_MS
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 5, hasMore = false))
    coord.drainBurst()

    nowMs += SyncPolicy.IDLE_INTERVAL_MS
    server.queuePull(SyncTier.CORE, page(SyncTier.CORE, nextSeq = 6, hasMore = false))
    coord.requestPull()
    coord.drainBurst()

    assertEquals(listOf(MAX_SYNC_BATCH_ROWS, MAX_SYNC_BATCH_ROWS / 2, MAX_SYNC_BATCH_ROWS), server.pullRequests.map { it.limit })
  }

  @Test
  fun `same account moving to a new server origin re-arms and re-uploads local data`() = runBlocking {
    val (coord, _) = boundCoordinator()
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 2000)")
    }
    assertEquals(SyncPass.Sent(1, morePending = false), coord.drainOnce())
    assertEquals(0, store.pendingCount())

    env = env.copy(serverBaseUrl = "https://next.vescape.app")
    assertEquals(SyncPass.Sent(1, morePending = false), coord.drainOnce())
    assertEquals(2, server.receivedBatches.size)
  }

  @Test
  fun `accepted response ignores unknown table keys`() = runBlocking {
    val (coord, _) = boundCoordinator()
    db.useWriterConnection { w ->
      w.execSQL("INSERT INTO app_settings (key, value_json, updated_at) VALUES ('units', '\"metric\"', 2000)")
    }
    server.handler = {
      SyncResponse.Accepted("""{"accepted":{"appSettings":1,"futureWidgets":0,"legacyZones":3}}""")
    }
    assertEquals(SyncPass.Sent(1, morePending = false), coord.drainOnce())
    assertEquals(0, store.pendingCount())
  }

  private val chunkBoardId = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"

  private fun telemetryPayload(vararg offsets: Long): ByteArray = TelemetryChunkCodec.encode(
    offsets.map { TelemetrySample(60_000L + it, 0, 9, TELEMETRY_FLAG_KEYFRAME, List(TELEMETRY_CHUNK_VALUE_COLUMNS) { 3L }) },
  )

  private suspend fun writeLocalChunk(vararg offsets: Long) = db.useWriterConnection { w ->
    w.execSQL("INSERT OR IGNORE INTO boards (id, name, created_at) VALUES ('$chunkBoardId', 'GT', 500)")
    w.usePrepared(
      "INSERT INTO telemetry_chunks (board_key, minute_start_ms, codec_version, sample_count, first_at_ms, last_at_ms, payload) " +
        "SELECT key, 60000, 1, ?, ?, ?, ? FROM boards WHERE id = '$chunkBoardId'",
    ) { stmt ->
      stmt.bindInt(1, offsets.size)
      stmt.bindLong(2, 60_000 + offsets.first())
      stmt.bindLong(3, 60_000 + offsets.last())
      stmt.bindBlob(4, telemetryPayload(*offsets))
      stmt.step()
    }
  }

  private suspend fun localChunkOffsets(): List<Long> = db.useWriterConnection { w ->
    w.usePrepared("SELECT payload FROM telemetry_chunks") { stmt ->
      stmt.step()
      TelemetryChunkCodec.decode(stmt.getBlob(0)).map { it.capturedAtMs - 60_000 }
    }
  }

  private fun chunkBasePage(tier: SyncTier, nextSeq: Long, updatedAt: Long? = null, vararg offsets: Long): String {
    val rows = JSONObject()
    if (updatedAt != null) {
      rows.put(
        "telemetryChunks",
        JSONArray().put(
          JSONObject().put("boardId", chunkBoardId).put("minuteStartMs", 60_000).put("codecVersion", 1).put("sampleCount", offsets.size)
            .put("firstAtMs", 60_000 + offsets.first()).put("lastAtMs", 60_000 + offsets.last())
            .put("payload", Base64.getEncoder().encodeToString(telemetryPayload(*offsets))).put("updatedAt", updatedAt),
        ),
      )
    }
    return JSONObject().put("tier", tier.wire).put("nextSeq", nextSeq).put("hasMore", false).put("rows", rows).put("chunkBase", true).toString()
  }

  private fun conflicted(batch: JSONObject): SyncResponse {
    val accepted = JSONObject()
    for (name in batch.keys()) accepted.put(name, batch.getJSONArray(name).length())
    val key = JSONObject().put("boardId", chunkBoardId).put("minuteStartMs", 60_000)
    return SyncResponse.Accepted(
      JSONObject().put("accepted", accepted).put("chunkBase", true)
        .put("chunkConflicts", JSONObject().put("telemetryChunks", JSONArray().put(key))).toString(),
    )
  }

  private fun chunkPushes(): Int = server.receivedBatches.count { it.has("telemetryChunks") }

  private suspend fun chunkBaseCoordinator(): SyncCoordinator {
    val (coord, _) = boundCoordinator()
    enableRidesSync()
    server.queuePull(SyncTier.CORE, chunkBasePage(SyncTier.CORE, 1))
    server.queuePull(SyncTier.RIDES, chunkBasePage(SyncTier.RIDES, 1))
    coord.drainBurst()
    server.calls.clear()
    pulled.clear()
    writeLocalChunk(1_000)
    return coord
  }

  @Test
  fun `a chunk conflict pulls, merges and uploads in the same drain`() = runBlocking {
    val coord = chunkBaseCoordinator()
    var conflicts = 0
    server.handler = { batch ->
      if (conflicts > 0) server.acceptAll(batch) else {
        conflicts += 1
        server.queuePull(SyncTier.RIDES, chunkBasePage(SyncTier.RIDES, 2, 77, 2_000))
        conflicted(batch)
      }
    }
    coord.drainBurst()

    assertEquals(listOf("push", "pull:core", "pull:rides", "push"), server.calls.take(4))
    assertEquals(2, chunkPushes())
    val resent = server.receivedBatches.last().getJSONArray("telemetryChunks").getJSONObject(0)
    assertEquals(77L, resent.getLong("baseUpdatedAt"))
    assertEquals(listOf(1_000L, 2_000L), localChunkOffsets())
    assertTrue("the merged minute reaches the onPulled listeners", pulled.any { SyncTable.TELEMETRY_CHUNKS in it.mutatedTables })
    assertEquals(0, store.pendingCount())
    assertEquals(SyncActivity.UP_TO_DATE, coord.statusSnapshot().activity)
  }

  @Test
  fun `chunks wait for an unknown server and upload in the drain that learns it`() = runBlocking {
    for (riding in listOf(false, true)) {
      for (supported in listOf(true, false)) {
        tearDown()
        setUp()
        val coord = chunkBaseCoordinator()
        coord.setRidingSamples(riding)
        coord.drainBurst()
        db.useWriterConnection { it.execSQL(SyncSchema.FORGET_CHUNK_BASE_SQL) }
        db.useWriterConnection { it.execSQL("UPDATE telemetry_chunks SET payload = payload") }
        server.calls.clear()
        server.receivedBatches.clear()

        repeat(5) {
          val wakeAtMs = coord.drainBurst()
          assertTrue("a held chunk waits for a later wake, not a loop", wakeAtMs in nowMs + 1..nowMs + SyncPolicy.IDLE_INTERVAL_MS)
        }
        assertEquals(emptyList<String>(), server.calls)
        assertEquals(1, store.pendingCount())

        nowMs += SyncPolicy.IDLE_INTERVAL_MS
        if (supported) server.queuePull(SyncTier.CORE, chunkBasePage(SyncTier.CORE, 2))
        if (supported) server.queuePull(SyncTier.RIDES, chunkBasePage(SyncTier.RIDES, 2))
        coord.drainBurst()
        val pulls = if (riding) listOf("pull:core") else listOf("pull:core", "pull:rides")
        assertEquals("riding $riding, supported $supported", pulls + "push", server.calls.take(pulls.size + 1))
        val sent = server.receivedBatches.single().getJSONArray("telemetryChunks").getJSONObject(0)
        assertEquals(supported, sent.has("baseUpdatedAt"))
        assertEquals(0, store.pendingCount())
        assertTrue(recordedFailures.isEmpty())
      }
    }
  }

  @Test
  fun `a conflict takes no follow-up slot when a pull is already due`() = runBlocking {
    val coord = chunkBaseCoordinator()
    var version = 100L
    server.handler = { batch ->
      version += 1
      server.pullPages[SyncTier.RIDES] = ArrayDeque()
      server.queuePull(SyncTier.RIDES, chunkBasePage(SyncTier.RIDES, version, version, 1_000, 2_000))
      conflicted(batch)
    }
    repeat(SyncFollowUpBudget.MAX_PER_WINDOW + 1) { round ->
      if (round > 0) db.useWriterConnection { it.execSQL("UPDATE telemetry_chunks SET payload = payload") }
      if (round < SyncFollowUpBudget.MAX_PER_WINDOW) coord.requestPull()
      server.calls.clear()
      coord.drainBurst()
      assertEquals("round $round", listOf("push", "pull:core", "pull:rides"), server.calls)
    }
  }

  @Test
  fun `a server that conflicts forever cannot make the drain spin`() = runBlocking {
    val coord = chunkBaseCoordinator()
    var version = 100L
    server.handler = { batch ->
      version += 1
      server.pullPages[SyncTier.RIDES] = ArrayDeque()
      server.queuePull(SyncTier.RIDES, chunkBasePage(SyncTier.RIDES, version, version, version))
      conflicted(batch)
    }
    coord.drainBurst()
    val afterOneDrain = chunkPushes()
    assertTrue("$afterOneDrain pushes", afterOneDrain in 2..SyncFollowUpBudget.MAX_PER_WINDOW + 1)

    repeat(30) { coord.drainBurst() }
    assertTrue("${chunkPushes()} pushes", chunkPushes() <= afterOneDrain + 1)
    assertTrue(recordedFailures.isEmpty())

    nowMs += SyncPolicy.IDLE_INTERVAL_MS
    val before = chunkPushes()
    coord.drainBurst()
    assertTrue("the next idle interval tries again", chunkPushes() > before)
    assertTrue(chunkPushes() <= before + SyncFollowUpBudget.MAX_PER_WINDOW + 1)
  }

  @Test
  fun `the end of a recording pulls rides`() = runBlocking {
    val coord = chunkBaseCoordinator()
    coord.setRidingSamples(true)
    coord.requestPull()
    coord.drainBurst()
    assertFalse("rides are not pulled while riding", "pull:rides" in server.calls)
    server.calls.clear()
    coord.setRidingSamples(false)
    coord.drainBurst()
    assertTrue("pull:rides" in server.calls)
  }
}
