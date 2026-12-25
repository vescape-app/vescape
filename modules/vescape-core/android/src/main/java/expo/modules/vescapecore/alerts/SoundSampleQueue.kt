package expo.modules.vescapecore.alerts

internal const val SOUND_SAMPLE_QUEUE_MAX_AGE_MS = 500L

internal class SoundSampleQueue(
  private val maxAgeMs: Long = SOUND_SAMPLE_QUEUE_MAX_AGE_MS,
  private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
) {
  enum class State { PENDING, READY, FAILED }

  private data class PendingPlay(
    val enqueuedAtMs: Long,
    val play: () -> Unit,
    val onDrop: () -> Unit,
  )

  private val states = HashMap<Int, State>()
  private val pending = HashMap<Int, PendingPlay>()

  fun reset() {
    states.clear()
    val dropped = pending.values.toList()
    pending.clear()
    dropped.forEach { it.onDrop() }
  }

  fun takePending(): List<() -> Unit> {
    val now = nowMs()
    val entries = pending.values.toList()
    pending.clear()
    val fresh = ArrayList<() -> Unit>()
    for (entry in entries) {
      if (now - entry.enqueuedAtMs <= maxAgeMs) fresh += entry.play
      else entry.onDrop()
    }
    return fresh
  }

  fun state(sampleId: Int): State = if (sampleId == 0) State.FAILED else states[sampleId] ?: State.PENDING

  fun enqueue(sampleId: Int, onDrop: () -> Unit = {}, play: () -> Unit) {
    when (state(sampleId)) {
      State.READY -> play()
      State.PENDING -> {
        val replaced = pending.put(sampleId, PendingPlay(nowMs(), play, onDrop))
        replaced?.onDrop?.invoke()
      }
      State.FAILED -> onDrop()
    }
  }

  fun complete(sampleId: Int, success: Boolean) {
    states[sampleId] = if (success) State.READY else State.FAILED
    val waiting = pending.remove(sampleId) ?: return
    if (nowMs() - waiting.enqueuedAtMs > maxAgeMs) {
      waiting.onDrop()
      return
    }
    waiting.play()
  }
}
