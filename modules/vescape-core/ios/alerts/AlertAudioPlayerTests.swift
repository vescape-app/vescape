import AVFoundation
import VescapeCore
import XCTest
@testable import VescapeNative

final class AlertAudioPlayerTests: XCTestCase {
  private var assetsDirectory: URL {
    URL(fileURLWithPath: #filePath)
      .deletingLastPathComponent()
      .appendingPathComponent("../../../../shared/alerts/packs")
      .standardizedFileURL
  }

  private let brokenNumberClip = "number/30.m4a"
  private let healthyNumberClip = "number/31.m4a"

  private func makePlayer(
    scheduler: Scheduler? = nil,
    audioSessionPool: AlertAudioSessionLeasePool = AlertAudioSessionLeasePool(controller: SpyAudioSessionController())
  ) -> AlertAudioPlayer {
    AlertAudioPlayer(
      assetsDirectory: assetsDirectory,
      outputVolume: 0,
      reportToSentry: false,
      scheduler: scheduler,
      audioSessionPool: audioSessionPool
    )
  }

  func testReleaseWhileOneShotAndSustainedPlaybackAreInFlight() {
    let player = makePlayer()
    player.updateGeiger(ruleId: "sustained", spec: "preset:sustained", rangeDepth: 1.0)
    player.updateGeiger(ruleId: "ticking", spec: "preset:tick", rangeDepth: 0.9)
    player.playSingle(spec: "alert(3):warning")
    player.preview(spec: "alert:critical")
    player.boardLinkCue(.on, playCue: true)

    Thread.sleep(forTimeInterval: 0.15)
    player.release()
    Thread.sleep(forTimeInterval: 0.3)
  }

  func testReleaseIsIdempotentAndPlaybackAfterReleaseIsInert() {
    let player = makePlayer()
    player.playSingle(spec: "preset:beep")
    player.release()
    player.release()
    player.playSingle(spec: "preset:beep")
    player.preview(spec: "preset:tick")
    player.updateGeiger(ruleId: "r", spec: "preset:tick", rangeDepth: 0.5)
    player.stopGeiger(ruleId: "r")
    Thread.sleep(forTimeInterval: 0.1)
  }

  func testDeallocWithoutExplicitReleaseWhilePlaybackIsInFlight() {
    for _ in 0..<5 {
      autoreleasepool {
        let player = makePlayer()
        player.updateGeiger(ruleId: "sustained", spec: "preset:sustained", rangeDepth: 1.0)
        player.playSingle(spec: "alert(2):critical")
      }
      Thread.sleep(forTimeInterval: 0.05)
    }
  }

  func testConcurrentPlaybackFromManyThreadsThenRelease() {
    let player = makePlayer()
    let group = DispatchGroup()
    for index in 0..<8 {
      DispatchQueue.global(qos: .userInitiated).async(group: group) {
        for _ in 0..<10 {
          player.preview(spec: index.isMultiple(of: 2) ? "preset:beep" : "preset:tick")
          player.updateGeiger(ruleId: "rule-\(index)", spec: "preset:tick", rangeDepth: 0.95)
        }
      }
    }
    _ = group.wait(timeout: .now() + 5)
    player.release()
    Thread.sleep(forTimeInterval: 0.3)
  }

  private final class Outcomes {
    private let lock = NSLock()
    private var values: [String: [PlaybackOutcome]] = [:]
    func record(_ name: String) -> PlaybackDone {
      { outcome in
        self.lock.lock()
        self.values[name, default: []].append(outcome)
        self.lock.unlock()
      }
    }
    func of(_ name: String) -> [PlaybackOutcome] {
      lock.lock()
      defer { lock.unlock() }
      return values[name] ?? []
    }
  }

  func testOneShotReportsCompletedOnce() {
    let player = makePlayer()
    let outcomes = Outcomes()
    player.playSingle(spec: "alert:warning", onDone: outcomes.record("single"))
    player.playAppCue("on", onDone: outcomes.record("cue"))
    player.playAppCue("not-a-cue", onDone: outcomes.record("unknown"))
    let deadline = Date().addingTimeInterval(10)
    while Date() < deadline, outcomes.of("single").isEmpty || outcomes.of("cue").isEmpty {
      Thread.sleep(forTimeInterval: 0.05)
    }
    XCTAssertEqual(outcomes.of("single"), [.completed])
    XCTAssertEqual(outcomes.of("cue"), [.completed])
    XCTAssertEqual(outcomes.of("unknown"), [.failed])
    player.release()
    Thread.sleep(forTimeInterval: 0.1)
    XCTAssertEqual(outcomes.of("single"), [.completed])
  }

  func testPreemptedSpeechReportsCancelledOnce() {
    let player = makePlayer()
    let outcomes = Outcomes()
    player.speakAfterSeverity(.warning, text: "first", onDone: outcomes.record("first"))
    player.speakAfterSeverity(.critical, text: "second", onDone: outcomes.record("second"))
    Thread.sleep(forTimeInterval: 0.2)
    XCTAssertEqual(outcomes.of("first"), [.cancelled])
    player.release()
    Thread.sleep(forTimeInterval: 0.2)
    XCTAssertEqual(outcomes.of("first"), [.cancelled])
    XCTAssertEqual(outcomes.of("second"), [.cancelled])
  }

  func testCompletionDeliversTheFirstOutcomeOnly() {
    var outcomes: [PlaybackOutcome] = []
    let tracker = PlaybackTracker(deliver: { $0() })
    let first = tracker.start { outcomes.append($0) }
    tracker.claimSpeech(first)
    let second = tracker.start { _ in }
    tracker.claimSpeech(second)
    XCTAssertFalse(first.finish(.completed))
    tracker.cancelAll()
    XCTAssertEqual(outcomes, [.cancelled])
    XCTAssertTrue(second.isDone)
  }

  func testInitLoadsOnlyActiveEffectsPack() {
    let player = makePlayer()
    defer { player.release() }
    XCTAssertEqual(player.loadedEffectsBufferCount, 12)
  }

  func testFirstGeigerTickFiresImmediatelyAtStartOfRange() {
    let queue = DispatchQueue(label: "test.alerts.geiger.immediate")
    let scheduler = TestScheduler()
    var summary: [String: Any?]?
    let player = AlertAudioPlayer(
      assetsDirectory: assetsDirectory,
      outputVolume: 0,
      reportToSentry: false,
      geigerQueue: queue,
      scheduler: scheduler,
      nowMs: { scheduler.currentTimeMs },
      audioSessionPool: AlertAudioSessionLeasePool(controller: SpyAudioSessionController())
    )
    player.onDiagnostic = { name, props in
      if name == "alert_audio_latency_summary" { summary = props }
    }

    player.updateGeiger(ruleId: "speed", spec: "geiger:hard", rangeDepth: 0.0)
    queue.sync {}
    player.release()

    XCTAssertEqual(summary?["critical_tick_count"] as? Int, 1)
    XCTAssertEqual(summary?["critical_tick_p50_ms"] as? Int64, 0)
  }

  func testCriticalVoiceCompletesWhileBackgroundQueueIsBlocked() {
    let bgQueue = DispatchQueue(label: "test.alerts.bg.blocked", qos: .utility)
    let bgEntered = DispatchSemaphore(value: 0)
    let releaseBg = DispatchSemaphore(value: 0)
    bgQueue.async {
      bgEntered.signal()
      _ = releaseBg.wait(timeout: .now() + 5)
    }
    XCTAssertEqual(bgEntered.wait(timeout: .now() + 2), .success)

    let player = AlertAudioPlayer(
      assetsDirectory: assetsDirectory,
      outputVolume: 0,
      reportToSentry: false,
      backgroundVoiceQueue: bgQueue,
      audioSessionPool: AlertAudioSessionLeasePool(controller: SpyAudioSessionController())
    )
    defer {
      releaseBg.signal()
      player.release()
    }

    let done = XCTestExpectation(description: "critical speed voice finishes")
    var outcome: PlaybackOutcome?
    player.speakVoice(
      VoiceAnnouncement(severity: .warning, key: "speed", values: [VoiceValue(type: "number", value: 30)]),
      onDone: {
        outcome = $0
        done.fulfill()
      }
    )

    wait(for: [done], timeout: 3.0)
    XCTAssertEqual(outcome, .completed)
  }

  func testStartupPrewarmWarmsOnlyCriticalTierAndCoalesces() {
    let bgQueue = DispatchQueue(label: "test.alerts.prewarm", qos: .utility)
    let player = AlertAudioPlayer(
      assetsDirectory: assetsDirectory,
      outputVolume: 0,
      reportToSentry: false,
      backgroundVoiceQueue: bgQueue,
      audioSessionPool: AlertAudioSessionLeasePool(controller: SpyAudioSessionController())
    )
    defer { player.release() }

    player.applySoundSettings(["soundPack": "arc", "voice": "nova", "voiceLevel": "standard"])
    player.prepare(Specs: ["geiger:hard"])
    bgQueue.sync {}

    XCTAssertTrue(player.isVoicePackWarm("nova"))
    XCTAssertEqual(player.pinnedVoiceClipCount, 107)
    XCTAssertEqual(player.lazyVoiceClipCount, 0)
  }

  private final class VoiceFiles {
    private let lock = NSLock()
    private var openedCounts: [String: Int] = [:]
    private var brokenClip: String?
    private var failsFirstOpen = false
    private var reportedPurposes: [VoiceDecodePurpose] = []

    var reports: [VoiceDecodePurpose] { lock.withLock { reportedPurposes } }
    func opened(_ clip: String) -> Int { lock.withLock { openedCounts[clip] ?? 0 } }
    func failFirstOpenOfEveryClip() { lock.withLock { failsFirstOpen = true } }
    func setBroken(_ clip: String?) { lock.withLock { brokenClip = clip } }

    func open(_ url: URL) throws -> AVAudioFile {
      let clip = url.pathComponents.suffix(2).joined(separator: "/")
      let fails = lock.withLock {
        openedCounts[clip, default: 0] += 1
        return clip == brokenClip || (failsFirstOpen && openedCounts[clip] == 1)
      }
      if fails { throw CocoaError(.fileReadUnknown) }
      return try AVAudioFile(forReading: url)
    }

    func report(_ purpose: VoiceDecodePurpose, _: Error) {
      lock.withLock { reportedPurposes.append(purpose) }
    }
  }

  private func makeVoicePlayer(_ files: VoiceFiles, backgroundVoiceQueue: DispatchQueue) -> AlertAudioPlayer {
    AlertAudioPlayer(
      assetsDirectory: assetsDirectory,
      outputVolume: 0,
      reportToSentry: false,
      backgroundVoiceQueue: backgroundVoiceQueue,
      openVoiceFile: files.open,
      reportVoiceFailure: files.report,
      audioSessionPool: AlertAudioSessionLeasePool(controller: SpyAudioSessionController())
    )
  }

  private func speakSpeed(_ player: AlertAudioPlayer) {
    let done = expectation(description: "speed voice finishes")
    player.speakVoice(
      VoiceAnnouncement(severity: .warning, key: "speed", values: [VoiceValue(type: "number", value: 30)]),
      onDone: { _ in done.fulfill() }
    )
    wait(for: [done], timeout: 5)
  }

  func testATransientVoiceDecodeFailureIsRetriedWithoutAReport() {
    let files = VoiceFiles()
    files.failFirstOpenOfEveryClip()
    let bgQueue = DispatchQueue(label: "test.alerts.voice.transient", qos: .utility)
    let player = makeVoicePlayer(files, backgroundVoiceQueue: bgQueue)
    defer { player.release() }

    player.applySoundSettings(["soundPack": "arc", "voice": "nova", "voiceLevel": "standard"])
    player.prepare(Specs: ["geiger:hard"])
    bgQueue.sync {}

    XCTAssertTrue(player.isVoicePackWarm("nova"))
    XCTAssertEqual(player.pinnedVoiceClipCount, 107)
    XCTAssertEqual(files.reports, [])
  }

  func testAClipThatFailedPrewarmIsDecodedByTheNextPrewarm() {
    let files = VoiceFiles()
    files.setBroken(brokenNumberClip)
    let bgQueue = DispatchQueue(label: "test.alerts.voice.broken", qos: .utility)
    let player = makeVoicePlayer(files, backgroundVoiceQueue: bgQueue)
    defer { player.release() }

    player.applySoundSettings(["soundPack": "arc", "voice": "nova", "voiceLevel": "standard"])
    player.prepare(Specs: ["geiger:hard"])
    bgQueue.sync {}

    XCTAssertFalse(player.isVoicePackWarm("nova"))
    XCTAssertEqual(player.pinnedVoiceClipCount, 106)
    XCTAssertFalse(files.reports.isEmpty)
    XCTAssertTrue(files.reports.allSatisfy { $0 == .prewarm })

    files.setBroken(nil)
    player.prepare(Specs: ["geiger:hard"])
    bgQueue.sync {}

    XCTAssertTrue(player.isVoicePackWarm("nova"))
    XCTAssertEqual(player.pinnedVoiceClipCount, 107)
    XCTAssertEqual(files.opened(healthyNumberClip), 1)
  }

  func testAnIncompleteLineIsReportedAndNeverPreparedAhead() {
    let files = VoiceFiles()
    files.setBroken(brokenNumberClip)
    let bgQueue = DispatchQueue(label: "test.alerts.voice.incomplete", qos: .utility)
    let player = makeVoicePlayer(files, backgroundVoiceQueue: bgQueue)
    defer { player.release() }

    speakSpeed(player)
    bgQueue.sync {}
    XCTAssertTrue(files.reports.contains(.playback))
    XCTAssertEqual(player.preparedVoiceLineCount, 0)

    files.setBroken(nil)
    speakSpeed(player)
    bgQueue.sync {}
    XCTAssertEqual(player.preparedVoiceLineCount, 1)
  }

  func testStaleLazyVoiceLineIsDroppedInsteadOfPlayingLate() {
    let queue = DispatchQueue(label: "test.alerts.geiger.stale")
    let bgQueue = DispatchQueue(label: "test.alerts.bg.stale", qos: .utility)
    let scheduler = TestScheduler()
    var clockMs: Int64 = 1_000
    var summary: [String: Any?]?

    let bgEntered = DispatchSemaphore(value: 0)
    let releaseBg = DispatchSemaphore(value: 0)
    bgQueue.async {
      bgEntered.signal()
      _ = releaseBg.wait(timeout: .now() + 5)
    }
    XCTAssertEqual(bgEntered.wait(timeout: .now() + 2), .success)

    let player = AlertAudioPlayer(
      assetsDirectory: assetsDirectory,
      outputVolume: 0,
      reportToSentry: false,
      geigerQueue: queue,
      backgroundVoiceQueue: bgQueue,
      scheduler: scheduler,
      nowMs: { clockMs },
      audioSessionPool: AlertAudioSessionLeasePool(controller: SpyAudioSessionController())
    )
    player.onDiagnostic = { name, props in
      if name == "alert_audio_latency_summary" { summary = props }
    }

    player.speakVoice(VoiceAnnouncement(severity: .warning, key: "battery", values: [VoiceValue(type: "percent", value: 20)]))
    queue.sync {}
    clockMs += 4_000
    releaseBg.signal()
    bgQueue.sync {}
    queue.sync {}
    player.release()

    XCTAssertEqual(summary?["stale_drops"] as? Int, 1)
  }

  func testStopGeigerAfterGoIdleIdlesEngineAfterLoopContinuations() {
    let sessionSpy = SpyAudioSessionController()
    let pool = AlertAudioSessionLeasePool(controller: sessionSpy)
    let scheduler = TestScheduler()
    let player = makePlayer(scheduler: scheduler, audioSessionPool: pool)
    defer { player.release() }

    player.updateGeiger(ruleId: "ticking", spec: "geiger:soft", rangeDepth: 0.5)
    XCTAssertEqual(player.activeGeigerStateForTesting(), ["ticking": false])
    player.goIdle()
    XCTAssertTrue(player.isEngineRunningForTesting)

    scheduler.advance(500)
    Thread.sleep(forTimeInterval: 0.1)
    XCTAssertTrue(player.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 0)

    player.stopGeiger(ruleId: "ticking")
    let tickingDeadline = Date().addingTimeInterval(2)
    while Date() < tickingDeadline, player.isEngineRunningForTesting {
      Thread.sleep(forTimeInterval: 0.02)
    }
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)
    XCTAssertFalse(player.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 1)

    player.wake()
    player.updateGeiger(ruleId: "sustained", spec: "geiger:hard", rangeDepth: 1.0)
    XCTAssertEqual(player.activeGeigerStateForTesting(), ["sustained": true])
    player.goIdle()
    Thread.sleep(forTimeInterval: 0.6)
    XCTAssertTrue(player.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 1)

    player.stopGeiger(ruleId: "sustained")
    XCTAssertTrue(player.activeGeigerStateForTesting().isEmpty)
    XCTAssertFalse(player.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 2)
  }

