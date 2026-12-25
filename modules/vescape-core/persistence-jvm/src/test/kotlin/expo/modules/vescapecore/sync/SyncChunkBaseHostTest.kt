package expo.modules.vescapecore.sync

import androidx.room.Room
import androidx.room.execSQL
import androidx.room.useReaderConnection
import androidx.room.useWriterConnection
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import app.vescape.core.recording.MinuteChunkBlob
import app.vescape.core.recording.RideTrackChunkCodec
import app.vescape.core.recording.TelemetryChunkCodec
import app.vescape.core.recording.TelemetrySample
import app.vescape.core.recording.TELEMETRY_CHUNK_VALUE_COLUMNS
import app.vescape.core.recording.TELEMETRY_FLAG_KEYFRAME
import app.vescape.core.recording.TELEMETRY_MASK_SPEED
import expo.modules.vescapecore.database.BoardEntity
import expo.modules.vescapecore.database.DatabaseReplacementFence
import expo.modules.vescapecore.database.RideTrackPoint
import expo.modules.vescapecore.database.SyncSchema
import expo.modules.vescapecore.database.TelemetryFrameEntity
import expo.modules.vescapecore.database.VescapeRoomDatabase
import expo.modules.vescapecore.telemetry.externalBatch
import expo.modules.vescapecore.telemetry.ExternalChunkIngestResult
import expo.modules.vescapecore.telemetry.TelemetryTimeRange
import expo.modules.vescapecore.telemetry.ingestExternalChunks
import expo.modules.vescapecore.telemetry.telemetryChunk
import expo.modules.vescapecore.telemetry.trackChunk
import expo.modules.vescapecore.telemetry.watchFix
import expo.modules.vescapecore.telemetry.watchSample
import java.util.Base64
import kotlin.random.Random
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val MINUTE = 60_000L
private const val FAR_FUTURE_MS = 9_000_000_000_000L
private const val BOARD = "6f1c2b4e-7a1d-4c2e-9b3f-0a1b2c3d4e5f"
private val CHUNK_TABLES = listOf("telemetryChunks", "rideTrackChunks")

/** @parity /modules/vescape-core/persistence-macos/SyncChunkBaseContract.swift `ChunkBaseServer` */
private class ChunkBaseServer(var chunkBase: Boolean = true) : SyncTransport {
  private class Stored(val json: JSONObject, var seq: Long, var origin: String?)

  private var seq = 0L
  private val chunks = CHUNK_TABLES.associateWith { LinkedHashMap<Pair<String, Long>, Stored>() }
  private val ranges = ArrayList<Stored>()
  val batches = ArrayList<JSONObject>()
  var conflicts = 0
  var pageRows = 1_000
  var loseNextResponse = false
  var nextProbe: SyncResponse? = null
  var beforePull: suspend () -> Unit = {}

  fun uploadedChunks(): Int = batches.sumOf { batch -> CHUNK_TABLES.sumOf { batch.optJSONArray(it)?.length() ?: 0 } }

  fun payload(table: String, minuteStartMs: Long): ByteArray? =
    chunks.getValue(table)[BOARD to minuteStartMs]?.json?.getString("payload")?.let { Base64.getDecoder().decode(it) }

  fun put(table: String, row: JSONObject) {
    chunks.getValue(table)[key(row)] = Stored(row, ++seq, null)
  }

  fun putRange(startMs: Long, endMs: Long, deletedAt: Long) {
    ranges += Stored(
      JSONObject().put("target", "telemetryRange").put("boardId", BOARD).put("scope", "board").put("startMs", startMs)
        .put("endMs", endMs).put("deletedAt", deletedAt),
      ++seq, null,
    )
  }

  private fun key(row: JSONObject) = row.getString("boardId") to row.getLong("minuteStartMs")

  private fun endMs(range: JSONObject) = minOf(range.getLong("endMs"), range.getLong("deletedAt"))

  private fun covers(range: JSONObject, row: JSONObject) =
    (range.getString("scope") == "all" || range.optString("boardId") == row.getString("boardId")) &&
      range.getLong("startMs") <= row.getLong("firstAtMs") && row.getLong("lastAtMs") <= endMs(range)

  private fun overlaps(range: JSONObject, row: JSONObject) =
    (range.getString("scope") == "all" || range.optString("boardId") == row.getString("boardId")) &&
      range.getLong("startMs") <= row.getLong("lastAtMs") && row.getLong("firstAtMs") <= endMs(range)

  override suspend fun send(body: String, replicaId: String?): SyncResponse {
    val batch = JSONObject(body)
    batches += JSONObject(body)
    val reported = JSONObject()
    val accepted = JSONObject()
    for (name in batch.keys()) accepted.put(name, batch.getJSONArray(name).length())
    for (table in CHUNK_TABLES) {
      val rows = batch.optJSONArray(table) ?: continue
      if (!chunkBase && (0 until rows.length()).any { rows.getJSONObject(it).has("baseUpdatedAt") }) {
        return SyncResponse.Invalid(400, "invalid-request")
      }
      val conflicting = JSONArray()
      for (index in 0 until rows.length()) {
        val row = rows.getJSONObject(index)
        if (ranges.any { covers(it.json, row) }) continue
        if (!write(table, row, replicaId)) {
          conflicts += 1
          conflicting.put(JSONObject().put("boardId", row.getString("boardId")).put("minuteStartMs", row.getLong("minuteStartMs")))
        }
      }
      if (conflicting.length() > 0) reported.put(table, conflicting)
    }
    val actions = batch.optJSONArray("deleteActions") ?: JSONArray()
    for (index in 0 until actions.length()) {
      val action = actions.getJSONObject(index)
      if (action.getString("target") != "telemetryRange") continue
      val taken = chunks.values.flatMap { table -> table.values.filter { covers(action, it.json) } }
      ranges += Stored(action, ++seq, replicaId.takeIf { taken.all { it.origin != null && it.origin == replicaId } })
      chunks.values.forEach { table -> table.values.removeAll(taken.toSet()) }
    }
    if (loseNextResponse) {
      loseNextResponse = false
      return SyncResponse.Transient("lost")
    }
    val reply = JSONObject().put("accepted", accepted)
    if (chunkBase) reply.put("chunkBase", true)
    if (reported.length() > 0) reply.put("chunkConflicts", reported)
    return SyncResponse.Accepted(reply.toString())
  }

