package expo.modules.vescapecore.telemetry

import androidx.room.Room
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import app.vescape.core.battery.ExternalBattery
import expo.modules.vescapecore.database.AppSettingEntity
import expo.modules.vescapecore.database.SyncActionLog
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.VescapeRoomDatabase
import expo.modules.vescapecore.externalbattery.EXTERNAL_BATTERY_DEVICE_KEY_PREFIX
import expo.modules.vescapecore.externalbattery.EXTERNAL_BATTERY_KEY_PREFIX
import expo.modules.vescapecore.externalbattery.ExternalBatteryStore
import java.io.File
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** @parity /modules/vescape-core/persistence-macos/ExternalBatteryContract.swift `runExternalBatteryContract` */
class ExternalBatteryStoreHostTest {
  private val fixture = JSONObject(File("../shared/external-battery-persistence-contract.json").readText())

  private fun JSONObject.text(key: String): String? = if (isNull(key)) null else getString(key)
  private fun JSONObject.battery() =
    ExternalBattery(getString("id"), getString("name"), getString("type"), text("boardId"), text("deviceId"))

  @Test fun batteriesKeepTheirSyncedEntryAndPhoneLinkApart(): Unit = runBlocking {
    assertEquals("external-battery-storage", fixture.getString("scenario"))
    val db = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate)
      .setDriver(BundledSQLiteDriver()).build()
    try {
      val dao = db.vescapeDao()
      val store = ExternalBatteryStore(dao)
      val entries = fixture.getJSONArray("batteries")
      val batteries = List(entries.length()) { entries.getJSONObject(it).battery() }
      batteries.reversed().forEach { battery ->
        battery.deviceId?.let { store.linkDevice(battery.id, it, 1) }
        store.save(battery, 1)
      }
      val malformed = fixture.getJSONObject("malformed")
      malformed.keys().forEach { dao.upsertAppSetting(AppSettingEntity(it, malformed.getString(it), 1)) }
      assertEquals(batteries, store.batteries())
      assertTrue(SyncActionLog.isLocalOnlyAppSetting(EXTERNAL_BATTERY_DEVICE_KEY_PREFIX + "battery-2"))
      assertFalse(SyncActionLog.isLocalOnlyAppSetting(EXTERNAL_BATTERY_KEY_PREFIX + "battery-2"))

      val edited = fixture.getJSONObject("edited").battery()
      store.save(edited, 2)
      assertEquals(edited, store.batteries().single { it.id == edited.id })
      store.linkDevice(edited.id, fixture.getString("relinkedDeviceId"), 3)
      assertEquals(fixture.getString("relinkedDeviceId"), store.batteries().single { it.id == edited.id }.deviceId)
      assertEquals(2L, dao.getAppSetting(EXTERNAL_BATTERY_KEY_PREFIX + edited.id)?.updatedAt)

      val deletedId = fixture.getString("deletedId")
      store.delete(deletedId)
      assertEquals(batteries.filter { it.id != deletedId }, store.batteries())
      assertEquals(null, dao.getAppSetting(EXTERNAL_BATTERY_DEVICE_KEY_PREFIX + deletedId))
      val syncedDeletes = fixture.getJSONArray("syncedDeletes")
      assertEquals(List(syncedDeletes.length(), syncedDeletes::getString), dao.getSyncActions().map { it.entityId })
    } finally {
      db.close()
    }
  }
}
