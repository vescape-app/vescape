package expo.modules.vescapecore.alerts

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** @parity /modules/vescape-core/ios/alerts/VoiceClipCacheTests.swift */
class VoiceClipCacheTest {
  @Test
  fun criticalClipsStayPinnedWhileLazyCacheEvictsLru() {
    val cache = VoiceClipCache<String>(lazyBudgetBytes = 200)
    cache.put("nova/speed", "speed-pcm", bytes = 150, critical = true)
    cache.put("nova/battery", "battery-pcm", bytes = 100, critical = false)
    cache.put("nova/weather", "weather-pcm", bytes = 100, critical = false)
    assertEquals(VoiceClipCache.Lookup.Hit("battery-pcm"), cache.get("nova/battery", critical = false))

    cache.put("nova/temp", "temp-pcm", bytes = 100, critical = false)

    assertEquals(VoiceClipCache.Lookup.Hit("speed-pcm"), cache.get("nova/speed", critical = true))
    assertEquals(VoiceClipCache.Lookup.Hit("battery-pcm"), cache.get("nova/battery", critical = false))
    assertEquals(VoiceClipCache.Lookup.Hit("temp-pcm"), cache.get("nova/temp", critical = false))
    assertEquals(VoiceClipCache.Lookup.Miss, cache.get("nova/weather", critical = false))
    assertEquals(1, cache.pinnedCount)
    assertEquals(200, cache.lazyBytes)
  }

  @Test
  fun promotingLazyClipToCriticalPinsItOutsideBudget() {
    val cache = VoiceClipCache<String>(lazyBudgetBytes = 100)
    cache.put("nova/num", "42", bytes = 80, critical = false)
    assertEquals(80, cache.lazyBytes)

    assertEquals(VoiceClipCache.Lookup.Hit("42"), cache.get("nova/num", critical = true))
    assertEquals(0, cache.lazyBytes)
    assertEquals(1, cache.pinnedCount)
  }

  @Test
  fun failedClipsBackOffExceptForCriticalAlerts() {
    var clockMs = 1_000L
    val cache = VoiceClipCache<String>(failureBackoffMs = 5_000L, nowMs = { clockMs })
    cache.recordFailure("nova/broken")

    assertEquals(VoiceClipCache.Lookup.Miss, cache.get("nova/broken", critical = true))
    assertEquals(VoiceClipCache.Lookup.NegativeCached, cache.get("nova/broken", critical = false))

    clockMs += 4_999L
    assertEquals(VoiceClipCache.Lookup.NegativeCached, cache.get("nova/broken", critical = false))

    clockMs += 1L
    assertEquals(VoiceClipCache.Lookup.Miss, cache.get("nova/broken", critical = false))
  }

  @Test
  fun aPackWithFailedClipsCanBePrewarmedAgain() {
    val cache = VoiceClipCache<String>()
    assertTrue(cache.tryBeginPrewarm("nova"))
    cache.put("nova/speed", "s", bytes = 10, critical = true)
    cache.finishPrewarm("nova", allDecoded = false)

    assertFalse(cache.isPackWarm("nova"))
    assertTrue(cache.tryBeginPrewarm("nova"))
    assertEquals(1, cache.pinnedCount)
  }

  @Test
  fun prewarmCoalescesPerPackAndEvictsOldPackPinnedClipsOnSwitch() {
    val cache = VoiceClipCache<String>()
    assertTrue(cache.tryBeginPrewarm("nova"))
    assertFalse(cache.tryBeginPrewarm("nova"))
    cache.put("nova/speed", "s", bytes = 10, critical = true)
    cache.finishPrewarm("nova", allDecoded = true)

    assertTrue(cache.isPackWarm("nova"))
    assertFalse(cache.tryBeginPrewarm("nova"))

    assertTrue(cache.tryBeginPrewarm("radio"))
    assertEquals(0, cache.pinnedCount)
    assertFalse(cache.isPackWarm("nova"))
    cache.finishPrewarm("radio", allDecoded = true)
    assertTrue(cache.isPackWarm("radio"))
  }

  @Test
  fun criticalFilesIncludeOnlySpeedDutyLinesAndNumbers0To100() {
    val manifest = VoicePackManifest.parse(JSONObject("""
      {
        "lines": {
          "speed": { "start": ["speed.0"], "minimal": ["speed.m"], "full": { "start": ["speed.f"] } },
          "dutyCycle": { "start": ["duty.0"] },
          "battery": { "start": ["battery.0"] },
          "weather.rain": { "start": ["rain.0"] }
        },
        "values": {
          "number": { "0": "n0", "50": "n50", "100": "n100", "101": "n101" },
          "percent": { "50": "p50" }
        }
      }
    """.trimIndent()))

    val files = manifest.criticalFiles()
    assertTrue("speed.0" in files)
    assertTrue("speed.m" in files)
    assertTrue("speed.f" in files)
    assertTrue("duty.0" in files)
    assertTrue("n0" in files)
    assertTrue("n50" in files)
    assertTrue("n100" in files)
    assertFalse("n101" in files)
    assertFalse("battery.0" in files)
    assertFalse("rain.0" in files)
    assertFalse("p50" in files)
  }

  @Test
  fun criticalJoinCompletesWhileBackgroundExecutorIsBlocked() {
    val criticalExec = Executors.newSingleThreadExecutor()
    val backgroundExec = Executors.newSingleThreadExecutor()
    try {
      val coordinator = VoiceJoinCoordinator(criticalExec, backgroundExec)
      val bgEntered = CountDownLatch(1)
      val releaseBg = CountDownLatch(1)
      val criticalDone = CountDownLatch(1)

      coordinator.submit(critical = false) {
        bgEntered.countDown()
        releaseBg.await(5, TimeUnit.SECONDS)
      }
      assertTrue(bgEntered.await(2, TimeUnit.SECONDS))

      coordinator.submit(critical = true) {
        criticalDone.countDown()
      }
      assertTrue(criticalDone.await(500, TimeUnit.MILLISECONDS))
      releaseBg.countDown()
    } finally {
      criticalExec.shutdownNow()
      backgroundExec.shutdownNow()
    }
  }
}