  private fun write(table: String, row: JSONObject, replicaId: String?): Boolean {
    val rows = chunks.getValue(table)
    val stored = rows[key(row)]
    val updatedAt = row.getLong("updatedAt")
    if (!row.has("baseUpdatedAt")) {
      if (stored == null || stored.json.getLong("updatedAt") < updatedAt) rows[key(row)] = Stored(served(row), ++seq, replicaId)
      return true
    }
    val base = if (row.isNull("baseUpdatedAt")) null else row.getLong("baseUpdatedAt")
    if (stored == null) {
      val deleted = if (base == null) emptyList() else ranges.filter { overlaps(it.json, row) }
      deleted.forEach { it.seq = ++seq; it.origin = null }
      if (deleted.isEmpty()) rows[key(row)] = Stored(served(row), ++seq, replicaId)
      return deleted.isEmpty()
    }
    val storedAt = stored.json.getLong("updatedAt")
    if (storedAt == updatedAt && stored.json.getString("payload") == row.getString("payload")) return true
    if (storedAt == base) {
      rows[key(row)] = Stored(served(row), ++seq, replicaId)
      return true
    }
    stored.seq = ++seq
    stored.origin = null
    return false
  }

  private fun served(row: JSONObject) = JSONObject(row.toString()).also { it.remove("baseUpdatedAt") }

  override suspend fun pull(tier: SyncTier, afterSeq: Long, limit: Int, replicaId: String?): SyncResponse {
    beforePull()
    nextProbe?.let { probe ->
      nextProbe = null
      return probe
    }
    val waiting = if (tier != SyncTier.RIDES) emptyList() else {
      (chunks.flatMap { (table, rows) -> rows.values.map { table to it } } + ranges.map { "deleteActions" to it })
        .filter { (_, row) -> row.seq > afterSeq && (row.origin == null || row.origin != replicaId) }
        .sortedBy { (_, row) -> row.seq }
    }
    val served = waiting.take(minOf(limit, pageRows))
    val rows = JSONObject()
    for ((table, row) in served) rows.put(table, (rows.optJSONArray(table) ?: JSONArray()).put(row.json))
    val page = JSONObject().put("tier", tier.wire).put("nextSeq", served.lastOrNull()?.second?.seq ?: afterSeq)
      .put("hasMore", served.size < waiting.size).put("rows", rows)
    if (chunkBase) page.put("chunkBase", true)
    return SyncResponse.Accepted(page.toString())
  }

  override suspend fun deleteCopy(scope: SyncDeleteScope): SyncResponse = SyncResponse.Accepted("{}")
}

/** @parity /modules/vescape-core/persistence-macos/SyncChunkBaseContract.swift `ChunkBasePhone` */
private class ChunkBasePhone(private val server: ChunkBaseServer) : AutoCloseable {
  val room: VescapeRoomDatabase =
    Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
  val fence = DatabaseReplacementFence()
  val store = SyncStore({ room }, fence)
  private val applier = SyncPullApplier({ room }, fence)
  val dao = room.vescapeDao()
  var riding = false
  var nowMs = 1_000_000L
  var beforeCommit: suspend () -> Unit = {}
  var heldTable: SyncTable? = null
  val failures = ArrayList<String>()
  val mutated = LinkedHashSet<SyncTable>()

  private val source = object : SyncSource {
    override fun generation() = 0L
    override fun fenceTicket() = fence.ticket()
    override suspend fun binding() = store.readBinding()
    override suspend fun pendingCount(tiers: Set<SyncTier>) = store.pendingCount(tiers)
    override suspend fun pending(rowCap: Int, tiers: Set<SyncTier>) = store.readPending(rowCap, tiers)
      .let { snapshot -> snapshot.copy(tables = snapshot.tables.filter { it.table != heldTable }) }
    override suspend fun commit(fenceTicket: Long, tiers: Set<SyncTier>, push: SyncPushCommit): Boolean {
      beforeCommit()
      return store.commitPush(fenceTicket, tiers, push)
    }
    override suspend fun markChunkBaseUnsupported(fenceTicket: Long) = store.markChunkBaseUnsupported(fenceTicket)
    override suspend fun pullCursor(tier: SyncTier) = store.readPullCursor(tier)
    override suspend fun applyPull(page: SyncPullPage, fenceTicket: Long, binding: SyncBinding) = applier.apply(page, fenceTicket, binding, nowMs)
    override suspend fun recordPermanentFailure(reason: SyncPauseReason, detail: String) {
      failures += "${reason.slug}:$detail"
    }
  }

  val engine = SyncEngine(source, server, { environment() }, { nowMs })

  private fun environment() = SyncEnvironment(
    ridingSamples = riding, online = true, wifiOnly = false, onWifi = true, credentialReady = true, onlineBlocked = false,
    ridesSyncEnabled = true,
  )

  suspend fun open(accountId: String = "acct"): ChunkBasePhone = also {
    store.bindAccount(accountId, "https://sync.example", 1)
    dao.upsertBoard(BoardEntity(BOARD, "Board", null, 1))
  }

  suspend fun push(): List<SyncPass> = buildList {
    do add(engine.runOnce()) while (size < 50 && last().let { it is SyncPass.Retry || it is SyncPass.Sent && it.morePending })
  }

  suspend fun pull(pages: Int = 50) {
    for (tier in SyncPolicy.pullTiers(environment())) {
      for (page in 0 until pages) {
        val pass = engine.pull(tier) as SyncPass.Pulled
        mutated += pass.result.mutatedTables
        if (!pass.hasMore) break
      }
    }
  }

  suspend fun sync(): Int {
    for (round in 1..10) {
      push()
      pull()
      if (store.pendingCount() == 0) return round
    }
    error("sync does not settle: $failures")
  }

