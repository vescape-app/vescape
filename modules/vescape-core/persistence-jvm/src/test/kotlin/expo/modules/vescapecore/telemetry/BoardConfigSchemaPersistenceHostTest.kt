package expo.modules.vescapecore.telemetry

import androidx.room.Room
import expo.modules.vescapecore.database.SyncSchema
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import expo.modules.vescapecore.config.BoardConfigChangeDiff
import expo.modules.vescapecore.config.BoardConfigChangeNotice
import expo.modules.vescapecore.config.BoardConfigRevisionSource
import expo.modules.vescapecore.config.RefloatConfigSchemaParser
import expo.modules.vescapecore.database.BoardConfigChangeNoticeEntity
import expo.modules.vescapecore.database.BoardConfigValuesEntity
import expo.modules.vescapecore.database.TuneProfileEntity
import expo.modules.vescapecore.database.VescapeRoomDatabase
import java.nio.file.Files
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/persistence-macos/main.swift `runBoardConfigSchemaContract`
 */
class BoardConfigSchemaPersistenceHostTest {
  private val sampleXml = """
    <ConfigParams>
      <Params>
        <kp>
          <type>1</type>
          <vTx>7</vTx>
          <vTxDoubleScale>10</vTxDoubleScale>
          <longName>Angle P</longName>
          <valDouble>20</valDouble>
        </kp>
        <startup_pushstart_enabled>
          <type>5</type>
          <longName>Push Start</longName>
          <valInt>1</valInt>
        </startup_pushstart_enabled>
      </Params>
      <SerOrder>
        <ser>kp</ser>
        <ser>startup_pushstart_enabled</ser>
      </SerOrder>
      <Grouping>
        <group>
          <groupName>General</groupName>
          <subgroup>
            <subgroupName>Tune</subgroupName>
            <subgroupParams>
              <param>::sep::PID</param>
              <param>kp</param>
              <param>startup_pushstart_enabled</param>
            </subgroupParams>
          </subgroup>
        </group>
      </Grouping>
    </ConfigParams>
  """.trimIndent()

  private fun open(path: String) =
    Room.databaseBuilder<VescapeRoomDatabase>(path).addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()

  @Test
  fun deduplicatesSchemasAcrossBoardsAndSkipsFalseBoolUpgradeNotice(): Unit = runBlocking {
    val file = Files.createTempFile("vescape-schema-contract", ".db").toFile()
    try {
      val schema = RefloatConfigSchemaParser.parse(sampleXml.encodeToByteArray())
      val room = open(file.path)
      try {
        val dao = room.vescapeDao()
        val persistence = ConfigPersistence(dao)

        dao.upsertBoardConfigValues(
          BoardConfigValuesEntity("board-a", "1.3", """{"kp":20.0,"startup_pushstart_enabled":1.0}""", 1000L, null),
        )
        assertNull(dao.getLatestBoardConfigValues("board-a")?.schemaHash)

        val notice = persistence.saveFreshBoard(
          boardId = "board-a",
          base = "1.3",
          values = mapOf("kp" to 20.0, "startup_pushstart_enabled" to true),
          capturedAt = 2000L,
          schema = schema,
        )
        assertNull("Upgrade from 1.0 to true on BOOL field must not raise Change Notice", notice.notice)
        assertEquals(1, dao.countBoardConfigSchemas())
        assertEquals(schema.hash, dao.getBoardConfigValues("board-a", "1.3")?.schemaHash)

        persistence.saveFreshBoard(
          boardId = "board-b",
          base = "1.3",
          values = mapOf("kp" to 22.0, "startup_pushstart_enabled" to false),
          capturedAt = 3000L,
          schema = schema,
        )
        assertEquals(1, dao.countBoardConfigSchemas())
        assertEquals(2000L, dao.getBoardConfigSchema(schema.hash)?.createdAt)
        assertEquals(schema.hash, dao.getBoardConfigValues("board-b", "1.3")?.schemaHash)
      } finally {
        room.close()
      }

      val reopened = open(file.path)
      try {
        var parseErrors = 0
        val dao = reopened.vescapeDao()
        val persistence = ConfigPersistence(dao, onInvalidSchemaXml = { parseErrors++ })
        val loaded = persistence.loadSchema(schema.hash)
        assertNotNull(loaded)
        assertEquals(schema.hash, loaded?.hash)
        assertEquals(schema.fields, loaded?.fields)
        assertEquals(schema.groups, loaded?.groups)
        assertEquals(0, parseErrors)

        dao.insertBoardConfigSchemaIfAbsent(
          expo.modules.vescapecore.database.BoardConfigSchemaEntity("corrupt-hash", "<not-xml", 4000L),
        )
        assertNull(persistence.loadSchema("corrupt-hash"))
        assertEquals(1, parseErrors)
      } finally {
        reopened.close()
      }
    } finally {
      file.delete()
    }
  }

