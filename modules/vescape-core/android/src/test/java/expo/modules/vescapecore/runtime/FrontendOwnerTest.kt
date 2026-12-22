package expo.modules.vescapecore.runtime

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** @parity /modules/vescape-core/ios/runtime/FrontendOwnerTests.swift */
class FrontendOwnerTest {
  private val owner = FrontendOwner()
  private val old = Any()
  private val new = Any()
  private var attached: String? = null

  @Test
  fun lateTeardownOfReplacedFrontendKeepsTheNewOneAttached() {
    owner.attach(old) { attached = "old" }
    owner.attach(new) { attached = "new" }
    owner.release(old) { attached = null }
    assertEquals("new", attached)

    owner.release(new) { attached = null }
    assertNull(attached)
  }

  @Test
  fun teardownOfFrontendThatAttachedLastRestoresTheSurvivor() {
    owner.attach(new) { attached = "new" }
    owner.attach(old) { attached = "old" }
    owner.release(old) { attached = null }
    assertEquals("new", attached)
  }
}
