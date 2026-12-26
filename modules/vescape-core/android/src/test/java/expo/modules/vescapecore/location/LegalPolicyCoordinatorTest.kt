package expo.modules.vescapecore.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinatorTests.swift
 */
class LegalPolicyCoordinatorTest {
  private var stored: String? = null
  private var downloads = 0
  private var answer: (String?) -> Unit = {}

  private fun coordinator() = LegalPolicyCoordinator(
    stored = stored,
    store = { stored = it },
    download = { onResult ->
      downloads++
      answer = onResult
    },
  )

  private fun document(version: String, limitKmh: Int) =
    """{"version":"$version","policies":[{"code":"BE","legalSpeedKmh":$limitKmh,"warningSpeedKmh":20,"referenceSpeedKmh":null}]}"""

  @Test
  fun `a new version is downloaded once and survives a restart`() {
    val subject = coordinator()
    var changes = 0
    subject.addChangeListener { changes++ }

    subject.onPublishedVersion("a")
    subject.onPublishedVersion("a")
    answer(document("a", limitKmh = 25))
    subject.onPublishedVersion("a")

    assertEquals(1, downloads)
    assertEquals(1, changes)
    assertEquals(LegalPolicySpeeds(20.0, 25.0), coordinator().current.speeds("be"))
  }

  @Test
  fun `a failed download keeps the stored document and is tried again`() {
    stored = document("a", limitKmh = 25)
    val subject = coordinator()

    listOf(null, "<html>", """{"policies":[]}""").forEach {
      subject.onPublishedVersion("b")
      answer(it)
      assertEquals("a", subject.current.version)
    }
    subject.onPublishedVersion("b")
    answer(document("b", limitKmh = 30))

    assertEquals(4, downloads)
    assertEquals(LegalPolicySpeeds(20.0, 30.0), subject.current.speeds("BE"))
  }

  @Test
  fun `a server without a version starts no download`() {
    coordinator().onPublishedVersion(null)

    assertEquals(0, downloads)
  }

  @Test
  fun `a reference speed gets the default margin and a country without a limit has no speeds`() {
    val document = LegalPolicyDocument.parse(
      """{"version":"a","policies":[
        {"code":"GB","legalSpeedKmh":null,"warningSpeedKmh":null,"referenceSpeedKmh":25},
        {"code":"CZ","legalSpeedKmh":null,"warningSpeedKmh":null,"referenceSpeedKmh":null}
      ]}""",
    )

    assertEquals(LegalPolicySpeeds(20.0, 25.0), document?.speeds("GB"))
    assertNull(document?.speeds("CZ"))
  }
}
