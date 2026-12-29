package app.vescape.core.recording

import app.vescape.core.recording.TelemetryAdmission.Persist
import app.vescape.core.recording.TelemetryAdmission.PersistAfterGap
import app.vescape.core.recording.TelemetryAdmission.Skip
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread
import org.junit.Assert.assertEquals
import org.junit.Test

/** @parity /modules/vescape-core/core/swift/recording/TelemetryRecordingSamplerTests.swift */
class TelemetryRecordingSamplerTest {
  private val sampler = TelemetryRecordingSampler()
  private fun admit(atMs: Long, force: Boolean = false) = sampler.admit(atMs, force)

  @Test fun keepsASampleEveryHalfSecondFromTheLastKeptOne() {
    val kept = (0L..2_000L step 100).filter { admit(it) != Skip }
    assertEquals(listOf(0L, 500L, 1_000L, 1_500L, 2_000L), kept)
  }

  @Test fun skippedSamplesDoNotMoveTheWindow() {
    admit(0)
    assertEquals(Skip, admit(499))
    assertEquals(Persist, admit(500))
  }

  @Test fun forcedSampleIsKeptAndRestartsTheWindow() {
    admit(0)
    assertEquals(Persist, admit(100, force = true))
    assertEquals(Skip, admit(599))
    assertEquals(Persist, admit(600))
  }

  @Test fun gapNeedsMoreThanNinetySecondsSinceTheLastKeptSample() {
    admit(0)
    assertEquals(Persist, admit(90_000))
    admit(90_400)
    assertEquals(PersistAfterGap(90_001), admit(180_001))
    assertEquals(Skip, admit(180_100))
    assertEquals(PersistAfterGap(90_002), admit(270_003, force = true))
  }

  @Test fun clockSteppingBackIsSkippedUnlessForced() {
    admit(100_000)
    assertEquals(Skip, admit(50_000))
    assertEquals(Persist, admit(50_000, force = true))
    assertEquals(Persist, admit(50_500))
  }

  @Test fun resetForgetsTheLastKeptSample() {
    admit(0)
    sampler.reset()
    assertEquals(Persist, admit(200_000))
  }

  @Test fun concurrentCallersKeepOneSample() {
    val kept = AtomicInteger()
    List(8) { thread { repeat(200) { if (admit(1_000) != Skip) kept.incrementAndGet() } } }.forEach { it.join() }
    assertEquals(1, kept.get())
  }
}
