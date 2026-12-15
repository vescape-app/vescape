package expo.modules.vescapecore.telemetry

import androidx.room.Room
import expo.modules.vescapecore.database.SyncSchema
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import expo.modules.vescapecore.database.AccessoryBrakeLightEntity
import expo.modules.vescapecore.database.AccessoryCapabilitySettingsEntity
import expo.modules.vescapecore.database.AccessoryGroundClearanceEntity
import expo.modules.vescapecore.database.SavedAccessoryEntity
import expo.modules.vescapecore.database.VescapeRoomDatabase

/**
 * @parity /modules/vescape-core/persistence-macos/main.swift `accessory-enrollment-close-reopen`
 */
class AccessoryPersistenceHostTest {
  private fun fixture(): JSONObject =
    JSONObject(Files.readString(java.nio.file.Path.of("../shared/accessory-persistence-contract.json")))

  @Test fun anAccessorySurvivesCloseReopenAndARenameNeverDuplicatesIt(): Unit = runBlocking {
    val contract = fixture()
    assertEquals("accessory-enrollment-close-reopen", contract.getString("scenario"))
    val spec = contract.getJSONObject("accessory")
    val other = contract.getJSONObject("other")

    val path = Files.createTempFile("vescape-accessories", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate)
      .setDriver(BundledSQLiteDriver())
      .build()

    var db = open()
    var store = AccessoryPersistence(db.vescapeDao())

    val enrolled = SavedAccessoryEntity(
      accessoryId = spec.getString("accessoryId"),
      name = spec.getString("name"),
      firmwareVersion = spec.getString("firmwareVersion"),
      protocolVersion = spec.getInt("protocolVersion"),
      deviceId = spec.getString("deviceId"),
      capabilitiesJson = spec.getString("capabilitiesJson"),
      enrolledAt = spec.getLong("enrolledAt"),
      lastConnectedAt = null,
    )
    store.upsert(enrolled)
    store.upsert(
      SavedAccessoryEntity(
        accessoryId = other.getString("accessoryId"),
        name = other.getString("name"),
        firmwareVersion = other.getString("firmwareVersion"),
        protocolVersion = other.getInt("protocolVersion"),
        deviceId = other.getString("deviceId"),
        capabilitiesJson = other.getString("capabilitiesJson"),
        enrolledAt = other.getLong("enrolledAt"),
        lastConnectedAt = null,
      ),
    )
    db.close()

    db = open()
    store = AccessoryPersistence(db.vescapeDao())
    val reopened = store.getAccessories()
    assertEquals(listOf(spec.getString("accessoryId"), other.getString("accessoryId")), reopened.map { it.accessoryId })
    assertEquals(spec.getString("capabilitiesJson"), reopened.first().capabilitiesJson)
    assertNull(reopened.first().lastConnectedAt)

    val observed = enrolled.copy(
      name = spec.getString("renamedTo"),
      firmwareVersion = spec.getString("updatedFirmwareVersion"),
      deviceId = spec.getString("movedDeviceId"),
      capabilitiesJson = spec.getString("changedCapabilitiesJson"),
      enrolledAt = spec.getLong("reEnrolledAt"),
      lastConnectedAt = spec.getLong("connectedAt"),
    )
    assertTrue(store.revalidate(observed))
    assertEquals(2, store.getAccessories().size)

    assertFalse(store.revalidate(observed.copy(accessoryId = "not-enrolled")))
    assertEquals(2, store.getAccessories().size)
    db.close()

    db = open()
    store = AccessoryPersistence(db.vescapeDao())
    val persisted = store.getAccessory(spec.getString("accessoryId"))!!
    assertEquals(spec.getString("renamedTo"), persisted.name)
    assertEquals(spec.getString("updatedFirmwareVersion"), persisted.firmwareVersion)
    assertEquals(spec.getString("movedDeviceId"), persisted.deviceId)
    assertEquals(spec.getLong("connectedAt"), persisted.lastConnectedAt)
    assertEquals(spec.getLong("enrolledAt"), persisted.enrolledAt)
    assertEquals(spec.getString("capabilitiesJson"), persisted.capabilitiesJson)

    assertTrue(store.forget(spec.getString("accessoryId")))
    assertFalse(store.forget(spec.getString("accessoryId")))
    db.close()

    db = open()
    store = AccessoryPersistence(db.vescapeDao())
    assertEquals(listOf(other.getString("accessoryId")), store.getAccessories().map { it.accessoryId })
    db.close()
    Files.deleteIfExists(path)
  }