  suspend fun ingest(telemetry: List<TelemetrySample>, trackAtMs: List<Long> = emptyList()) {
    val batch = externalBatch(
      if (telemetry.isEmpty()) emptyList() else listOf(telemetryChunk(BOARD, *telemetry.toTypedArray())),
      if (trackAtMs.isEmpty()) emptyList() else listOf(trackChunk(BOARD, *trackAtMs.map { watchFix(it) }.toTypedArray())),
    )
    assertEquals(ExternalChunkIngestResult.Committed(true), ingestExternalChunks({ dao }, dao.externalIngestEpoch(), batch, nowMs, { null }, { false }))
  }

  suspend fun trim(fromMs: Long, toMs: Long) = dao.deleteRanges(listOf(TelemetryTimeRange(fromMs, toMs)), BOARD, allBoards = false)

  suspend fun payload(table: String, minuteStartMs: Long): ByteArray? = room.useReaderConnection { connection ->
    connection.usePrepared("SELECT payload FROM $table WHERE minute_start_ms = $minuteStartMs") { if (it.step()) it.getBlob(0) else null }
  }

  suspend fun samples(minuteStartMs: Long): List<TelemetrySample> =
    payload("telemetry_chunks", minuteStartMs)?.let(TelemetryChunkCodec::decode).orEmpty()

  suspend fun times(minuteStartMs: Long): List<Long> = samples(minuteStartMs).map { it.capturedAtMs - minuteStartMs }

  suspend fun trackTimes(minuteStartMs: Long): List<Long> =
    payload("ride_track_chunks", minuteStartMs)?.let(RideTrackChunkCodec::decode).orEmpty().map { it.fixAtMs - minuteStartMs }

  suspend fun long(sql: String): Long? = room.useReaderConnection { connection ->
    connection.usePrepared(sql) { if (it.step() && !it.isNull(0)) it.getLong(0) else null }
  }

  suspend fun sql(statement: String) = room.useWriterConnection { it.execSQL(statement) }

  suspend fun chunkBase(): Long? = long("SELECT value FROM sync_sequences WHERE name = 'chunk_base'")

  suspend fun dirtyChunks(): Long = SyncSchema.MINUTE_CHUNK_TABLES.sumOf { long("SELECT COUNT(*) FROM $it WHERE ${SyncSchema.dirtyChunkSql(it)}")!! }

  override fun close() = room.close()
}

/** @parity /modules/vescape-core/persistence-macos/SyncChunkBaseContract.swift `runSyncChunkBaseContract` */
class SyncChunkBaseHostTest {
  private val t0 = 100 * MINUTE

  private fun samples(vararg offsets: Long, speed: Long = 7_000) = offsets.map { watchSample(t0 + it, speed) }

  private fun fixes(vararg offsets: Long) = offsets.map { t0 + it }

  private fun phones(server: ChunkBaseServer = ChunkBaseServer(), block: suspend (ChunkBaseServer, ChunkBasePhone, ChunkBasePhone) -> Unit) = runBlocking {
    ChunkBasePhone(server).use { a ->
      ChunkBasePhone(server).use { b ->
        a.open().sync()
        b.open().sync()
        block(server, a, b)
      }
    }
  }

  private suspend fun assertConverged(server: ChunkBaseServer, vararg phones: ChunkBasePhone, minutes: List<Long> = listOf(t0)) {
    repeat(2) { phones.forEach { it.sync() } }
    val uploaded = server.uploadedChunks()
    val conflicts = server.conflicts
    repeat(2) { phones.forEach { it.sync() } }
    assertEquals("further syncs upload no chunk", uploaded, server.uploadedChunks())
    assertEquals(conflicts, server.conflicts)
    for (phone in phones) {
      assertEquals(emptyList<String>(), phone.failures)
      assertEquals(0L, phone.dirtyChunks())
      for (minute in minutes) {
        for ((table, wire) in listOf("telemetry_chunks" to "telemetryChunks", "ride_track_chunks" to "rideTrackChunks")) {
          assertTrue("$table equals the server at ${minute - t0}", server.payload(wire, minute).contentEquals(phone.payload(table, minute)))
        }
      }
    }
  }

  @Test fun case1WatchMinuteIngestedBeforeThePullKeepsTheServerHalf() = phones { server, a, b ->
    a.ingest(samples(1_000, 2_000), fixes(1_000, 10_000))
    a.sync()
    b.ingest(samples(2_000, 40_000, speed = 1), fixes(20_000, 30_000))
    assertTrue("one drain settles the conflict", b.sync() <= 2)
    assertEquals(2, server.conflicts)
    assertEquals(listOf(1_000L, 2_000L, 40_000L), b.times(t0))
    assertEquals("the pulled sample wins on equal times", listOf(7_000L, 7_000L, 1L), b.samples(t0).map { it.values[0] })
    assertEquals(listOf(1_000L, 10_000L, 20_000L, 30_000L), b.trackTimes(t0))
    assertTrue(b.mutated.containsAll(listOf(SyncTable.TELEMETRY_CHUNKS, SyncTable.RIDE_TRACK_CHUNKS)))
    assertConverged(server, a, b)
    assertEquals(listOf(1_000L, 2_000L, 40_000L), a.times(t0))
  }

  @Test fun case2AnotherPhonesNewerVersionKeepsTheIngestedWatchHalf() = phones { server, a, b ->
    a.ingest(samples(1_000), fixes(1_000))
    a.sync()
    b.sync()
    b.ingest(samples(40_000), fixes(40_000))
    a.ingest(samples(20_000), fixes(20_000))
    a.sync()
    b.pull()
    assertEquals("a pull merges before any push", listOf(1_000L, 20_000L, 40_000L), b.times(t0))
    assertEquals(listOf(1_000L, 20_000L, 40_000L), b.trackTimes(t0))
    b.sync()
    assertEquals("the merged row carries the pulled base, so nothing conflicts", 0, server.conflicts)
    assertConverged(server, a, b)
    assertEquals(listOf(1_000L, 20_000L, 40_000L), a.times(t0))
  }

