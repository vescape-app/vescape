import XCTest
@testable import VescapeNative

/// @parity /modules/vescape-core/android/src/test/java/expo/modules/vescapecore/alerts/VoiceClipCacheTest.kt
final class VoiceClipCacheTests: XCTestCase {
  func testCriticalClipsStayPinnedWhileLazyCacheEvictsLru() {
    let cache = VoiceClipCache<String>(lazyBudgetBytes: 200)
    cache.put("nova/speed", value: "speed-pcm", bytes: 150, critical: true)
    cache.put("nova/battery", value: "battery-pcm", bytes: 100, critical: false)
    cache.put("nova/weather", value: "weather-pcm", bytes: 100, critical: false)
    if case .hit(let v) = cache.get("nova/battery", critical: false) { XCTAssertEqual(v, "battery-pcm") } else { XCTFail() }

    cache.put("nova/temp", value: "temp-pcm", bytes: 100, critical: false)

    if case .hit(let v) = cache.get("nova/speed", critical: true) { XCTAssertEqual(v, "speed-pcm") } else { XCTFail() }
    if case .hit(let v) = cache.get("nova/battery", critical: false) { XCTAssertEqual(v, "battery-pcm") } else { XCTFail() }
    if case .hit(let v) = cache.get("nova/temp", critical: false) { XCTAssertEqual(v, "temp-pcm") } else { XCTFail() }
    if case .miss = cache.get("nova/weather", critical: false) {} else { XCTFail("expected weather evicted") }
    XCTAssertEqual(cache.pinnedCount, 1)
    XCTAssertEqual(cache.lazyBytes, 200)
  }

  func testPromotingLazyClipToCriticalPinsItOutsideBudget() {
    let cache = VoiceClipCache<String>(lazyBudgetBytes: 100)
    cache.put("nova/num", value: "42", bytes: 80, critical: false)
    XCTAssertEqual(cache.lazyBytes, 80)

    if case .hit(let v) = cache.get("nova/num", critical: true) { XCTAssertEqual(v, "42") } else { XCTFail() }
    XCTAssertEqual(cache.lazyBytes, 0)
    XCTAssertEqual(cache.pinnedCount, 1)
  }

  func testFailedClipsBackOffExceptForCriticalAlerts() {
    var clockMs: Int64 = 1_000
    let cache = VoiceClipCache<String>(failureBackoffMs: 5_000, nowMs: { clockMs })
    cache.recordFailure("nova/broken")

    if case .miss = cache.get("nova/broken", critical: true) {} else { XCTFail() }
    if case .negativeCached = cache.get("nova/broken", critical: false) {} else { XCTFail() }

    clockMs += 4_999
    if case .negativeCached = cache.get("nova/broken", critical: false) {} else { XCTFail() }

    clockMs += 1
    if case .miss = cache.get("nova/broken", critical: false) {} else { XCTFail() }
  }

  func testAPackWithFailedClipsCanBePrewarmedAgain() {
    let cache = VoiceClipCache<String>()
    XCTAssertTrue(cache.tryBeginPrewarm("nova"))
    cache.put("nova/speed", value: "s", bytes: 10, critical: true)
    cache.finishPrewarm("nova", allDecoded: false)

    XCTAssertFalse(cache.isPackWarm("nova"))
    XCTAssertTrue(cache.tryBeginPrewarm("nova"))
    XCTAssertEqual(cache.pinnedCount, 1)
  }

  func testPrewarmCoalescesPerPackAndEvictsOldPackPinnedClipsOnSwitch() {
    let cache = VoiceClipCache<String>()
    XCTAssertTrue(cache.tryBeginPrewarm("nova"))
    XCTAssertFalse(cache.tryBeginPrewarm("nova"))
    cache.put("nova/speed", value: "s", bytes: 10, critical: true)
    cache.finishPrewarm("nova", allDecoded: true)

    XCTAssertTrue(cache.isPackWarm("nova"))
    XCTAssertFalse(cache.tryBeginPrewarm("nova"))

    XCTAssertTrue(cache.tryBeginPrewarm("radio"))
    XCTAssertEqual(cache.pinnedCount, 0)
    XCTAssertFalse(cache.isPackWarm("nova"))
    cache.finishPrewarm("radio", allDecoded: true)
    XCTAssertTrue(cache.isPackWarm("radio"))
  }

  func testCriticalFilesIncludeOnlySpeedDutyLinesAndNumbers0To100() throws {
    let manifest = try XCTUnwrap(VoicePackManifest.parse(Data("""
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
      """.utf8)))

    let files = Set(manifest.criticalFiles())
    XCTAssertTrue(files.contains("speed.0"))
    XCTAssertTrue(files.contains("speed.m"))
    XCTAssertTrue(files.contains("speed.f"))
    XCTAssertTrue(files.contains("duty.0"))
    XCTAssertTrue(files.contains("n0"))
    XCTAssertTrue(files.contains("n50"))
    XCTAssertTrue(files.contains("n100"))
    XCTAssertFalse(files.contains("n101"))
    XCTAssertFalse(files.contains("battery.0"))
    XCTAssertFalse(files.contains("rain.0"))
    XCTAssertFalse(files.contains("p50"))
  }
}
