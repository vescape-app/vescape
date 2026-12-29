package app.vescape.wear

import app.vescape.core.config.RefloatFieldOverlay
import org.junit.Assert.assertTrue
import org.junit.Test

class VescapeCoreLinkTest {
    @Test
    fun `core loads its bundled resources on the watch classpath`() {
        assertTrue(RefloatFieldOverlay.shared.isInternal("meta.is_default"))
    }
}