  @Test fun aTrimOnThePhoneWithTheWatchMinuteDoesNotComeBack() = phones { server, a, b ->
    a.ingest(samples(1_000, 20_000, 50_000), fixes(1_000, 20_000, 50_000))
    a.sync()
    b.sync()
    a.ingest(samples(30_000), fixes(30_000))
    a.sync()
    b.trim(t0 + 15_000, t0 + 35_000)
    b.sync()
    assertEquals(listOf(1_000L, 50_000L), b.times(t0))
    assertConverged(server, a, b)
    assertEquals(listOf(1_000L, 50_000L), a.times(t0))
    assertEquals(listOf(1_000L, 50_000L), a.trackTimes(t0))
    assertEquals(0L, b.long("SELECT COUNT(*) FROM sync_actions"))
  }

  @Test fun anotherPhonesTrimAppliesToTheLocalWatchHalf() = phones { server, a, b ->
    a.ingest(samples(1_000, 20_000, 50_000), fixes(1_000, 20_000, 50_000))
    a.sync()
    b.sync()
    b.ingest(samples(25_000, 55_000), fixes(25_000, 55_000))
    a.trim(t0 + 15_000, t0 + 35_000)
    a.sync()
    b.sync()
    assertEquals(listOf(1_000L, 50_000L, 55_000L), b.times(t0))
    assertConverged(server, a, b)
    assertEquals(listOf(1_000L, 50_000L, 55_000L), a.times(t0))
  }

  @Test fun aRangeAndItsTrimmedChunkMayArriveOnDifferentPages() {
    for (rangeFirst in listOf(true, false)) phones { server, a, b ->
      a.ingest(samples(1_000, 20_000, 50_000), fixes(1_000, 20_000, 50_000))
      a.sync()
      b.sync()
      b.ingest(samples(25_000, 55_000), fixes(25_000, 55_000))
      server.pageRows = 1
      a.trim(t0 + 15_000, t0 + 35_000)
      if (rangeFirst) server.putRange(t0 + 15_000, t0 + 35_000, FAR_FUTURE_MS)
      a.sync()
      b.sync()
      assertEquals(listOf(1_000L, 50_000L, 55_000L), b.times(t0))
      assertConverged(server, a, b)
    }
  }

  @Test fun aFullyDeletedMinuteComesBackOnlyWithWhatTheRangeDoesNotCover() = phones { server, a, b ->
    a.ingest(samples(1_000, 20_000), fixes(1_000, 20_000))
    a.sync()
    b.sync()
    b.ingest(samples(10_000, 55_000), fixes(10_000, 55_000))
    a.trim(t0, t0 + 30_000)
    a.sync()
    assertNull(server.payload("telemetryChunks", t0))
    b.sync()
    assertEquals(listOf(55_000L), b.times(t0))
    assertConverged(server, a, b)
    assertEquals(listOf(55_000L), a.times(t0))
    assertEquals(listOf(55_000L), a.trackTimes(t0))
  }

  @Test fun aMinuteDeletedOnTheServerIsInsertedAgainWhenTheLocalHalfSpansTheRange() = phones { server, a, b ->
    a.ingest(samples(10_000, 20_000), fixes(10_000, 20_000))
    a.sync()
    b.sync()
    b.ingest(samples(5_000, 55_000), fixes(1_000, 55_000))
    a.trim(t0 + 8_000, t0 + 30_000)
    a.sync()
    b.sync()
    assertEquals(listOf(5_000L, 55_000L), b.times(t0))
    assertConverged(server, a, b)
    assertEquals(listOf(5_000L, 55_000L), a.times(t0))
    assertEquals(listOf(1_000L, 55_000L), a.trackTimes(t0))
  }

  @Test fun aRangeFromAnEarlierPageFiltersAnUntrimmedChunk() = phones { server, a, b ->
    b.ingest(samples(55_000))
    server.putRange(t0 + 15_000, t0 + 35_000, FAR_FUTURE_MS)
    val untrimmed = TelemetryChunkCodec.encode(samples(1_000, 20_000, 50_000))
    server.put("telemetryChunks", chunkRow(untrimmed, 3, t0 + 1_000, t0 + 50_000, 77))
    server.pageRows = 1
    b.pull()
    assertEquals(listOf(1_000L, 50_000L, 55_000L), b.times(t0))
    assertConverged(server, b, a)
  }

  @Test fun aMinuteWhollyInsideAnotherPhonesRangeStaysDeleted() = phones { server, a, b ->
    a.ingest(samples(1_000, 20_000), fixes(1_000, 20_000))
    a.sync()
    b.sync()
    b.ingest(samples(10_000), fixes(10_000))
    a.trim(t0, t0 + MINUTE)
    a.sync()
    b.sync()
    assertConverged(server, a, b)
    for (phone in listOf(a, b)) assertEquals(emptyList<Long>(), phone.times(t0) + phone.trackTimes(t0))
  }

  @Test fun aRangeIsKeptUntilTheWholeRidesPullIsDoneEvenWithNothingDirty() = phones { server, _, b ->
    server.putRange(t0 + 15_000, t0 + 35_000, FAR_FUTURE_MS)
    val untrimmed = TelemetryChunkCodec.encode(samples(1_000, 20_000, 50_000))
    server.put("telemetryChunks", chunkRow(untrimmed, 3, t0 + 1_000, t0 + 50_000, 77))
    server.pageRows = 1
    b.pull(pages = 1)
    b.sql("INSERT INTO telemetry_markers (occurred_at_ms, elapsed_realtime_ms, type) VALUES (1, 1, 'gap')")
    b.push()
    assertTrue("another rides row was committed during the pull", server.batches.last().has("telemetryMarkers"))
    assertEquals(1L, b.long("SELECT COUNT(*) FROM sync_actions"))
    b.pull()
    assertEquals(listOf(1_000L, 50_000L), b.times(t0))
    assertConverged(server, b)
    assertEquals(0L, b.long("SELECT COUNT(*) FROM sync_actions"))
  }

