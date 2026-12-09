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
  fun `413 shrinks batch and retries, 429 honours Retry-After, 5xx backs off, and 409 pauses with diagnostic`() = runBlocking {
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
    assertEquals(SyncPass.Waiting(nowMs + 60_000L), coord.drainOnce())
    nowMs += 60_000L

    server.handler = { SyncResponse.Invalid(409, "dependency-conflict") }
    assertEquals(SyncPass.Paused(SyncPauseReason.PROTOCOL), coord.drainOnce())
    assertEquals(1, recordedFailures.size)
    assertEquals(SyncPauseReason.PROTOCOL to "409:dependency-conflict", recordedFailures.single())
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
    coord.onCredentialProvisioned("acc-1", "https://api.vescape.app")
    coord.stop()
    assertEquals(SyncBinding("acc-1", "https://api.vescape.app", nowMs), store.readBinding())
    assertTrue(coord.drainOnce() is SyncPass.Sent)
    assertTrue(store.readCursor(SyncTable.BOARDS) > 0L)

    coord.onCredentialProvisioned("acc-2", "https://api.vescape.app")
    coord.stop()
    assertEquals("acc-2", store.readBinding()?.accountId)
    assertEquals(0L, store.readCursor(SyncTable.BOARDS))
    assertEquals(1, store.pendingCount())

    coord.teardownForAccountDeletion()
    assertNull(store.readBinding())
    assertEquals(0L, store.readCursor(SyncTable.BOARDS))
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
}
