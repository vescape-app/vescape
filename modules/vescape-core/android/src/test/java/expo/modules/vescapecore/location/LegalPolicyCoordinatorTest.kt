package expo.modules.vescapecore.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinatorTests.swift
 */
class LegalPolicyCoordinatorTest {
  private class RecordingTransport : LegalPolicyTransport {
    val requests = mutableListOf<Pair<String, String?>>()
    private val pending = mutableListOf<(LegalPolicyResponse?) -> Unit>()

    override fun fetch(url: String, etag: String?, onResult: (LegalPolicyResponse?) -> Unit) {
      requests.add(url to etag)
      pending.add(onResult)
    }

    fun answer(response: LegalPolicyResponse?) {
      val callbacks = pending.toList()
      pending.clear()
      callbacks.forEach { it(response) }
    }
  }

  private class MemoryPersistence(var record: String? = null) : LegalPolicyPersistence {
    override fun read(): String? = record
    override fun write(record: String) { this.record = record }
  }

  private var nowMs = 1_000L
  private val transport = RecordingTransport()
  private val persistence = MemoryPersistence()

  private fun coordinator(bundledRevision: Int = 2) = LegalPolicyCoordinator(
    baseUrl = "https://api.vescape.app",
    transport = transport,
    persistence = persistence,
    nowMs = { nowMs },
    bundled = requireNotNull(LegalPolicyDocument.parse(LegalPolicyFixtures.body(bundledRevision, mapOf()))),
  )

  private fun ok(revision: Int, etag: String? = "\"r$revision\"", limitKmh: Int? = 30) = LegalPolicyResponse(
    200,
    etag,
    LegalPolicyFixtures.body(revision, mapOf("legalSpeedKmh" to limitKmh, "referenceSpeedKmh" to limitKmh)),
  )

  private fun LegalPolicyCoordinator.refreshLater(response: LegalPolicyResponse?) {
    nowMs += LegalPolicyCoordinator.REFRESH_INTERVAL_MS
    refresh()
    transport.answer(response)
  }

  @Test
  fun `the bundled document is active without a network answer`() {
    val subject = coordinator()

    subject.refresh()

    assertEquals(2L, subject.current.revision)
    assertEquals(LegalPolicySpeeds(20.0, 25.0), subject.current.speeds("BE"))
    assertEquals(listOf<Pair<String, String?>>("https://api.vescape.app/legal-policies" to null), transport.requests)
  }

  @Test
  fun `a new document replaces the old one, notifies once, and survives a restart with its ETag`() {
    val subject = coordinator()
    val seen = mutableListOf<LegalPolicySpeeds?>()
    subject.addChangeListener { seen.add(subject.current.speeds("BE")) }

    subject.refresh()
    transport.answer(ok(3))

    assertEquals(listOf(LegalPolicySpeeds(20.0, 30.0)), seen)
    val restarted = coordinator()
    assertEquals(subject.current, restarted.current)
    restarted.refresh()
    assertEquals("\"r3\"", transport.requests.last().second)
  }

  @Test
  fun `the same document stores its ETag without a change event`() {
    val subject = coordinator()
    var changes = 0
    subject.addChangeListener { changes++ }

    subject.refreshLater(ok(2, limitKmh = 25))
    subject.refreshLater(LegalPolicyResponse(304, "\"r2\"", null))

    assertEquals(0, changes)
    assertEquals(listOf(null, "\"r2\""), transport.requests.map { it.second })
    assertEquals(2L, subject.current.revision)
  }

  @Test
  fun `a useless answer changes neither the active nor the stored document`() {
    val subject = coordinator()
    subject.refreshLater(ok(3))
    val active = subject.current
    val stored = persistence.record
    var changes = 0
    subject.addChangeListener { changes++ }

    listOf(
      null,
      LegalPolicyResponse(304, null, null),
      LegalPolicyResponse(503, null, """{"error":"unavailable"}"""),
      LegalPolicyResponse(500, "\"r9\"", ok(9).body),
      LegalPolicyResponse(200, "\"r9\"", """{"revision":9,"policies":[]}"""),
      LegalPolicyResponse(200, "\"r9\"", "<html>"),
      ok(2),
    ).forEach { subject.refreshLater(it) }

    assertEquals(active, subject.current)
    assertEquals(stored, persistence.record)
    assertEquals(0, changes)
    assertEquals("\"r3\"", transport.requests.last().second)
  }

  @Test
  fun `a stored download older than the bundled document is not used`() {
    coordinator().refreshLater(ok(3))

    val updated = coordinator(bundledRevision = 4)
    updated.refresh()

    assertEquals(4L, updated.current.revision)
    assertNull(transport.requests.last().second)
  }

  @Test
  fun `a corrupt stored download counts as absent`() {
    coordinator().refreshLater(ok(3))
    val stored = requireNotNull(persistence.record)

    listOf("", "[]", "{}", stored.dropLast(20), """{"etag":"\"r3\"","body":"{}"}""").forEach { record ->
      persistence.record = record
      val subject = coordinator()
      subject.refreshLater(null)

      assertEquals(record, 2L, subject.current.revision)
      assertNull(record, transport.requests.last().second)
    }
  }

  @Test
  fun `an answer throttles the next refresh and a failed request does not`() {
    val subject = coordinator()

    subject.refresh()
    subject.refresh()
    assertEquals(1, transport.requests.size)
    transport.answer(null)
    subject.refresh()
    assertEquals(2, transport.requests.size)
    transport.answer(ok(3))
    nowMs += LegalPolicyCoordinator.REFRESH_INTERVAL_MS - 1
    subject.refresh()
    assertEquals(2, transport.requests.size)
    nowMs += 1
    subject.refresh()
    assertEquals(3, transport.requests.size)
  }

  @Test
  fun `a country that loses its limit in a new document has no speeds`() {
    val subject = coordinator()

    subject.refresh()
    transport.answer(
      LegalPolicyResponse(
        200,
        null,
        LegalPolicyFixtures.body(3, mapOf("legalSpeedKmh" to null, "warningSpeedKmh" to null, "referenceSpeedKmh" to null)),
      ),
    )

    assertEquals(3L, subject.current.revision)
    assertNull(subject.current.speeds("BE"))
  }
}