  @Test fun aRangeThatDeletesARestampedChunkComesBackToItsOwnPhone() {
    for (held in listOf(null, SyncTable.DELETE_ACTIONS, SyncTable.TELEMETRY_CHUNKS)) phones { server, a, b ->
      a.ingest(samples(5_000, 15_000))
      a.sync()
      b.sync()
      a.ingest(samples(20_000))
      a.sync()
      b.ingest(samples(55_000))
      b.trim(t0, t0 + 30_000)
      b.heldTable = held
      b.engine.runOnce()
      b.heldTable = null
      b.push()
      b.sync()
      assertConverged(server, a, b)
      for (phone in listOf(a, b)) assertEquals("held $held", listOf(55_000L), phone.times(t0))
      assertEquals(0L, b.long("SELECT COUNT(*) FROM sync_actions"))
    }
  }

  @Test fun aRangeThatDeletesAnotherPhonesNewerVersionComesBackToItsOwnPhone() = phones { server, a, b ->
    a.ingest(samples(5_000, 15_000))
    a.sync()
    b.sync()
    a.ingest(samples(20_000))
    a.sync()
    b.ingest(samples(55_000))
    b.push()
    assertEquals(1, server.conflicts)
    a.ingest(samples(25_000))
    a.sync()
    b.trim(t0, t0 + 30_000)
    b.push()
    b.sync()
    assertConverged(server, a, b)
    for (phone in listOf(a, b)) assertEquals(listOf(55_000L), phone.times(t0))
  }

  @Test fun threePhonesWithDisjointPartsOfOneMinuteConverge() = phones { server, a, b ->
    ChunkBasePhone(server).use { c ->
      c.open().sync()
      a.ingest(samples(1_000), fixes(1_000))
      b.ingest(samples(20_000), fixes(20_000))
      c.ingest(samples(40_000), fixes(40_000))
      listOf(a, b, c).forEach { it.push() }
      assertConverged(server, a, b, c)
      for (phone in listOf(a, b, c)) {
        assertEquals(listOf(1_000L, 20_000L, 40_000L), phone.times(t0))
        assertEquals(listOf(1_000L, 20_000L, 40_000L), phone.trackTimes(t0))
      }
    }
  }

  @Test fun aCleanMinuteTakesTheServerVersionWhateverItsClock() = phones { server, a, _ ->
    server.put("telemetryChunks", chunkRow(TelemetryChunkCodec.encode(samples(1_000, 20_000)), 2, t0 + 1_000, t0 + 20_000, 900))
    a.pull()
    server.put("telemetryChunks", chunkRow(TelemetryChunkCodec.encode(samples(1_000, 55_000)), 2, t0 + 1_000, t0 + 55_000, 500))
    a.pull()
    assertEquals(listOf(1_000L, 55_000L), a.times(t0))
    assertConverged(server, a)

    server.put("telemetryChunks", chunkRow(TelemetryChunkCodec.encode(samples(58_000)), 1, t0 + 58_000, t0 + 58_000, 400))
    server.putRange(t0, t0 + 56_000, FAR_FUTURE_MS)
    a.pull()
    assertEquals("the page's range deletes only the old version", listOf(58_000L), a.times(t0))
    assertConverged(server, a)

    a.sql("UPDATE sync_sequences SET value = 1 WHERE name = 'pull_active'")
    a.sql("UPDATE telemetry_chunks SET base_updated_at = NULL")
    a.sql("UPDATE sync_sequences SET value = 0 WHERE name = 'pull_active'")
    server.put("telemetryChunks", chunkRow(TelemetryChunkCodec.encode(samples(59_000)), 1, t0 + 59_000, t0 + 59_000, 300))
    a.pull()
    assertEquals("without a base the newest clock still wins", listOf(58_000L), a.times(t0))
  }

  @Test fun favoritesStayProtectedFromKnownRanges() = phones { server, a, b ->
    a.ingest(samples(1_000, 20_000), fixes(1_000, 20_000))
    a.sync()
    b.sync()
    b.ingest(samples(40_000), fixes(40_000))
    b.sql("INSERT INTO favorites (id, board_id, name, start_ms, end_ms, created_at, updated_at, sample_count, gps_point_count, distance_cm, " +
      "moving_duration_ms, max_speed_centi_kmh, avg_speed_centi_kmh, battery_used_wh_milli) " +
      "VALUES ('fav', '$BOARD', 'kept', ${t0 + 1}, ${t0 + 30_000}, 1, 1, 1, 0, 0, 0, 0, 0, 0)")
    server.putRange(t0 + 10_000, t0 + 50_000, FAR_FUTURE_MS)
    b.pull()
    assertEquals(listOf(1_000L, 20_000L, 40_000L), b.times(t0))
  }

  @Test fun aLostResponseIsNotAConflictUnlessTheMinuteChangedSince() = phones { server, a, b ->
    a.ingest(samples(1_000), fixes(1_000))
    server.loseNextResponse = true
    assertTrue(a.push().last() is SyncPass.Waiting)
    a.nowMs += SyncPolicy.BACKOFF_MAX_MS
    a.sync()
    assertEquals("the same upload twice is a retry", 0, server.conflicts)
    assertConverged(server, a, b)

    a.ingest(samples(2_000), fixes(20_000))
    server.loseNextResponse = true
    a.push()
    a.ingest(samples(3_000), fixes(40_000))
    a.nowMs += SyncPolicy.BACKOFF_MAX_MS
    a.sync()
    assertEquals("the server version is unknown to the phone that wrote it", 2, server.conflicts)
    assertConverged(server, a, b)
    assertEquals(listOf(1_000L, 2_000L, 3_000L), b.times(t0))
    assertEquals(listOf(1_000L, 20_000L, 40_000L), b.trackTimes(t0))
  }

