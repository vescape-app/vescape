package expo.modules.vescapecore.telemetry

import androidx.sqlite.db.SupportSQLiteDatabase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.Proxy
import expo.modules.vescapecore.config.RefloatConfigSchema
import expo.modules.vescapecore.config.RefloatConfigSchemaField
import expo.modules.vescapecore.config.RefloatConfigSchemaGroup
import expo.modules.vescapecore.config.RefloatConfigSchemaGroupItem
import expo.modules.vescapecore.config.RefloatConfigSchemaSubgroup
import expo.modules.vescapecore.config.RefloatConfigValueType
import expo.modules.vescapecore.config.RefloatFieldOverlay
import expo.modules.vescapecore.config.RefloatFieldOverlayEntry
import expo.modules.vescapecore.database.TuneProfileEntity
import expo.modules.vescapecore.database.VescapeDatabase

class TuneProfileCompatibilityTest {
  @Test
  fun profileMapIncludesRefloatBaseCompatibility() {
    val profile = TuneProfileEntity(
      id = "profile-1",
      boardId = "board-1",
      refloatBaseVersion = "1.3.0",
      name = "Main",
      fieldsJson = """{"kp":20}""",
      createdAt = 1000,
      updatedAt = 2000,
    )

    val map = profile.toMap()

    assertEquals("1.3.0", map["refloatBaseVersion"])
    assertEquals(mapOf("kp" to 20), map["fields"])
  }

  @Test
  fun tuneCompatibilityIgnoresPatchAndSuffixButRejectsUnknownVersions() {
    assertEquals("1.3", validRefloatBaseVersion("1.3.0"))
    assertEquals("1.1", validRefloatBaseVersion("1.1"))
    assertEquals(null, validRefloatBaseVersion(""))
    assertEquals(null, validRefloatBaseVersion(null))
    assertEquals("1.3", validRefloatBaseVersion("1.3.0-preview2"))
    assertEquals(null, validRefloatBaseVersion("Refloat 1.3.0"))
  }

  @Test
  fun migrationAddsRefloatBaseCompatibilityScope() {
    val sql = mutableListOf<String>()
    val db = Proxy.newProxyInstance(
      SupportSQLiteDatabase::class.java.classLoader,
      arrayOf(SupportSQLiteDatabase::class.java),
    ) { _, method, args ->
      if (method.name == "execSQL") {
        sql += args?.firstOrNull() as String
        null
      } else {
        throw UnsupportedOperationException(method.name)
      }
    } as SupportSQLiteDatabase

    VescapeDatabase.MIGRATION_23_24.migrate(db)

    assertTrue(sql.any { it == "ALTER TABLE tune_profiles ADD COLUMN refloat_base_version TEXT NOT NULL DEFAULT ''" })
    assertTrue(
      sql.any {
        it == "CREATE INDEX IF NOT EXISTS index_tune_profiles_board_id_refloat_base_version ON tune_profiles(board_id, refloat_base_version)"
      },
    )
  }

  @Test
  fun tuneFieldsKeepsOnlyVisibleTuneSubgroupFields() {
    val schema = RefloatConfigSchema(
      hash = "h1",
      fields = listOf(
        RefloatConfigSchemaField(id = "kp", type = RefloatConfigValueType.FLOAT32, label = "KP", unit = null, min = null, max = null, offset = 0),
        RefloatConfigSchemaField(id = "hidden_tune", type = RefloatConfigValueType.FLOAT32, label = "Hidden", unit = null, min = null, max = null, offset = 4),
        RefloatConfigSchemaField(id = "haptic_buzz_intensity", type = RefloatConfigValueType.UINT8, label = "Buzz", unit = null, min = null, max = null, offset = 8),
      ),
      groups = listOf(
        RefloatConfigSchemaGroup(
          name = "Tune",
          subgroups = listOf(
            RefloatConfigSchemaSubgroup(
              name = "Tune",
              items = listOf(
                RefloatConfigSchemaGroupItem.Field("kp"),
                RefloatConfigSchemaGroupItem.Field("hidden_tune"),
              ),
            ),
            RefloatConfigSchemaSubgroup(
              name = "Haptic Feedback",
              items = listOf(RefloatConfigSchemaGroupItem.Field("haptic_buzz_intensity")),
            ),
          ),
        ),
      ),
    )
    val overlay = RefloatFieldOverlay(
      mapOf("hidden_tune" to RefloatFieldOverlayEntry(hidden = true)),
    )

    val filtered = overlay.tuneFields(
      mapOf("kp" to 22.5, "hidden_tune" to 1.0, "haptic_buzz_intensity" to 3),
      schema,
    )

    assertEquals(mapOf("kp" to 22.5), filtered)
  }

  @Test
  fun completedTuneProfileFieldsAddOnlyMissingBoardFields() {
    val completed = completedTuneProfileFieldsJson(
      """{"kp":20.0,"booster_angle":4.0}""",
      mapOf("kp" to 22.5, "booster_angle" to 8.0, "noseangling_speed" to 5.0),
    )

    val fields = org.json.JSONObject(checkNotNull(completed))
    assertEquals(20.0, fields.getDouble("kp"), 0.0)
    assertEquals(4.0, fields.getDouble("booster_angle"), 0.0)
    assertEquals(5.0, fields.getDouble("noseangling_speed"), 0.0)
    assertEquals(3, fields.length())
  }

  @Test
  fun completedTuneProfileFieldsIsNullWhenNothingIsMissing() {
    assertEquals(null, completedTuneProfileFieldsJson("""{"kp":20.0}""", mapOf("kp" to 22.5)))
  }
}
