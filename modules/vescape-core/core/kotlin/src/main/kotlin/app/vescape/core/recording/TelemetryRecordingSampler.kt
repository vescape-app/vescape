package app.vescape.core.recording

/**
 * @parity /modules/vescape-core/core/swift/recording/TelemetryRecordingSampler.swift `TelemetryAdmission`
 */
sealed interface TelemetryAdmission {
  data object Skip : TelemetryAdmission
  data object Persist : TelemetryAdmission
  data class PersistAfterGap(val gapMs: Long) : TelemetryAdmission
}

/**
 * @parity /modules/vescape-core/core/swift/recording/TelemetryRecordingSampler.swift `TelemetryRecordingSampler`
 */
class TelemetryRecordingSampler {
  private var lastPersistedAtMs: Long? = null

  @Synchronized
  fun admit(capturedAtMs: Long, force: Boolean): TelemetryAdmission {
    val last = lastPersistedAtMs
    val sinceKeptMs = if (last == null) null else capturedAtMs - last
    if (!force && sinceKeptMs != null && sinceKeptMs < MIN_PERSIST_INTERVAL_MS) return TelemetryAdmission.Skip
    lastPersistedAtMs = capturedAtMs
    return if (sinceKeptMs != null && sinceKeptMs > GAP_BOUNDARY_MS) {
      TelemetryAdmission.PersistAfterGap(sinceKeptMs)
    } else {
      TelemetryAdmission.Persist
    }
  }

  @Synchronized
  fun reset() {
    lastPersistedAtMs = null
  }

  companion object {
    const val MIN_PERSIST_INTERVAL_MS = 500L
    const val GAP_BOUNDARY_MS = 90_000L
  }
}