  @Test
  fun fillsMissingTuneFieldsInSavedProfilesInsideTheBoardConfigSave(): Unit = runBlocking {
    val file = Files.createTempFile("vescape-tune-fill-contract", ".db").toFile()
    try {
      val schema = RefloatConfigSchemaParser.parse(sampleXml.encodeToByteArray())
      val room = open(file.path)
      try {
        val dao = room.vescapeDao()
        val persistence = ConfigPersistence(dao)
        dao.upsertTuneProfile(
          TuneProfileEntity(
            id = "legacy-tune",
            boardId = "board-tune",
            refloatBaseVersion = "1.3",
            name = "Main",
            fieldsJson = """{"kp":18.0}""",
            createdAt = 500L,
            updatedAt = 500L,
          ),
        )

        val filled = persistence.saveFreshBoard(
          boardId = "board-tune",
          base = "1.3",
          values = mapOf("kp" to 20.0, "startup_pushstart_enabled" to true),
          capturedAt = 13_000L,
          schema = schema,
        )
        assertTrue(filled.tuneProfilesCompleted)
        val profile = dao.getTuneProfile("legacy-tune")
        val fields = JSONObject(profile!!.fieldsJson)
        assertEquals(18.0, fields.getDouble("kp"), 0.0)
        assertTrue(fields.getBoolean("startup_pushstart_enabled"))
        assertEquals(500L, profile.updatedAt)

        val repeated = persistence.saveFreshBoard(
          boardId = "board-tune",
          base = "1.3",
          values = mapOf("kp" to 20.0, "startup_pushstart_enabled" to true),
          capturedAt = 14_000L,
          schema = schema,
        )
        assertFalse(repeated.tuneProfilesCompleted)

        val withoutSchema = persistence.saveFreshBoard(
          boardId = "board-tune",
          base = "1.3",
          values = mapOf("kp" to 20.0, "startup_pushstart_enabled" to true, "extra" to 1.0),
          capturedAt = 15_000L,
          schema = null,
        )
        assertFalse(withoutSchema.tuneProfilesCompleted)
        assertFalse(JSONObject(dao.getTuneProfile("legacy-tune")!!.fieldsJson).has("extra"))
      } finally {
        room.close()
      }
    } finally {
      file.delete()
    }
  }

