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
  fun `receiveWatchBatchStream enforces maxBytes cap and cleans up temp file`() = runBlocking {
    val dir = tempFolder.newFolder("oversized")
    val bytes = ByteArray(256) { 'a'.code.toByte() }
    val outcome = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream(bytes) },
      takeTicket = { "epoch-1" },
      ingest = { _, _ -> error("must not ingest oversized stream") },
      maxBytes = 100L,
    )

    assertTrue(outcome is WatchBatchReceiveOutcome.Failed)
    assertEquals("batch_too_large", (outcome as WatchBatchReceiveOutcome.Failed).reason)
    assertTrue(dir.listFiles().orEmpty().isEmpty())
  }

  @Test
  fun `receiveWatchBatchStream handles broken channel without crashing`() = runBlocking {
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
  fun `receiveWatchBatchStream rejects malformed batch with batchId and ignores garbage safely`() = runBlocking {
    val dir = tempFolder.newFolder("malformed")
    val badVersion = """{"schemaVersion":99,"minReaderVersion":99,"batchId":"b-future","boardId":"board-1"}""".toByteArray()
    val rejected = receiveWatchBatchStream(
      tempDir = dir,
      openStream = { ByteArrayInputStream(badVersion) },
      takeTicket = { "epoch-1" },
      ingest = { _, _ -> error("must not ingest malformed batch") },
    )
    assertTrue(rejected is WatchBatchReceiveOutcome.Ack)
    val ack = (rejected as WatchBatchReceiveOutcome.Ack).ack
    assertEquals("b-future", ack.batchId)
    assertEquals(BatchAckStatus.REJECTED, ack.status)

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
  fun `pending batch ack delivery persists deferred acks across restart and flushes when watch returns`() = runBlocking {
    val file = File(tempFolder.newFolder("acks"), "pending.json")
    var reachable = false
    val sent = mutableListOf<String>()

    val delivery1 = WatchBatchAckDelivery(
      store = PendingBatchAckStore(file),
      sendBytes = { _, _, _ ->
        if (!reachable) false else true
      },
    )
    assertFalse(delivery1.deliver(BatchAck(batchId = "b-1", status = BatchAckStatus.STAGED)))
    assertFalse(delivery1.deliver(BatchAck(batchId = "b-1", status = BatchAckStatus.COMMITTED)))

    val reloadedStore = PendingBatchAckStore(file)
    assertEquals(listOf(BatchAck(batchId = "b-1", status = BatchAckStatus.COMMITTED)), reloadedStore.all())

    reachable = true
    val delivery2 = WatchBatchAckDelivery(
      store = reloadedStore,
      sendBytes = { _, path, _ ->
        sent.add(path)
        true
      },
    )
    assertEquals(1, delivery2.flushPending())
    assertEquals(listOf("/standalone/batch-ack"), sent)
    assertTrue(reloadedStore.all().isEmpty())
  }
}
