package expo.modules.vescapecore.location

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LegalPolicyResolverTest {
  @Test
  fun `only countries with speeds become a jurisdiction`() {
    val supported = setOf("PL")

    assertEquals("PL", normalizeCountryCode(" pl", supported))
    assertNull(normalizeCountryCode("US", supported))
    assertNull(normalizeCountryCode(null, supported))
  }
}