  func testSharedAudioSessionPoolDeactivatesOnlyWhenLastActivePlayerIdlesOrReleases() {
    let sessionSpy = SpyAudioSessionController()
    let pool = AlertAudioSessionLeasePool(controller: sessionSpy)
    let sessionPlayer = makePlayer(audioSessionPool: pool)
    defer { sessionPlayer.release() }

    XCTAssertEqual(sessionSpy.configureAndActivates, 1)
    XCTAssertEqual(sessionSpy.activates, 0)
    XCTAssertEqual(sessionSpy.deactivations, 0)

    sessionPlayer.goIdle()
    XCTAssertFalse(sessionPlayer.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 1)

    let previewPlayer = makePlayer(audioSessionPool: pool)
    defer { previewPlayer.release() }
    XCTAssertEqual(sessionSpy.activates, 1)
    XCTAssertEqual(sessionSpy.deactivations, 1)

    sessionPlayer.wake()
    XCTAssertTrue(sessionPlayer.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.activates, 2)

    sessionPlayer.goIdle()
    XCTAssertFalse(sessionPlayer.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 1)

    previewPlayer.goIdle()
    XCTAssertFalse(previewPlayer.isEngineRunningForTesting)
    XCTAssertEqual(sessionSpy.deactivations, 2)

    previewPlayer.updateGeiger(ruleId: "preview", spec: "geiger:mid", rangeDepth: 0.5)
    XCTAssertEqual(previewPlayer.activeGeigerStateForTesting(), ["preview": false])
    XCTAssertEqual(sessionSpy.activates, 3)

    previewPlayer.release()
    XCTAssertEqual(sessionSpy.deactivations, 3)
  }
}

private final class SpyAudioSessionController: AlertAudioSessionController {
  private let lock = NSLock()
  private var _configureAndActivates = 0
  private var _activates = 0
  private var _deactivations = 0

  var configureAndActivates: Int { lock.withLock { _configureAndActivates } }
  var activates: Int { lock.withLock { _activates } }
  var deactivations: Int { lock.withLock { _deactivations } }

  func configureAndActivate() throws {
    lock.withLock { _configureAndActivates += 1 }
  }

  func activate() throws {
    lock.withLock { _activates += 1 }
  }

  func deactivate() {
    lock.withLock { _deactivations += 1 }
  }
}
