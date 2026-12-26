package expo.modules.vescapecore.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyDocumentTests.swift
 */
class LegalPolicyDocumentTest {
  @Test
  fun `the shared cases are accepted and rejected by the contract`() {
    LegalPolicyFixtures.cases().forEach { case ->
      assertEquals(case.name, case.valid, LegalPolicyDocument.parse(case.body) != null)
    }
  }

  @Test
  fun `the published file is a valid document`() {
    val document = LegalPolicyDocument.parse(LegalPolicyFixtures.publishedBody)

    assertNotNull(document)
    assertNotNull(document?.speeds("PL"))
    assertNull(document?.speeds("US"))
  }

  @Test
  fun `a body that is not a document is rejected`() {
    listOf("", "null", "[]", """{"revision":1,"policies":[""").forEach {
      assertNull(it, LegalPolicyDocument.parse(it))
    }
  }

  @Test
  fun `speeds use the legal limit, then the reference, and derive a missing warning`() {
    val document = LegalPolicyDocument.parse(
      LegalPolicyFixtures.body(
        1,
        mapOf("code" to "BE", "alpha3" to "BEL", "legalSpeedKmh" to 25, "referenceSpeedKmh" to 30),
        mapOf("code" to "CY", "alpha3" to "CYP", "legalSpeedKmh" to null, "warningSpeedKmh" to null, "referenceSpeedKmh" to 20),
        mapOf("code" to "CZ", "alpha3" to "CZE", "legalSpeedKmh" to null, "warningSpeedKmh" to null, "referenceSpeedKmh" to null),
        mapOf("code" to "XS", "alpha3" to "XSL", "legalSpeedKmh" to 4, "warningSpeedKmh" to null),
      ),
    )

    assertEquals(LegalPolicySpeeds(20.0, 25.0), document?.speeds("be"))
    assertEquals(LegalPolicySpeeds(15.0, 20.0), document?.speeds("CY"))
    assertEquals(setOf("BE", "CY"), document?.countryCodesWithSpeeds)
  }

  @Test
  fun `the bridge map carries every published value`() {
    val row = LegalPolicyDocument.parse(LegalPolicyFixtures.body(7, mapOf("legalSpeedKmh" to null)))?.toMap()
    val policy = (row?.get("policies") as List<*>).single() as Map<*, *>

    assertEquals(7L, row["revision"])
    assertNull(policy["legalSpeedKmh"])
    assertEquals(25.0, policy["referenceSpeedKmh"])
    assertEquals(listOf(4.7, 50.7), policy["labelCoordinate"])
    assertEquals("Insurance", (policy["details"] as Map<*, *>)["insurance"])
  }
}
