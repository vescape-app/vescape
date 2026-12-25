package app.vescape.wear

import androidx.annotation.MainThread

@MainThread
internal class RideCleanup(private val onFailure: (step: String, error: RuntimeException) -> Unit) {
    private val steps = ArrayDeque<Pair<String, () -> Unit>>()

    val pending: Boolean get() = steps.isNotEmpty()

    fun add(step: String, release: () -> Unit) {
        steps.addLast(step to release)
    }

    fun run() {
        while (true) {
            val (step, release) = steps.removeLastOrNull() ?: return
            try {
                release()
            } catch (error: RuntimeException) {
                onFailure(step, error)
            }
        }
    }
}