  @Test fun anEditOrARecreationDuringTheRequestIsNotMarkedSynced() = phones { server, a, b ->
    a.ingest(samples(1_000))
    a.beforeCommit = {
      a.beforeCommit = {}
      a.ingest(samples(2_000))
    }
    a.push()
    assertEquals(listOf(1_000L, 2_000L), a.times(t0))
    assertConverged(server, a, b)
    assertEquals(listOf(1_000L, 2_000L), b.times(t0))

    a.ingest(samples(3_000))
    a.beforeCommit = {
      a.beforeCommit = {}
      a.sql("DELETE FROM telemetry_chunks")
      a.ingest(samples(50_000))
    }
    a.engine.runOnce()
    assertNull("a recreated row keeps its own base", a.long("SELECT base_updated_at FROM telemetry_chunks"))
    assertEquals(1L, a.dirtyChunks())
    assertConverged(server, a, b)

    a.ingest(samples(4_000))
    a.beforeCommit = {
      a.beforeCommit = {}
      a.sql("UPDATE telemetry_chunks SET base_updated_at = 5")
    }
    a.engine.runOnce()
    assertEquals("only the uploaded base is replaced", 5L, a.long("SELECT base_updated_at FROM telemetry_chunks"))
  }

  @Test fun aLocalRangeIsKeptWithoutUploadingAgainWhileADirtyChunkOverlapsIt() = phones { server, a, b ->
    a.ingest(samples(1_000, 20_000, 50_000))
    a.sync()
    b.sync()
    a.ingest(samples(55_000))
    a.sync()
    b.trim(t0 + 15_000, t0 + 30_000)
    b.push()
    assertEquals("the conflicting chunk is still dirty", 1L, b.dirtyChunks())
    assertEquals("so the uploaded range is kept", 1L, b.long("SELECT COUNT(*) FROM sync_actions"))
    assertEquals(0, b.store.pendingCount())
    b.sync()
    assertEquals(0L, b.long("SELECT COUNT(*) FROM sync_actions"))
    assertEquals(1, server.batches.count { it.has("deleteActions") })
    assertConverged(server, a, b)
    assertEquals(listOf(1_000L, 50_000L, 55_000L), a.times(t0))
  }

  private fun chunkRow(payload: ByteArray, count: Int, first: Long, last: Long, updatedAt: Long, codecVersion: Int = 1) =
    JSONObject().put("boardId", BOARD).put("minuteStartMs", t0).put("codecVersion", codecVersion).put("sampleCount", count)
      .put("firstAtMs", first).put("lastAtMs", last).put("payload", Base64.getEncoder().encodeToString(payload)).put("updatedAt", updatedAt)

  private fun noisy(offsetMs: Long, count: Int): List<TelemetrySample> {
    val random = Random(offsetMs)
    return List(count) { index ->
      watchSample(t0 + offsetMs + index * 2L).copy(values = List(TELEMETRY_CHUNK_VALUE_COLUMNS) { random.nextInt().toLong() })
    }
  }

  @Test fun aMergedMinuteOverTheLimitKeepsBothHalvesAndDoesNotStallThePull() {
    val tooManySamples = samples(59_000) to List(MinuteChunkBlob.MAX_SAMPLES) { watchSample(t0 + it / 2) }
    val tooManyBytes = noisy(1, 6_000) to noisy(0, 6_000)
    for ((local, pulled) in listOf(tooManySamples, tooManyBytes)) phones { server, a, _ ->
      a.ingest(local)
      val localPayload = a.payload("telemetry_chunks", t0)!!
      val pulledPayload = TelemetryChunkCodec.encode(pulled)
      assertTrue(maxOf(localPayload.size, pulledPayload.size) < MAX_MERGED_CHUNK_BYTES)
      server.put("telemetryChunks", chunkRow(pulledPayload, pulled.size, pulled.first().capturedAtMs, pulled.last().capturedAtMs, 77))
      a.sync()
      assertEquals(emptyList<String>(), a.failures)
      assertTrue("the phone keeps its half", localPayload.contentEquals(a.payload("telemetry_chunks", t0)))
      assertTrue("the server keeps the other", pulledPayload.contentEquals(server.payload("telemetryChunks", t0)))
      val uploaded = server.uploadedChunks()
      a.sync()
      assertEquals("nothing retries on its own", uploaded, server.uploadedChunks())
      a.ingest(listOf(watchSample(t0 + MINUTE)), listOf(t0 + MINUTE))
      a.sync()
      assertTrue("later minutes still sync", server.payload("telemetryChunks", t0 + MINUTE) != null)
    }
  }

  @Test fun anUnreadableOrUnknownChunkKeepsNewestWins() = phones { server, a, _ ->
    a.ingest(samples(1_000))
    server.put("telemetryChunks", chunkRow(byteArrayOf(9), 1, t0, t0, 5, codecVersion = 2))
    a.pull()
    assertEquals("a newer local chunk stays and uploads over the pulled base", listOf(1_000L), a.times(t0))
    assertEquals(5L, a.long("SELECT base_updated_at FROM telemetry_chunks"))
    assertEquals(1L, a.long("SELECT COUNT(*) FROM telemetry_chunks WHERE sync_seq > 0"))
    server.put("telemetryChunks", chunkRow(byteArrayOf(9), 1, t0, t0, FAR_FUTURE_MS, codecVersion = 2))
    a.pull()
    assertEquals(2L, a.long("SELECT codec_version FROM telemetry_chunks"))
    assertEquals(0L, a.dirtyChunks())
  }

  @Test fun aPullEqualToTheMergeIsStoredVerbatim() = phones { server, a, _ ->
    a.ingest(samples(2_000))
    val pulled = TelemetryChunkCodec.encode(samples(1_000, 2_000))
    server.put("telemetryChunks", chunkRow(pulled, 2, t0 + 1_000, t0 + 2_000, 77))
    a.pull()
    assertTrue(pulled.contentEquals(a.payload("telemetry_chunks", t0)))
    assertEquals(77L, a.long("SELECT updated_at FROM telemetry_chunks"))
    assertEquals(0L, a.dirtyChunks())
    assertEquals(0, a.store.pendingCount())
    server.putRange(t0 + 5_000, t0 + 6_000, FAR_FUTURE_MS)
    a.mutated.clear()
    a.pull()
    assertEquals("an empty range invalidates nothing", emptySet<SyncTable>(), a.mutated)
  }

