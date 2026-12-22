package expo.modules.vescapecore.runtime

import androidx.annotation.AnyThread

/** @parity /modules/vescape-core/ios/runtime/FrontendOwner.swift */
@AnyThread
internal class FrontendOwner {
  private class Entry(val frontend: Any, val attach: () -> Unit)

  private val frontends = mutableListOf<Entry>()

  @Synchronized
  fun attach(frontend: Any, attach: () -> Unit) {
    frontends.removeAll { it.frontend === frontend }
    frontends.add(Entry(frontend, attach))
    attach()
  }

  @Synchronized
  fun release(frontend: Any, detach: () -> Unit) {
    val wasCurrent = frontends.lastOrNull()?.frontend === frontend
    frontends.removeAll { it.frontend === frontend }
    if (!wasCurrent) return
    detach()
    frontends.lastOrNull()?.attach?.invoke()
  }

  companion object {
    val shared = FrontendOwner()
  }
}