  @Test fun calibrationSurvivesRestartAndIsForgottenWithItsAccessory(): Unit = runBlocking {
    val contract = fixture()
    val spec = contract.getJSONObject("accessory")
    val other = contract.getJSONObject("other")
    val clearance = contract.getJSONObject("groundClearance")
    val accessoryId = spec.getString("accessoryId")
    val otherId = other.getString("accessoryId")
    val nose = clearance.getString("capabilityId")
    val tail = clearance.getString("tailCapabilityId")

    val path = Files.createTempFile("vescape-ground-clearance", ".db")
    Files.deleteIfExists(path)
    fun open() = Room.databaseBuilder<VescapeRoomDatabase>(path.toString()).addCallback(SyncSchema.onCreate)
      .setDriver(BundledSQLiteDriver())
      .build()

    fun row(owner: String, capabilityId: String, json: JSONObject) = AccessoryGroundClearanceEntity(
      accessoryId = owner,
      capabilityId = capabilityId,
      nearCm = json.getDouble("nearCm"),
      farCm = json.getDouble("farCm"),
      direction = json.getString("direction"),
      strengthPercent = json.getInt("strengthPercent"),
      updatedAt = json.getLong("updatedAt"),
    )

    var db = open()
    var store = AccessoryPersistence(db.vescapeDao())
    for (owner in listOf(spec, other)) {
      store.upsert(
        SavedAccessoryEntity(
          accessoryId = owner.getString("accessoryId"),
          name = owner.getString("name"),
          firmwareVersion = owner.getString("firmwareVersion"),
          protocolVersion = owner.getInt("protocolVersion"),
          deviceId = owner.getString("deviceId"),
          capabilitiesJson = owner.getString("capabilitiesJson"),
          enrolledAt = owner.getLong("enrolledAt"),
          lastConnectedAt = null,
        ),
      )
    }
    val light = contract.getJSONObject("brakeLight")
    val lightRow = AccessoryBrakeLightEntity(accessoryId, light.getString("capabilityId"), light.getInt("sensitivity"), light.getString("parked"))
    store.saveBrakeLight(lightRow)
    store.saveBrakeLight(lightRow.copy(accessoryId = otherId))
    val switchSpec = contract.getJSONObject("capabilitySettings")
    val switchRow = AccessoryCapabilitySettingsEntity(accessoryId, nose, switchSpec.getBoolean("enabled"), switchSpec.getDouble("samplingRateHz"))
    val otherSwitch = switchRow.copy(accessoryId = otherId, samplingRateHz = switchSpec.getDouble("otherSamplingRateHz"))
    store.saveCapabilitySettings(switchRow)
    store.saveCapabilitySettings(otherSwitch)
    store.saveGroundClearance(row(accessoryId, nose, clearance.getJSONObject("calibration")))
    store.saveGroundClearance(row(accessoryId, tail, clearance.getJSONObject("tailCalibration")))
    store.saveGroundClearance(
      row(otherId, other.getString("capabilityId"), other.getJSONObject("calibration")),
    )
    db.close()

    db = open()
    store = AccessoryPersistence(db.vescapeDao())
    assertEquals(listOf(lightRow, lightRow.copy(accessoryId = otherId)).sortedBy { it.accessoryId }, store.getBrakeLights())
    assertEquals(listOf(switchRow, otherSwitch).sortedBy { it.accessoryId }, store.getCapabilitySettings())
    val reopened = store.getGroundClearance(accessoryId, nose)!!
    assertEquals(clearance.getJSONObject("calibration").getDouble("nearCm"), reopened.nearCm, 0.0)
    assertEquals(clearance.getJSONObject("calibration").getDouble("farCm"), reopened.farCm, 0.0)
    assertEquals(clearance.getJSONObject("calibration").getString("direction"), reopened.direction)
    assertEquals(
      clearance.getJSONObject("calibration").getInt("strengthPercent"),
      reopened.strengthPercent,
    )
    assertEquals(3, store.getGroundClearances().size)

    store.saveGroundClearance(row(accessoryId, nose, clearance.getJSONObject("recalibrated")))
    assertEquals(3, store.getGroundClearances().size)
    assertEquals(
      clearance.getJSONObject("recalibrated").getDouble("nearCm"),
      store.getGroundClearance(accessoryId, nose)!!.nearCm,
      0.0,
    )
    assertEquals(
      clearance.getJSONObject("tailCalibration").getString("direction"),
      store.getGroundClearance(accessoryId, tail)!!.direction,
    )

    assertTrue(
      store.revalidate(
        store.getAccessory(accessoryId)!!.copy(
          name = spec.getString("renamedTo"),
          lastConnectedAt = spec.getLong("connectedAt"),
        ),
      ),
    )
    assertEquals(3, store.getGroundClearances().size)
    assertEquals(spec.getString("capabilitiesJson"), store.getAccessory(accessoryId)!!.capabilitiesJson)

    store.saveCapabilitySettings(switchRow.copy(enabled = true))
    assertEquals(switchRow.samplingRateHz, store.getCapabilitySettings().first { it.accessoryId == accessoryId }.samplingRateHz)
    assertEquals(3, store.getGroundClearances().size)
    assertEquals(otherSwitch, store.getCapabilitySettings().first { it.accessoryId == otherId })
    store.saveCapabilitySettings(switchRow)

    assertTrue(store.adoptCapabilities(accessoryId, spec.getString("changedCapabilitiesJson")))
    assertEquals(
      spec.getString("changedCapabilitiesJson"),
      store.getAccessory(accessoryId)!!.capabilitiesJson,
    )
    assertFalse(store.adoptCapabilities("not-enrolled", spec.getString("capabilitiesJson")))
    db.close()

    db = open()
    store = AccessoryPersistence(db.vescapeDao())
    assertTrue(store.clearGroundClearance(accessoryId, tail))
    assertFalse(store.clearGroundClearance(accessoryId, tail))
    assertEquals(2, store.getGroundClearances().size)

    assertTrue(store.forget(accessoryId))
    assertEquals(listOf(lightRow.copy(accessoryId = otherId)), store.getBrakeLights())
    assertEquals(listOf(otherSwitch), store.getCapabilitySettings())
    var rejectedOrphan = false
    try { store.saveCapabilitySettings(switchRow) } catch (_: IllegalStateException) { rejectedOrphan = true }
    assertTrue(rejectedOrphan)
    db.close()

    db = open()
    store = AccessoryPersistence(db.vescapeDao())
    assertNull(store.getGroundClearance(accessoryId, nose))
    assertEquals(
      listOf(otherId),
      store.getGroundClearances().map { it.accessoryId },
    )
    db.close()
    Files.deleteIfExists(path)
  }
}