  @Test fun bufferedFramesAndPointsOfAPulledMinuteJoinIt() = phones { server, a, b ->
    fun frame(at: Long, keyframe: Boolean) = TelemetryFrameEntity(
      capturedAtMs = at, elapsedRealtimeMs = at, boardId = BOARD, canId = null, flags = if (keyframe) TELEMETRY_FLAG_KEYFRAME else 0,
      changedMask1 = if (keyframe) (1 shl TELEMETRY_CHUNK_VALUE_COLUMNS) - 1 else TELEMETRY_MASK_SPEED, changedMask2 = 0,
      speedCentiKmh = 300, batteryVoltageMv = if (keyframe) 80_000 else null, motorCurrentMa = null, batteryCurrentMa = null,
      dutyPermille = null, pitchCentiDeg = null, rollCentiDeg = null, balancePitchCentiDeg = null, balanceCurrentMa = null, erpm = null,
      state = null, switchState = null, adc1Milli = null, adc2Milli = null, odometerCm = null, tempMosfetDeciC = null, tempMotorDeciC = null,
    )
    a.ingest(samples(30_000), fixes(1_000, 30_000))
    a.sync()
    b.dao.insertFrames(listOf(frame(t0 + 10_000, true), frame(t0 + 40_000, false), frame(t0 + MINUTE + 1_000, false), frame(t0 + 2 * MINUTE, true)))
    b.dao.insertRideTrackPoints(listOf(15_000L, 45_000L).map {
      RideTrackPoint(boardId = BOARD, fixAtMs = t0 + it, latitudeE7 = 1, longitudeE7 = 1, accuracyCm = 500, gpsSpeedCentiMps = null,
        bearingCentiDeg = null, altitudeCm = null)
    })
    b.pull()
    assertEquals(listOf(10_000L, 30_000L, 40_000L), b.times(t0))
    assertEquals("the delta of the next minute kept the voltage of its keyframe", listOf(80_000L), b.samples(t0 + MINUTE).map { it.values[1] })
    assertEquals("the next keyframe stays buffered", 1L, b.long("SELECT COUNT(*) FROM telemetry_frames"))
    b.dao.packRideTrackMinute(BOARD, t0)
    b.sync()
    assertConverged(server, a, b, minutes = listOf(t0, t0 + MINUTE))
    assertTrue(a.trackTimes(t0).containsAll(listOf(1_000L, 30_000L, 45_000L)))
  }

  @Test fun anUnfinishedRidesPullHoldsChunksBack() = phones { server, a, b ->
    a.ingest(samples(1_000), fixes(1_000))
    a.sync()
    server.pageRows = 1
    b.ingest(samples(40_000), fixes(40_000))
    b.pull(pages = 1)
    assertEquals(1L, b.long("SELECT has_more FROM sync_pull_cursors WHERE tier = 'rides'"))
    val uploaded = server.uploadedChunks()
    b.push()
    assertEquals("chunks wait for the rest of the pull", uploaded, server.uploadedChunks())
    assertTrue("and still count as pending", b.store.pendingCount() > 0)
    b.sync()
    assertEquals(0, server.conflicts)
    assertConverged(server, a, b)
  }

  @Test fun aServerWithoutTheFlagSyncsAsBeforeAndTurningItOnLaterLosesNothing() =
    phones(ChunkBaseServer(chunkBase = false)) { server, a, b ->
      a.ingest(samples(1_000), fixes(1_000))
      a.sync()
      b.sync()
      assertEquals("a pull still replaces the minute", listOf(1_000L), b.times(t0))
      a.ingest(samples(2_000), fixes(20_000))
      a.sync()
      assertEquals("an old server is known to be old", 0L, a.chunkBase())
      assertEquals(0, a.store.pendingCount())
      assertTrue(server.batches.none { it.toString().contains("baseUpdatedAt") })
      assertTrue(a.failures.isEmpty())

      server.chunkBase = true
      b.ingest(samples(40_000), fixes(40_000))
      b.sync()
      a.sync()
      b.sync()
      assertConverged(server, a, b)
      assertEquals(listOf(1_000L, 2_000L, 40_000L), a.times(t0))
      assertEquals(listOf(1_000L, 20_000L, 40_000L), b.trackTimes(t0))
    }

  @Test fun aFailedRollbackProbeKeepsItsOwnMeaning() {
    val probes = listOf(
      SyncResponse.Transient("http 503") to null, SyncResponse.RateLimited(40_000) to null,
      SyncResponse.Unauthorized() to "authentication:pull:401", SyncResponse.Invalid(404, "gone") to "protocol:400:invalid-request",
    )
    for ((probe, failure) in probes) phones { server, a, _ ->
      server.chunkBase = false
      a.ingest(samples(1_000), fixes(1_000))
      server.nextProbe = probe
      val pass = a.push().last()
      assertEquals("$probe", listOfNotNull(failure), a.failures)
      assertEquals("$probe", failure == null, pass is SyncPass.Waiting)
      assertEquals("$probe", 1L, a.chunkBase())
      if (failure != null) return@phones
      a.nowMs += SyncPolicy.BACKOFF_MAX_MS
      a.sync()
      assertEquals(emptyList<String>(), a.failures)
      assertTrue(TelemetryChunkCodec.encode(samples(1_000)).contentEquals(server.payload("telemetryChunks", t0)))
    }
  }

  @Test fun aRejectionStaysPermanentWhenTheServerSupportsBasesAndIsDroppedWhenTheDatabaseIsReplaced() {
    val supported = """{"tier":"core","nextSeq":0,"hasMore":false,"rows":{},"chunkBase":true}"""
    phones { server, a, _ ->
      server.chunkBase = false
      a.ingest(samples(1_000))
      server.nextProbe = SyncResponse.Accepted(supported)
      assertEquals(SyncPass.Paused(SyncPauseReason.PROTOCOL), a.push().last())
      assertEquals(listOf("protocol:400:invalid-request"), a.failures)
    }
    phones { server, a, _ ->
      server.chunkBase = false
      a.ingest(samples(1_000))
      server.beforePull = { a.fence.fence { } }
      assertEquals(SyncPass.Idle, a.push().last())
      assertEquals(emptyList<String>(), a.failures)
      assertEquals(1L, a.chunkBase())
    }
  }

