package app.vescape.core.faults

import app.vescape.core.protocol.RefloatTelemetry
import kotlin.coroutines.Continuation
import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.startCoroutine
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultCaptureTrackerTests.swift
 */
class VescFaultCaptureTrackerTest {
  private class FakeStore : VescFaultCaptureStore {
    val captures = LinkedHashMap<String, VescFaultCapture>()
    val samples = LinkedHashMap<String, List<VescFaultCaptureSample>>()

    override suspend fun saveCapture(capture: VescFaultCapture, samples: List<VescFaultCaptureSample>) {
      captures[capture.occurrenceId] = capture
      this.samples[capture.occurrenceId] = samples
    }

    override suspend fun getCapture(occurrenceId: String) = captures[occurrenceId]
    override suspend fun getSamples(occurrenceId: String) = samples[occurrenceId].orEmpty()
  }

  private fun <T> runSync(block: suspend () -> T): T {
    var result: Result<T>? = null
    block.startCoroutine(
      Continuation(EmptyCoroutineContext) { outcome -> result = outcome },
    )
    return checkNotNull(result).getOrThrow()
  }

  private fun telemetry(atMs: Long, hasFault: Boolean = false) = RefloatTelemetry(
    hasFault = hasFault,
    faultCode = if (hasFault) 9 else 0,
    pitch = 1.5,
    roll = -0.5,
    balancePitch = 1.0,
    balanceCurrent = 3.0,
    speed = 24.0,
    batteryVoltage = 78.4,
    motorCurrent = 18.0,
    batteryCurrent = 12.0,
    erpm = 1400,
    dutyCycle = 0.42,
    state = 1,
    switchState = 2,
    adc1 = 3.2,
    adc2 = 3.1,
    odometer = 123.0,
    tempMosfet = 36.5,
    tempMotor = 41.0,
    avgLatency = 10,
    pullRateHz = 20.0,
    lastPacketAt = atMs,
    location = null,
  )

  @Test
  fun ringBufferRetainsFiveSecondsAndIgnoresFaultFrames() = runSync {
    val store = FakeStore()
    val tracker = VescFaultCaptureTracker(store)
    tracker.recordTelemetry(telemetry(OPEN - 5_001))
    tracker.recordTelemetry(telemetry(OPEN - 5_000))
    tracker.recordTelemetry(telemetry(OPEN - 2_000))
    tracker.recordTelemetry(telemetry(OPEN - 1_000, hasFault = true))
    tracker.recordTelemetry(telemetry(OPEN))

    tracker.capturePast("occ", "board", OPEN)

    val captured = store.samples.getValue("occ")
    assertEquals(listOf(OPEN - 5_000, OPEN - 2_000, OPEN), captured.map { it.capturedAtMs })
    assertEquals(3, store.captures.getValue("occ").sampleCount)
    assertEquals(24.0, captured.last().speed)
    assertEquals(1400.0, captured.last().erpm)
    assertEquals(1, captured.last().state)
  }

  @Test
  fun externalRecentSamplesOverridesInternalBufferAndFiltersFiveSeconds() = runSync {
    val store = FakeStore()
    val tracker = VescFaultCaptureTracker(store)
    tracker.recordTelemetry(telemetry(OPEN - 100))
    tracker.recentSamples = {
      listOf(OPEN - 5_001, OPEN - 5_000, OPEN, OPEN + 1).mapNotNull {
        VescFaultCaptureSample.fromLiveSample(mapOf("lastPacketAt" to it, "speed" to 20.0))
      }
    }

    tracker.capturePast("occ", "board", OPEN)

    assertEquals(listOf(OPEN - 5_000, OPEN), store.samples.getValue("occ").map { it.capturedAtMs })
    assertEquals(2, store.captures.getValue("occ").sampleCount)
  }

  @Test
  fun clearBufferAndMissingTelemetryCreateEmptyCompletedCapture() = runSync {
    val store = FakeStore()
    val tracker = VescFaultCaptureTracker(store)
    tracker.recordTelemetry(telemetry(OPEN - 1_000))
    tracker.clearBuffer()

    tracker.capturePast("occ", "board", OPEN)

    assertEquals(0, store.captures.getValue("occ").sampleCount)
    assertTrue(store.samples.getValue("occ").isEmpty())
  }

  @Test
  fun collectionOffCreatesNothing() = runSync {
    val store = FakeStore()
    val tracker = VescFaultCaptureTracker(store)
    tracker.recordTelemetry(telemetry(OPEN - 1_000))
    tracker.setCollectionEnabled(false)

    tracker.capturePast("occ", "board", OPEN)

    assertTrue(store.captures.isEmpty())
  }

  private companion object {
    const val OPEN = 1_700_000_000_000L
  }
}
