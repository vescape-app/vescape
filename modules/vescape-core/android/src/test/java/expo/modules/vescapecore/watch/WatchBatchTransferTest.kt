package expo.modules.vescapecore.watch

import app.vescape.core.standalone.BatchAck
import app.vescape.core.standalone.BatchAckStatus
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneRideBatch
import app.vescape.core.standalone.StandaloneRideBatchCodec
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class WatchBatchTransferTest {
  @Rule
  @JvmField
  val tempFolder = TemporaryFolder()

  private fun sampleBatch(id: String = "batch-1") = StandaloneRideBatch(
    batchId = id,
    boardId = "board-1",
    lastBattery = StandaloneLastBattery(percent = 75.0, voltage = 78.0, at = 1_700_000_000_000L),
  )

  @Test
  fun `receiveWatchBatchStream streams to temp file, ingests, returns ack, and cleans temp file`() = runBlocking {
    val dir = tempFolder.newFolder("incoming")
    val bytes = StandaloneRideBatchCodec.encode(sampleBatch("b-ok"))
    var seenTicket: String? = null
    var seenBatchId: String? = null

    val outcome = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream(bytes) },
      takeTicket = { "epoch-1" },
      ingest = { ticket, batch ->
        seenTicket = ticket
        seenBatchId = batch.batchId
        BatchAck(batchId = batch.batchId, status = BatchAckStatus.COMMITTED)
      },
    )

    assertEquals(
      WatchBatchReceiveOutcome.Ack(BatchAck(batchId = "b-ok", status = BatchAckStatus.COMMITTED)),
      outcome,
    )
    assertEquals("epoch-1", seenTicket)
    assertEquals("b-ok", seenBatchId)
    assertTrue(dir.listFiles().orEmpty().isEmpty())
  }

  @Test
  fun `M4 receiveWatchBatchStream returns terminal REJECTED for oversized batch with batchId and cleans temp file`() = runBlocking {
    val dir = tempFolder.newFolder("oversized")
    val oversizedWithId = ("""{"schemaVersion":1,"minReaderVersion":1,"batchId":"b-huge","boardId":"board-1","pad":"""" + "x".repeat(300) + """"}""").toByteArray()
    val rejected = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream(oversizedWithId) },
      takeTicket = { "epoch-1" },
      ingest = { _, _ -> error("must not ingest oversized stream") },
      maxBytes = 120L,
    )
    assertTrue(rejected is WatchBatchReceiveOutcome.Ack)
    val ack = (rejected as WatchBatchReceiveOutcome.Ack).ack
    assertEquals("b-huge", ack.batchId)
    assertEquals(BatchAckStatus.REJECTED, ack.status)
    assertTrue(dir.listFiles().orEmpty().isEmpty())

    val rawBytes = ByteArray(256) { 'a'.code.toByte() }
    val failed = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream(rawBytes) },
      takeTicket = { "epoch-1" },
      ingest = { _, _ -> error("must not ingest oversized stream") },
      maxBytes = 100L,
    )
    assertTrue(failed is WatchBatchReceiveOutcome.Failed)
    assertEquals("batch_too_large", (failed as WatchBatchReceiveOutcome.Failed).reason)
    assertTrue(dir.listFiles().orEmpty().isEmpty())
  }

  @Test
  fun `M4 receiveWatchBatchStream keeps transient stream failure retryable without REJECTED ack`() = runBlocking {
    val dir = tempFolder.newFolder("broken")
    val broken = object : InputStream() {
      override fun read(): Int = throw IOException("channel broken")
    }
    val outcome = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { broken },
      takeTicket = { "epoch-1" },
      ingest = { _, _ -> error("must not ingest broken stream") },
    )

    assertTrue(outcome is WatchBatchReceiveOutcome.Failed)
    assertEquals("stream_failed", (outcome as WatchBatchReceiveOutcome.Failed).reason)
    assertTrue(dir.listFiles().orEmpty().isEmpty())
  }

  @Test
  fun `M4 receiveWatchBatchStream rejects parsed but unsupported or invalid batches and ignores garbage`() = runBlocking {
    val dir = tempFolder.newFolder("malformed")
    val badVersion = """{"schemaVersion":99,"minReaderVersion":99,"batchId":"b-future","boardId":"board-1"}""".toByteArray()
    val rejected = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream(badVersion) },
      takeTicket = { "epoch-1" },
      ingest = { _, _ -> error("must not ingest malformed batch") },
    )
    assertTrue(rejected is WatchBatchReceiveOutcome.Ack)
    assertEquals("b-future", (rejected as WatchBatchReceiveOutcome.Ack).ack.batchId)
    assertEquals(BatchAckStatus.REJECTED, rejected.ack.status)

    val invalidContent = """{"schemaVersion":1,"minReaderVersion":1,"batchId":"b-bad","telemetryChunks":[]}""".toByteArray()
    val rejectedContent = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream(invalidContent) },
      takeTicket = { "epoch-1" },
      ingest = { _, _ -> error("must not ingest a batch without a Board") },
    )
    assertEquals("b-bad", (rejectedContent as WatchBatchReceiveOutcome.Ack).ack.batchId)
    assertEquals(BatchAckStatus.REJECTED, rejectedContent.ack.status)

    val garbage = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream("not json at all".toByteArray()) },
      takeTicket = { "epoch-1" },
      ingest = { _, _ -> error("must not ingest garbage") },
    )
    assertTrue(garbage is WatchBatchReceiveOutcome.Failed)
    assertEquals("malformed_batch", (garbage as WatchBatchReceiveOutcome.Failed).reason)
    assertTrue(dir.listFiles().orEmpty().isEmpty())
  }

  @Test
  fun `N6 a truncated stream stays retryable and the resend is ingested`() = runBlocking {
    val dir = tempFolder.newFolder("truncated")
    val bytes = StandaloneRideBatchCodec.encode(sampleBatch("b-trunc"))
    for (cutAt in listOf(bytes.size - 1, bytes.size / 2)) {
      val truncated = receiveWatchBatchStream(
        tempDir = dir,
        openStream = { ByteArrayInputStream(bytes.copyOf(cutAt)) },
        takeTicket = { "epoch-1" },
        ingest = { _, _ -> error("must not ingest a truncated batch") },
      )
      assertEquals("malformed_batch", (truncated as WatchBatchReceiveOutcome.Failed).reason)
    }
    val resent = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream(bytes) },
      takeTicket = { "epoch-1" },
      ingest = { _, batch -> BatchAck(batchId = batch.batchId, status = BatchAckStatus.COMMITTED) },
    )
    assertEquals(BatchAckStatus.COMMITTED, (resent as WatchBatchReceiveOutcome.Ack).ack.status)
  }

  @Test
  fun `N7 receive stall is measured from the last progress`() = runBlocking {
    var reads = 0
    awaitStall(stallTimeoutMs = 5L) {
      reads += 1
      minOf(reads, 4).toLong()
    }
    assertEquals(5, reads)
  }

  @Test
  fun `H4 pending batch ack store never lets STAGED replace terminal status and routes acks per watch`() = runBlocking {
    val file = File(tempFolder.newFolder("acks"), "pending.json")
    val store = PendingBatchAckStore(file)

    assertTrue(store.put(BatchAck(batchId = "b-a", status = BatchAckStatus.STAGED), targetNodeId = "watch-A"))
    assertTrue(store.put(BatchAck(batchId = "b-a", status = BatchAckStatus.COMMITTED)))
    assertFalse(store.put(BatchAck(batchId = "b-a", status = BatchAckStatus.STAGED), targetNodeId = "watch-A"))
    assertEquals(BatchAckStatus.COMMITTED, store.allEntries().single().ack.status)
    assertEquals("watch-A", store.allEntries().single().targetNodeId)

    val sentTo = mutableListOf<Pair<String?, String>>()
    val delivery = WatchBatchAckDelivery(
      store = PendingBatchAckStore(file),
      sendBytes = { nodeId, _, payload ->
        val ack = app.vescape.core.standalone.StandaloneMessageCodec.decodeBatchAck(payload)
        sentTo.add(nodeId to ack.batchId)
        nodeId == "watch-B"
      },
    )
    delivery.rememberSourceNode("b-b", "watch-B")
    assertTrue(delivery.deliver(BatchAck(batchId = "b-b", status = BatchAckStatus.COMMITTED)))
    assertEquals(listOf("watch-B" to "b-b"), sentTo)

    assertEquals(0, delivery.flushPending(connectedNodeId = "watch-B"))
    assertEquals(1, store.allEntries().size)
    assertEquals("watch-A", store.allEntries().single().targetNodeId)

    val deliveredA = mutableListOf<Pair<String?, String>>()
    val deliveryA = WatchBatchAckDelivery(
      store = PendingBatchAckStore(file),
      sendBytes = { nodeId, _, payload ->
        val ack = app.vescape.core.standalone.StandaloneMessageCodec.decodeBatchAck(payload)
        deliveredA.add(nodeId to ack.batchId)
        true
      },
    )
    assertEquals(1, deliveryA.flushPending(connectedNodeId = "watch-A"))
    assertEquals(listOf("watch-A" to "b-a"), deliveredA)
    assertTrue(PendingBatchAckStore(file).allEntries().isEmpty())
  }

  @Test
  fun `L3 sweepIncomingWatchBatchDir removes orphaned temp files and keeps active ones`() {
    val dir = tempFolder.newFolder("sweep")
    val orphan = File(dir, "batch-orphan.tmp").apply { writeText("raw gps") }
    val active = File(dir, "batch-active.tmp").apply { writeText("in flight") }

    val removed = sweepIncomingWatchBatchDir(dir, activeFileNames = setOf(active.name))
    assertEquals(1, removed)
    assertFalse(orphan.exists())
    assertTrue(active.exists())
  }
}