  @Test
  fun recordsRevisionsForReadsWritesIgnoredFieldsAndSurvivesLinkIntegrityClear(): Unit = runBlocking {
    val file = Files.createTempFile("vescape-revision-contract", ".db").toFile()
    try {
      val schema = RefloatConfigSchemaParser.parse(sampleXml.encodeToByteArray())
      fun rawBytes(kp: Double, pushStart: Boolean): ByteArray {
        val scaled = (kp * 10.0).toInt()
        return byteArrayOf(
          ((scaled ushr 8) and 0xff).toByte(),
          (scaled and 0xff).toByte(),
          if (pushStart) 1 else 0,
        )
      }
      val room = open(file.path)
      try {
        val dao = room.vescapeDao()
        val persistence = ConfigPersistence(dao)

        val firstNotice = persistence.saveFreshBoard(
          boardId = "board-rev",
          base = "1.3",
          values = mapOf("kp" to 20.0, "startup_pushstart_enabled" to true),
          capturedAt = 1000L,
          schema = schema,
          refloatVersion = "1.3.0",
          rawConfig = rawBytes(20.0, true),
          packageSignature = 99L,
        )
        assertNull(firstNotice.notice)
        val afterSeed = persistence.loadRevisions("board-rev")
        assertEquals(1, afterSeed.size)
        assertEquals(BoardConfigRevisionSource.EXTERNAL, afterSeed[0].source)
        assertTrue(afterSeed[0].changes.isEmpty())
        assertEquals("1.3.0", afterSeed[0].refloatVersion)

        persistence.saveFreshBoard(
          boardId = "board-rev",
          base = "1.3",
          values = mapOf("kp" to 20.0, "startup_pushstart_enabled" to true),
          capturedAt = 1500L,
          schema = schema,
          refloatVersion = "1.3.0",
          rawConfig = rawBytes(20.0, true),
          packageSignature = 99L,
        )
        assertEquals(1, persistence.loadRevisions("board-rev").size)

        persistence.saveBoardWrite(
          boardId = "board-rev",
          base = "1.3",
          values = mapOf("kp" to 25.0, "startup_pushstart_enabled" to true),
          capturedAt = 2000L,
          schema = schema,
          refloatVersion = "1.3.0",
          rawConfig = rawBytes(25.0, true),
          packageSignature = 99L,
          source = BoardConfigRevisionSource.APP,
          tuneProfileId = "profile-trail",
        )
        persistence.saveBoardWrite(
          boardId = "board-rev",
          base = "1.3",
          values = mapOf("kp" to 25.0, "startup_pushstart_enabled" to true),
          capturedAt = 2500L,
          schema = schema,
          refloatVersion = "1.3.0",
          rawConfig = rawBytes(25.0, true),
          packageSignature = 99L,
          source = BoardConfigRevisionSource.APP,
          tuneProfileId = "profile-trail",
        )
        val afterWrite = persistence.loadRevisions("board-rev")
        assertEquals(2, afterWrite.size)
        assertEquals(BoardConfigRevisionSource.APP, afterWrite[0].source)
        assertEquals("profile-trail", afterWrite[0].tuneProfileId)
        assertEquals(listOf("kp"), afterWrite[0].changes.map { it.fieldId })
        assertEquals(20.0, (afterWrite[0].changes[0].oldValue as Number).toDouble(), 1e-6)
        assertEquals(25.0, (afterWrite[0].changes[0].newValue as Number).toDouble(), 1e-6)

        persistence.setFieldIgnored("board-rev", "startup_pushstart_enabled", true, 2600L)
        val ignoredNotice = persistence.saveFreshBoard(
          boardId = "board-rev",
          base = "1.3",
          values = mapOf("kp" to 25.0, "startup_pushstart_enabled" to false),
          capturedAt = 3000L,
          schema = schema,
          refloatVersion = "1.3.0",
          rawConfig = rawBytes(25.0, false),
          packageSignature = 99L,
        )
        assertNull("Ignored field must not trigger Change Notice", ignoredNotice.notice)
        val afterExternal = persistence.loadRevisions("board-rev")
        assertEquals(3, afterExternal.size)
        assertEquals(BoardConfigRevisionSource.EXTERNAL, afterExternal[0].source)
        assertEquals(listOf("startup_pushstart_enabled"), afterExternal[0].changes.map { it.fieldId })
        assertEquals(true, afterExternal[0].changes[0].oldValue)
        assertEquals(false, afterExternal[0].changes[0].newValue)

        val currentValues = expo.modules.vescapecore.config.BoardConfigValues(
          boardId = "board-rev",
          refloatBaseVersion = "1.3",
          capturedAtMs = 3000L,
          freshness = expo.modules.vescapecore.config.BoardConfigFreshness.FRESH,
          values = mapOf("kp" to 25.0, "startup_pushstart_enabled" to false),
          writeBase = expo.modules.vescapecore.config.BoardConfigWriteBase(
            schema = schema,
            rawConfig = rawBytes(25.0, false),
            packageSignature = 99L,
          ),
          refloatVersion = "1.3.0",
        )
        val initialRevId = afterExternal.last().id
        val revertPlan = persistence.planRevert("board-rev", currentValues, initialRevId)
        assertTrue(revertPlan.sameSchema)
        assertEquals(setOf("kp", "startup_pushstart_enabled"), revertPlan.changes.keys)
        val revertedBytes = expo.modules.vescapecore.config.RefloatConfigEncoder.encodeChangeset(
          schema,
          rawBytes(25.0, false),
          revertPlan.changes,
        ).rawConfig
        persistence.saveBoardWrite(
          boardId = "board-rev",
          base = "1.3",
          values = mapOf("kp" to 20.0, "startup_pushstart_enabled" to true),
          capturedAt = 4000L,
          schema = schema,
          refloatVersion = "1.3.0",
          rawConfig = revertedBytes,
          packageSignature = 99L,
          source = BoardConfigRevisionSource.REVERT,
        )
        val afterRevert = persistence.loadRevisions("board-rev")
        assertEquals(4, afterRevert.size)
        assertEquals(BoardConfigRevisionSource.REVERT, afterRevert[0].source)
        assertEquals(setOf("kp", "startup_pushstart_enabled"), afterRevert[0].changes.map { it.fieldId }.toSet())

        dao.clearBoardConfigState("board-rev")
        assertNull(dao.getLatestBoardConfigValues("board-rev"))
        assertEquals(4, persistence.loadRevisions("board-rev").size)

        val metaXml = """
          <ConfigParams>
            <Params>
              <kp>
                <type>1</type>
                <vTx>8</vTx>
                <longName>Angle P</longName>
                <valDouble>20</valDouble>
              </kp>
              <meta.is_default>
                <type>5</type>
                <longName>Is Default</longName>
                <valInt>0</valInt>
              </meta.is_default>
            </Params>
            <SerOrder>
              <ser>kp</ser>
              <ser>meta.is_default</ser>
            </SerOrder>
            <Grouping />
          </ConfigParams>
        """.trimIndent()
        val metaSchema = RefloatConfigSchemaParser.parse(metaXml.encodeToByteArray())
        fun metaBytes(kp: Float, isDefault: Boolean): ByteArray {
          val bits = kp.toRawBits()
          return byteArrayOf(
            ((bits ushr 24) and 0xff).toByte(),
            ((bits ushr 16) and 0xff).toByte(),
            ((bits ushr 8) and 0xff).toByte(),
            (bits and 0xff).toByte(),
            if (isDefault) 1 else 0,
          )
        }
        persistence.saveFreshBoard(
          boardId = "board-dedup",
          base = "1.3",
          values = mapOf("kp" to 20.0, "meta.is_default" to true),
          capturedAt = 1000L,
          schema = metaSchema,
          refloatVersion = "1.3.0",
          rawConfig = metaBytes(20.0f, true),
          packageSignature = 10L,
        )
        persistence.saveFreshBoard(
          boardId = "board-dedup",
          base = "1.3",
          values = mapOf("kp" to 20.0, "meta.is_default" to false),
          capturedAt = 2000L,
          schema = metaSchema,
          refloatVersion = "1.3.0",
          rawConfig = metaBytes(20.0f, false),
          packageSignature = 10L,
        )
        assertEquals("Only meta.is_default changed must deduplicate", 1, persistence.loadRevisions("board-dedup").size)

        persistence.saveFreshBoard(
          boardId = "board-dedup",
          base = "1.3",
          values = mapOf("kp" to 20.0, "meta.is_default" to false),
          capturedAt = 3000L,
          schema = metaSchema,
          refloatVersion = "1.3.0",
          rawConfig = metaBytes(20.0f, false),
          packageSignature = 11L,
        )
        assertEquals("Package signature change must record revision", 2, persistence.loadRevisions("board-dedup").size)

        val tinyFloat = java.lang.Float.intBitsToFloat(20.0f.toRawBits() + 1)
        persistence.saveFreshBoard(
          boardId = "board-dedup",
          base = "1.3",
          values = mapOf("kp" to tinyFloat.toDouble(), "meta.is_default" to false),
          capturedAt = 4000L,
          schema = metaSchema,
          refloatVersion = "1.3.0",
          rawConfig = metaBytes(tinyFloat, false),
          packageSignature = 11L,
        )
        assertEquals("Sub-1e-6 wire change must record revision", 3, persistence.loadRevisions("board-dedup").size)

        val metaSchemaV2 = RefloatConfigSchemaParser.parse(metaXml.replace("Angle P", "Angle P v2").encodeToByteArray())
        persistence.saveFreshBoard(
          boardId = "board-dedup",
          base = "1.3",
          values = mapOf("kp" to tinyFloat.toDouble(), "meta.is_default" to false),
          capturedAt = 5000L,
          schema = metaSchemaV2,
          refloatVersion = "1.3.1",
          rawConfig = metaBytes(tinyFloat, false),
          packageSignature = 11L,
        )
        assertEquals("Schema hash change must record revision", 4, persistence.loadRevisions("board-dedup").size)
      } finally {
        room.close()
      }
    } finally {
      file.delete()
    }
  }

