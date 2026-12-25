package app.vescape.core.faults

import app.vescape.core.protocol.RefloatTelemetry

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultCaptureTracker.swift `VescFaultCaptureBuffer`
 */
class VescFaultCaptureBuffer(
  private val windowMs: Long = VescFaultCaptureTracker.PRE_ROLL_MS,
  private val maxSamples: Int = DEFAULT_MAX_SAMPLES,
) {
  private val lock = Any()
  private val samples = ArrayDeque<VescFaultCaptureSample>()

  fun record(sample: VescFaultCaptureSample) {
    synchronized(lock) {
      samples.addLast(sample)
      val cutoff = sample.capturedAtMs - windowMs
      while (samples.isNotEmpty() && samples.first().capturedAtMs < cutoff) {
        samples.removeFirst()
      }
      while (samples.size > maxSamples) {
        samples.removeFirst()
      }
    }
  }

  fun record(telemetry: RefloatTelemetry) {
    if (telemetry.hasFault) return
    record(VescFaultCaptureSample.fromTelemetry(telemetry))
  }

  fun snapshot(): List<VescFaultCaptureSample> = synchronized(lock) { samples.toList() }

  fun clear() {
    synchronized(lock) { samples.clear() }
  }

  companion object {
    const val DEFAULT_MAX_SAMPLES = 512
  }
}

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultCaptureTracker.swift `VescFaultCaptureTracker`
 */
class VescFaultCaptureTracker(
  private val store: VescFaultCaptureStore,
  windowMs: Long = PRE_ROLL_MS,
) {
  val buffer = VescFaultCaptureBuffer(windowMs)

  @Volatile
  var recentSamples: (() -> List<VescFaultCaptureSample>)? = null

  @Volatile
  private var collectionEnabled = true

  fun recordSample(sample: VescFaultCaptureSample) = buffer.record(sample)

  fun recordTelemetry(telemetry: RefloatTelemetry) = buffer.record(telemetry)

  fun clearBuffer() = buffer.clear()

  suspend fun capturePast(occurrenceId: String, boardId: String, openedAtMs: Long) {
    if (!collectionEnabled) return
    val startedAtMs = openedAtMs - PRE_ROLL_MS
    val source = recentSamples?.invoke() ?: buffer.snapshot()
    val samples = source.filter { it.capturedAtMs in startedAtMs..openedAtMs }
    store.saveCapture(
      VescFaultCapture(
        occurrenceId = occurrenceId,
        boardId = boardId,
        startedAtMs = startedAtMs,
        openedAtMs = openedAtMs,
        sampleCount = samples.size,
      ),
      samples,
    )
  }

  fun setCollectionEnabled(enabled: Boolean) {
    collectionEnabled = enabled
  }

  suspend fun capture(occurrenceId: String): VescFaultCapture? = store.getCapture(occurrenceId)

  suspend fun samples(occurrenceId: String): List<VescFaultCaptureSample> = store.getSamples(occurrenceId)

  companion object {
    const val PRE_ROLL_MS = 5_000L
  }
}
