package expo.modules.vescapecore.runtime

import androidx.annotation.AnyThread
import java.util.concurrent.CopyOnWriteArrayList

/**
 * @parity /modules/vescape-core/ios/runtime/SessionEventRouter.swift `FrontendVisibility`
 */
@AnyThread
internal object FrontendVisibility {
  @Volatile
  var isActive: Boolean = true
    private set

  private val foregroundListeners = CopyOnWriteArrayList<() -> Unit>()

  fun setActive(active: Boolean) {
    isActive = active
    if (active) {
      for (listener in foregroundListeners) {
        listener()
      }
    }
  }

  fun addForegroundListener(listener: () -> Unit): () -> Unit {
    foregroundListeners.add(listener)
    return { foregroundListeners.remove(listener) }
  }
}

/**
 * @parity /modules/vescape-core/ios/runtime/SessionEventRouter.swift `SessionEventRouter`
 */
@AnyThread
internal class SessionEventRouter {
  private class Entry(
    val owner: Any,
    val events: Set<String>,
    val handler: (String, Map<String, Any?>) -> Unit,
  )

  private val stacks = HashMap<String, MutableList<Entry>>()
  @Volatile
  private var routes: Map<String, (String, Map<String, Any?>) -> Unit> = emptyMap()

  @Synchronized
  fun register(
    key: String,
    owner: Any,
    events: Set<String>,
    handler: (String, Map<String, Any?>) -> Unit,
  ) {
    val stack = stacks.getOrPut(key) { mutableListOf() }
    stack.removeAll { it.owner === owner }
    stack.add(Entry(owner, events, handler))
    rebuildRoutesLocked()
  }

  @Synchronized
  fun unregister(key: String, owner: Any) {
    val stack = stacks[key] ?: return
    stack.removeAll { it.owner === owner }
    if (stack.isEmpty()) {
      stacks.remove(key)
    }
    rebuildRoutesLocked()
  }

  fun dispatch(name: String, body: Map<String, Any?>) {
    routes[name]?.invoke(name, body)
  }

  private fun rebuildRoutesLocked() {
    val next = HashMap<String, (String, Map<String, Any?>) -> Unit>()
    for (stack in stacks.values) {
      val active = stack.lastOrNull() ?: continue
      for (event in active.events) {
        next[event] = active.handler
      }
    }
    routes = next
  }

  companion object {
    val shared = SessionEventRouter()
  }
}