  @Test fun aServerRollbackForgetsTheFlagInsteadOfPausingSync() = phones { server, a, _ ->
    server.chunkBase = false
    a.ingest(samples(1_000), fixes(1_000))
    a.sync()
    assertEquals(emptyList<String>(), a.failures)
    assertEquals(0L, a.chunkBase())
    assertFalse(server.batches.last { it.has("telemetryChunks") }.toString().contains("baseUpdatedAt"))
    assertTrue(TelemetryChunkCodec.encode(samples(1_000)).contentEquals(server.payload("telemetryChunks", t0)))
  }

  @Test fun theFlagIsLearnedFromAResponseAndForgottenWithTheBinding() = runBlocking {
    val server = ChunkBaseServer()
    ChunkBasePhone(server).use { phone ->
      phone.open()
      phone.ingest(samples(1_000), fixes(1_000))
      assertNull(phone.chunkBase())
      phone.engine.runOnce()
      assertEquals("chunks wait until the server is known", 0, server.uploadedChunks())
      assertEquals(2, phone.store.pendingCount())
      phone.push()
      assertTrue(server.batches.last().getJSONArray("telemetryChunks").getJSONObject(0).isNull("baseUpdatedAt"))
      phone.sync()
      assertEquals(1L, phone.chunkBase())

      phone.store.bindAccount("other", "https://sync.example", 2)
      assertNull(phone.chunkBase())
      for (table in SyncSchema.MINUTE_CHUNK_TABLES) {
        assertEquals(0L, phone.long("SELECT COUNT(*) FROM $table WHERE base_updated_at IS NOT NULL OR sync_seq != 0"))
      }
      assertEquals("an account switch keeps the old account's minutes on the phone", 0, phone.store.pendingCount())
    }
  }

  @Test fun chunksWaitForTheFlagSoACleanPhoneKeepsItsHalf() {
    for (riding in listOf(false, true)) phones { server, a, b ->
      a.ingest(samples(1_000), fixes(1_000))
      a.sync()
      assertEquals("the other phone has nothing left to merge back", 0L, a.dirtyChunks())
      b.sql(SyncSchema.FORGET_CHUNK_BASE_SQL)
      b.ingest(samples(40_000), fixes(40_000))
      val uploaded = server.uploadedChunks()
      b.push()
      assertEquals(uploaded, server.uploadedChunks())
      b.riding = riding
      b.sync()
      assertTrue("a core pull is enough to learn the flag", server.uploadedChunks() > uploaded)
      a.sync()
      assertEquals("riding $riding", if (riding) listOf(1_000L) else listOf(1_000L, 40_000L), a.times(t0))
      b.riding = false
      assertConverged(server, b, a)
      for (phone in listOf(a, b)) {
        assertEquals(listOf(1_000L, 40_000L), phone.times(t0))
        assertEquals(listOf(1_000L, 40_000L), phone.trackTimes(t0))
      }
    }
  }

  @Test fun uploadAgainClearsTheBaseSoEveryMinuteUploads() = phones { server, a, _ ->
    a.ingest(samples(1_000), fixes(1_000))
    a.sync()
    assertEquals(0L, a.dirtyChunks())
    a.store.prepareServerCopyDelete(SyncDeleteScope.RIDES, 2)
    assertEquals(2L, a.dirtyChunks())
    assertEquals(0L, a.long("SELECT COUNT(*) FROM telemetry_chunks WHERE base_updated_at IS NOT NULL"))
    assertTrue(server.batches.isNotEmpty())
  }

  @Test fun conflictsTheUploadDidNotContainPauseLikeOtherProtocolErrors() = runBlocking {
    val lying = object : SyncTransport {
      override suspend fun send(body: String, replicaId: String?): SyncResponse {
        val batch = JSONObject(body)
        val accepted = JSONObject()
        for (name in batch.keys()) accepted.put(name, batch.getJSONArray(name).length())
        return SyncResponse.Accepted(
          JSONObject().put("accepted", accepted).put(
            "chunkConflicts",
            JSONObject().put("telemetryChunks", JSONArray().put(JSONObject().put("boardId", BOARD).put("minuteStartMs", 0))),
          ).toString(),
        )
      }
      override suspend fun pull(tier: SyncTier, afterSeq: Long, limit: Int, replicaId: String?): SyncResponse = error("no pull")
      override suspend fun deleteCopy(scope: SyncDeleteScope): SyncResponse = error("no delete")
    }
    val room = Room.inMemoryDatabaseBuilder<VescapeRoomDatabase>().addCallback(SyncSchema.onCreate).setDriver(BundledSQLiteDriver()).build()
    val fence = DatabaseReplacementFence()
    val store = SyncStore({ room }, fence)
    store.bindAccount("acct", "https://sync.example", 1)
    room.vescapeDao().upsertBoard(BoardEntity(BOARD, "Board", null, 1))
    val failures = ArrayList<String>()
    val source = object : SyncSource {
      override fun generation() = 0L
      override fun fenceTicket() = fence.ticket()
      override suspend fun binding() = store.readBinding()
      override suspend fun pendingCount(tiers: Set<SyncTier>) = store.pendingCount(tiers)
      override suspend fun pending(rowCap: Int, tiers: Set<SyncTier>) = store.readPending(rowCap, tiers)
      override suspend fun commit(fenceTicket: Long, tiers: Set<SyncTier>, push: SyncPushCommit) = error("no commit")
      override suspend fun markChunkBaseUnsupported(fenceTicket: Long) = error("no mark")
      override suspend fun pullCursor(tier: SyncTier) = 0L
      override suspend fun applyPull(page: SyncPullPage, fenceTicket: Long, binding: SyncBinding) = SyncPullResult.FENCED
      override suspend fun recordPermanentFailure(reason: SyncPauseReason, detail: String) { failures += detail }
    }
    val environment = SyncEnvironment(false, true, false, true, true, false, ridesSyncEnabled = true)
    assertEquals(SyncPass.Paused(SyncPauseReason.PROTOCOL), SyncEngine(source, lying, { environment }, { 1_000L }).runOnce())
    assertEquals(listOf("acceptedMismatch"), failures)
    room.close()
  }
}
