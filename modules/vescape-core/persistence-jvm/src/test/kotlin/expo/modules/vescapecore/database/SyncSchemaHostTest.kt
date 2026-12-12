package expo.modules.vescapecore.database

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useReaderConnection
import androidx.room.useWriterConnection
import androidx.sqlite.SQLiteConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.execSQL
import expo.modules.vescapecore.telemetry.TelemetryMaintenancePersistence
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/persistence-macos/SyncSchemaContract.swift `runSyncSchemaContract`
 */
class SyncSchemaHostTest {
  private fun SQLiteConnection.long(sql: String): Long = prepare(sql).use { it.step(); it.getLong(0) }

  private fun <T> withDatabase(block: suspend (VescapeDao) -> T): T = runBlocking {
    val path = Files.createTempDirectory("sync-schema").resolve("vescape.sqlite").toString()
    val room = Room.databaseBuilder<VescapeRoomDatabase>(path).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    try {
      block(room.vescapeDao())
    } finally {
      room.close()
    }
  }

  private fun favorite(id: String, name: String) =
    FavoriteEntity(id, "board-a", name, 900, 1100, 105, 106, 1, 0, 200, 100, 2400, 2468, 2)

  @Test fun everyWriteAllocatesTheNextGlobalSequence() = withDatabase { dao ->
    dao.upsertBoard(BoardEntity("board-a", "A", null, 100))
    val inserted = dao.getBoard("board-a")!!
    assertEquals(1, inserted.syncSeq)
    assertTrue("trigger stamps updated_at", inserted.updatedAt > 0)

    dao.upsertBoard(BoardEntity("board-a", "Renamed", null, 100))
    assertEquals(2, dao.getBoard("board-a")!!.syncSeq)

    dao.upsertAppSetting(AppSettingEntity("units", "\"metric\"", 7))
    dao.upsertAppSetting(AppSettingEntity("units", "\"imperial\"", 8))
    val setting = dao.getAppSetting("units")!!
    assertEquals("REPLACE re-inserts with a fresh sequence", 4, setting.syncSeq)
    assertEquals("writer-stamped updated_at is left to the DAO", 8, setting.updatedAt)

    dao.insertFavorite(favorite("fav", "first"))
    val stale = dao.getFavorite("fav")!!
    dao.updateFavorite(favorite("fav", "second"))
    dao.updateFavorite(favorite("fav", "third").also { it.syncSeq = stale.syncSeq })
    assertEquals("a stale entity write still advances", 7, dao.getFavorite("fav")!!.syncSeq)
  }

  @Test fun pullActiveSuppressesEverySyncTrigger(): Unit = runBlocking {
    val room = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    try {
      val dao = room.vescapeDao()
      suspend fun sql(statement: String) = room.useWriterConnection { it.execSQL(statement) }
      val triggers = room.useReaderConnection { connection ->
        connection.usePrepared("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'") { stmt ->
          buildList { while (stmt.step()) add(stmt.getText(0) to stmt.getText(1)) }
        }
      }
      assertTrue(triggers.isNotEmpty())
      triggers.forEach { (name, body) -> assertTrue("$name is guarded", body.contains("name = 'pull_active' AND value = 1")) }

      dao.upsertBoard(BoardEntity("board-a", "A", null, 100))
      sql("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 1)")
      sql("UPDATE boards SET name = 'Pulled', sync_seq = 0, updated_at = 5 WHERE id = 'board-a'")
      dao.upsertAppSetting(AppSettingEntity("units", "\"metric\"", 7))
      val pulled = dao.getBoard("board-a")!!
      assertEquals("pull writes keep the server sequence", 0, pulled.syncSeq)
      assertEquals("pull writes keep the server updated_at", 5, pulled.updatedAt)
      assertEquals(0, dao.getAppSetting("units")!!.syncSeq)

      sql("INSERT OR REPLACE INTO sync_sequences (name, value) VALUES ('pull_active', 0)")
      dao.upsertAppSetting(AppSettingEntity("units", "\"imperial\"", 8))
      assertEquals("triggers resume after the pull", 2, dao.getAppSetting("units")!!.syncSeq)
    } finally {
      room.close()
    }
  }

  @Test fun restoreResetsTheBindingButClearHistoryKeepsIt(): Unit = runBlocking {
    val path = Files.createTempDirectory("sync-restore").resolve("vescape.sqlite").toString()
    suspend fun withRoom(block: suspend (VescapeDao) -> Unit) {
      val room = Room.databaseBuilder<VescapeRoomDatabase>(path).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
      try { block(room.vescapeDao()) } finally { room.close() }
    }
    val syncState = listOf("sync_binding", "sync_cursors", "sync_pull_cursors", "sync_actions")
    withRoom { it.upsertBoard(BoardEntity("board-a", "A", null, 100)) }
    BundledSQLiteDriver().open(path).use {
      it.execSQL("INSERT INTO sync_binding (id, account_id, server_base_url, bound_at) VALUES (1, 'acct', 'https://sync', 5)")
      it.execSQL("INSERT INTO sync_cursors (table_name, uploaded_seq) VALUES ('boards', 3)")
      it.execSQL("INSERT INTO sync_pull_cursors (tier, after_seq) VALUES ('core', 4)")
      it.execSQL("INSERT INTO sync_actions (target, scope, board_id, start_ms, end_ms, deleted_at) VALUES ('telemetryRange', 'all', 'board-a', 1, 2, 9)")
    }
    withRoom { TelemetryMaintenancePersistence(it).clear(emptyList()) }
    BundledSQLiteDriver().open(path).use { connection ->
      syncState.forEach { assertEquals("Clear History keeps $it", if (it == "sync_actions") 2L else 1L, connection.long("SELECT COUNT(*) FROM $it")) }
      val sequence = connection.long("SELECT value FROM sync_sequences WHERE name = 'global'")
      prepareRestoredDatabase(connection)
      syncState.forEach { assertEquals("restore empties $it", 0, connection.long("SELECT COUNT(*) FROM $it")) }
      assertTrue("restore never rewinds the sequence", connection.long("SELECT value FROM sync_sequences WHERE name = 'global'") >= sequence)
    }
  }
}
