package expo.modules.vescapecore.appstatus

import androidx.annotation.AnyThread
import java.util.UUID

/**
 * @parity /modules/vescape-core/ios/appstatus/RefreshState.swift
 */
@AnyThread
internal class RefreshState<Value>(initial: Value) {
  private val lock = Any()
  private var value: Value = initial
  private var refreshing = false
  private val listeners = LinkedHashMap<UUID, (Value) -> Unit>()

  val current: Value
    get() = synchronized(lock) { value }

  fun observe(listener: (Value) -> Unit): () -> Unit {
    val token = UUID.randomUUID()
    synchronized(lock) { listeners[token] = listener }
    return { synchronized(lock) { listeners.remove(token) } }
  }

  fun begin(): Boolean = synchronized(lock) {
    if (refreshing) return false
    refreshing = true
    true
  }

  fun cancel() {
    synchronized(lock) { refreshing = false }
  }

  fun commit(next: Value): List<(Value) -> Unit> = synchronized(lock) {
    value = next
    refreshing = false
    listeners.values.toList()
  }

  fun publish(next: Value) {
    commit(next).forEach { it(next) }
  }
}