  @Test
  fun lightSwitchesAreLeftOutOfChangeNoticesAndConfigHistory(): Unit = runBlocking {
    val file = Files.createTempFile("vescape-lights-restart-contract", ".db").toFile()
    try {
      val schema = RefloatConfigSchemaParser.parse(
        sampleXml.replace("startup_pushstart_enabled", "leds.on").encodeToByteArray(),
      )
      val room = open(file.path)
      try {
        val dao = room.vescapeDao()
        val persistence = ConfigPersistence(dao)
        fun rawBytes(kp: Double, ledsOn: Boolean): ByteArray {
          val scaled = (kp * 10.0).toInt()
          return byteArrayOf(((scaled ushr 8) and 0xff).toByte(), (scaled and 0xff).toByte(), if (ledsOn) 1 else 0)
        }
        suspend fun read(base: String, kp: Double, ledsOn: Boolean, atMs: Long) = persistence.saveFreshBoard(
          boardId = "board-$base",
          base = base,
          values = mapOf("kp" to kp, "leds.on" to ledsOn),
          capturedAt = atMs,
          schema = schema,
          refloatVersion = base,
          rawConfig = rawBytes(kp, ledsOn),
          packageSignature = 99L,
        ).notice

        for (base in listOf("1.2.1", "1.2.2")) {
          val boardId = "board-$base"
          read(base, 20.0, true, 1000L)
          dao.patchBoardConfigValues(boardId, base) { it.copy(valuesJson = """{"kp":20.0,"leds.on":false}""") }
          assertNull(base, read(base, 20.0, true, 2000L))
          assertNull(base, read(base, 20.0, false, 3000L))
          assertEquals(base, 1, persistence.loadRevisions(boardId).size)
          assertEquals(false, JSONObject(dao.getBoardConfigValues(boardId, base)!!.valuesJson).get("leds.on"))

          assertEquals(base, listOf("kp"), read(base, 21.0, true, 4000L)?.diffs?.map { it.fieldId })
          assertEquals(base, listOf("kp"), read(base, 22.0, false, 5000L)?.diffs?.map { it.fieldId })
          val revisions = persistence.loadRevisions(boardId)
          assertEquals(base, 3, revisions.size)
          assertEquals(base, listOf("kp"), revisions[0].changes.map { it.fieldId })

          persistence.saveBoardWrite(
            boardId = boardId,
            base = base,
            values = mapOf("kp" to 22.0, "leds.on" to true),
            capturedAt = 6000L,
            schema = schema,
            refloatVersion = base,
            rawConfig = rawBytes(22.0, true),
            packageSignature = 99L,
          )
          assertEquals(base, 3, persistence.loadRevisions(boardId).size)
          assertEquals(true, JSONObject(dao.getBoardConfigValues(boardId, base)!!.valuesJson).get("leds.on"))

          dao.upsertBoardConfigChangeNotice(
            BoardConfigChangeNoticeEntity(
              boardId,
              7000L,
              BoardConfigChangeNotice(
                boardId,
                7000L,
                listOf(BoardConfigChangeDiff("leds.headlights_on", "Headlights On", null, false, true)),
              ).diffsJson(),
            ),
          )
          assertNull(base, persistence.loadNotice(boardId))
        }
      } finally {
        room.close()
      }
    } finally {
      file.delete()
    }
  }
}
