package expo.modules.vescapecore.telemetry

/**
 * @parity /modules/vescape-core/ios/telemetry/LiveWindowPeak.swift
 */
internal class LiveWindowPeak(private val select: (Map<String, Any?>) -> Double?) {
    private data class Entry(val value: Double, var count: Int)

    private val deque = ArrayDeque<Entry>()
    private var stale = false

    fun add(row: Map<String, Any?>) {
        if (stale) return
        val value = select(row) ?: return
        if (value.isNaN()) return
        push(value)
    }

    fun evict(row: Map<String, Any?>) {
        if (stale) return
        val value = select(row) ?: return
        val head = deque.firstOrNull() ?: return
        if (head.value == value) {
            if (head.count > 1) head.count -= 1 else deque.removeFirst()
        }
    }

    fun invalidate() {
        stale = true
        deque.clear()
    }

    fun reset() {
        deque.clear()
        stale = false
    }

    fun value(window: Collection<Map<String, Any?>>): Double? {
        if (stale) {
            deque.clear()
            for (row in window) {
                val value = select(row) ?: continue
                if (!value.isNaN()) push(value)
            }
            stale = false
        }
        return deque.firstOrNull()?.value
    }

    private fun push(value: Double) {
        while (deque.isNotEmpty() && deque.last().value < value) {
            deque.removeLast()
        }
        val tail = deque.lastOrNull()
        if (tail != null && tail.value == value) {
            tail.count += 1
        } else {
            deque.addLast(Entry(value, 1))
        }
    }
}
