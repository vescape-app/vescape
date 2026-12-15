package expo.modules.vescapecore.database

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useWriterConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import expo.modules.vescapecore.telemetry.TelemetryMaintenancePersistence
import expo.modules.vescapecore.telemetry.TelemetryTimeRange
import java.io.File
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * @parity /modules/vescape-core/persistence-macos/SyncActionLogContract.swift `runSyncActionLogContract`
 */
class SyncActionLogHostTest {
  private val fixture = JSONObject(File("../shared/sync-action-log-contract.json").readText())

  private fun JSONObject.range() = TelemetryTimeRange(getLong("fromMs"), getLong("toMs"))
  private fun JSONObject.text(key: String): String? = if (!has(key) || isNull(key)) null else getString(key)

  @Test fun riderDeletesRecordTypedSyncActionsInTheirTransaction(): Unit = runBlocking {
    assertEquals("sync-action-log", fixture.getString("scenario"))
    val db = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    try {
      val dao = db.vescapeDao()
      suspend fun sql(statement: String) = db.useWriterConnection { it.execSQL(statement) }
      val seed = fixture.getJSONArray("seed")
      for (index in 0 until seed.length()) sql(seed.getString(index))
      val startedAt = System.currentTimeMillis()

      dao.deleteAppSetting("units")
      dao.deleteAppSetting("maintenanceJob.cleanup")
      dao.deleteAppSetting("missing")
      dao.deleteBoardSetting("board-a", "ignoredConfigChangeFields")
      dao.deleteBoardWarning("board-a", "fault")
      dao.deleteAlertRule("board-a", "rule-1")
      dao.deleteTuneProfileSafe("tune-2")
      dao.deletePrivacyZone("zone-1")
      dao.deleteFavorite("fav-1")
      dao.deleteFavorite("fav-1")
      dao.forgetAccessory("acc-1")
      sql(fixture.getString("rollbackTrigger"))
      try {
        dao.forgetAccessory("acc-2")
        fail("accessory delete failure reported success")
      } catch (_: Exception) {
      }
      dao.deleteBoardWithSettings("board-b", 5)

      val maintenance = TelemetryMaintenancePersistence(dao)
      val board = fixture.getJSONObject("boardRange")
      maintenance.deleteRanges(listOf(board.range()), board.getString("boardId"), allBoards = false)
      maintenance.deleteRanges(listOf(fixture.getJSONObject("unownedRange").range()), null, allBoards = false)
      maintenance.clear(listOf(fixture.getJSONObject("favoriteRange").range()), fixture.getLong("clearAtMs"))

      val expected = fixture.getJSONArray("expected")
      val actions = dao.getSyncActions()
      assertEquals(expected.length(), actions.size)
      actions.forEachIndexed { index, action ->
        val want = expected.getJSONObject(index)
        assertEquals("$index target", want.getString("target"), action.target)
        assertEquals("$index board", want.text("boardId"), action.boardId)
        assertEquals("$index entity", want.text("entityId"), action.entityId)
        assertEquals("$index scope", want.text("scope"), action.scope)
        assertEquals("$index start", if (want.has("startMs")) want.getLong("startMs") else null, action.startMs)
        assertEquals("$index end", if (want.has("endMs")) want.getLong("endMs") else null, action.endMs)
        if (want.has("deletedAt")) assertEquals("$index deletedAt", want.getLong("deletedAt"), action.deletedAt)
        else assertTrue("$index deletedAt is the delete time", action.deletedAt in startedAt..System.currentTimeMillis())
      }
    } finally {
      db.close()
    }
  }
}
