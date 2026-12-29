import VescapeCore
import AVFoundation
import Foundation
#if canImport(UIKit)
import UIKit
#endif

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `ALERT_CATEGORY_SINGLE`
/// @parity /modules/vescape-core/src/index.ts `AlertSoundCategory`
internal let alertCategorySingle = "single"

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `ALERT_CATEGORY_GEIGER`
/// @parity /modules/vescape-core/src/index.ts `AlertSoundCategory`
internal let alertCategoryGeiger = "geiger"

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `alertSoundMaps`
/// @parity /modules/vescape-core/src/index.ts `FALLBACK_SOUNDS`
internal func alertSoundChoices() -> [[String: Any]] {
  [
    ("Info", "alert:info", alertCategorySingle),
    ("Warning", "alert:warning", alertCategorySingle),
    ("Critical", "alert:critical", alertCategorySingle),
    ("Soft", "geiger:soft", alertCategoryGeiger),
    ("Mid", "geiger:mid", alertCategoryGeiger),
    ("Hard", "geiger:hard", alertCategoryGeiger),
  ].map { ["name": $0.0, "uri": $0.1, "category": $0.2] }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt `previewSlot`
internal func previewSlot(_ spec: String) -> String {
  isGeigerSpec(spec) ? geigerSlot(spec) : parseSlotAlertSound(spec).severity.slot
}

private func ttsSampleAlert(spec: String) -> FiredAlert {
  FiredAlert(
    ruleId: "preview",
    controlId: "battery",
    value: 48.0,
    threshold: 50.0,
    thresholdMax: nil,
    spec: spec,
    rangeDepth: nil,
    firedAt: alertNowMs()
  )
}

private func alertNowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

private final class GeigerLoop {
  let spec: String
  var rangeDepth: Double
  let sustained: Bool
  let ignoreSpeedScale: Bool
  var workItem: Cancellable?
  var sustainToken: UUID?
  var sustainedPlaying = false
  var sustainedNode: LeasedNode?
  var sustainedKey: String?

  init(spec: String, rangeDepth: Double, sustained: Bool, ignoreSpeedScale: Bool = false) {
    self.spec = spec
    self.rangeDepth = rangeDepth
    self.sustained = sustained
    self.ignoreSpeedScale = ignoreSpeedScale
  }
}

private struct LeasedNode {
  let node: AVAudioPlayerNode
  let lease: UUID
}

internal protocol AlertAudioSessionController: AnyObject {
  func configureAndActivate() throws
  func activate() throws
  func deactivate()
}

internal final class SystemAlertAudioSessionController: AlertAudioSessionController {
  static let shared = SystemAlertAudioSessionController()

  func configureAndActivate() throws {
    #if os(iOS)
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(
      .playback,
      mode: .default,
      options: [.mixWithOthers]
    )
    try session.setActive(true, options: [])
    #endif
  }

  func activate() throws {
    #if os(iOS)
    try AVAudioSession.sharedInstance().setActive(true, options: [])
    #endif
  }

  func deactivate() {
    #if os(iOS)
    // intentional-suppression: audio deactivation is best effort; a refusal just leaves it active
    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    #endif
  }
}

internal final class AlertAudioSessionLeasePool {
  static let shared = AlertAudioSessionLeasePool(controller: SystemAlertAudioSessionController.shared)

  private let lock = NSLock()
  private let controller: AlertAudioSessionController
  private var activeLeases: Set<ObjectIdentifier> = []
  private var configured = false

  init(controller: AlertAudioSessionController) {
    self.controller = controller
  }

  func acquire(owner: AnyObject) throws {
    let id = ObjectIdentifier(owner)
    lock.lock()
    defer { lock.unlock() }
    if !configured {
      try controller.configureAndActivate()
      configured = true
    } else {
      try controller.activate()
    }
    activeLeases.insert(id)
  }

  func release(owner: AnyObject) {
    let id = ObjectIdentifier(owner)
    lock.lock()
    defer { lock.unlock() }
    guard activeLeases.remove(id) != nil else { return }
    if activeLeases.isEmpty {
      controller.deactivate()
    }
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoicePacks.kt `DECODE_FOR_PREWARM`
internal enum VoiceDecodePurpose: String {
  case prewarm = "alert_voice_prewarm"
  case playback = "alert_voice_decode"
}

private struct AudioConversionFailure: Error {
  let operation: String
  let underlying: Error
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `AlertFeedback`
/// @platform-diff iOS uses `AVAudioEngine` + `AVAudioPlayerNode` with pre-loaded `AVAudioPCMBuffer`s
/// instead of `SoundPool`; geiger tick scheduling uses a dedicated dispatch-backed scheduler;
/// sustained loops schedule the buffer with a completion callback instead of SoundPool
/// loop index. TTS uses `AVSpeechSynthesizer` instead of Android `TextToSpeech`.
/// Android's alarm/media stream setting has no iOS equivalent; this player retains its playback session.
internal final class AlertAudioPlayer {
  private let audioSessionPool: AlertAudioSessionLeasePool

  private let engine = AVAudioEngine()
  private static let geigerQueueMarker = DispatchSpecificKey<ObjectIdentifier>()
  private let geigerQueue: DispatchQueue
  private let criticalVoiceQueue: DispatchQueue
  private let backgroundVoiceQueue: DispatchQueue
  private let scheduler: Scheduler
  private let nowMs: () -> Int64
  private let reportToSentry: Bool
  private let openVoiceFile: (URL) throws -> AVAudioFile
  private let reportVoiceFailure: (VoiceDecodePurpose, Error) -> Void
  private let synthesizer = AVSpeechSynthesizer()
  private let speechCompletions = SpeechCompletions()
  private let playback: PlaybackTracker
  private let assetsDirectory: URL?
  private var standardFormat: AVAudioFormat!
  private var buffersBySlot: [String: AVAudioPCMBuffer] = [:]
  private var loadedEffectPacks: Set<String> = []
  private var clipDurationsMs: [String: Int64] = [:]
  private var myBuffers: [String: AVAudioPCMBuffer?] = [:]
  private let myBuffersLock = NSLock()
  var soundPack = effectsPackFallback
  private var voice = voiceMatching
  private var voiceLevel = voiceLevelDefault
  private var speedScaledVolumeEnabled = true
  private var speedScaledVolumeMinPercent = 40
  private var speedScaledVolumeMinSpeedKmh = 10
  private var speedScaledVolumeMaxSpeedKmh = 35
  private var sessionSpeedKmh: Double?
  private var lastSustainedGain: Float = 1
  private let speedScaleAllowed: Bool
  private var packsRoot: URL?
  private var effectsVoices: [String: String] = [:]
  private var voiceManifests: [String: VoicePackManifest] = [:]
  private let voiceCache = VoiceClipCache<AVAudioPCMBuffer>()
  private let voiceLock = NSLock()
  private let voicePicker = VoiceVariantPicker()
  private var preparedVoice: [String: (files: [String], buffer: AVAudioPCMBuffer)] = [:]
  private var voiceNode: LeasedNode?
  private var geigerLoops: [String: GeigerLoop] = [:]
  private var activeOneShotNodes: [AVAudioPlayerNode] = []
  private var attachedNodes: [ObjectIdentifier: (node: AVAudioPlayerNode, format: AVAudioFormat)] = [:]
  private var idleNodes: [AVAudioPlayerNode] = []
  private var nodeLeases: [ObjectIdentifier: UUID] = [:]
  private static let idleNodeLimit = 8
  private let latencyTracker = AlertAudioLatencyTracker()
  var onDiagnostic: (String, [String: Any?]) -> Void = { _, _ in }
  internal var onBoardLinkCueForTesting: ((BoardLinkCue, Bool) -> Void)?
  private var started = false
  private var idleRequested = false
  private let releasedLock = NSLock()
  private var released = false

  init(
    assetsDirectory: URL? = nil,
    outputVolume: Float = 1,
    speedScaleAllowed: Bool = true,
    initialSoundPack: String = effectsPackFallback,
    reportToSentry: Bool = true,
    geigerQueue: DispatchQueue = DispatchQueue(label: "vescape.alerts.geiger", qos: .userInitiated),
    criticalVoiceQueue: DispatchQueue = DispatchQueue(label: "vescape.alerts.voice.critical", qos: .userInitiated),
    backgroundVoiceQueue: DispatchQueue = DispatchQueue(label: "vescape.alerts.voice.background", qos: .utility),
    scheduler: Scheduler? = nil,
    nowMs: @escaping () -> Int64 = { Int64(DispatchTime.now().uptimeNanoseconds / 1_000_000) },
    openVoiceFile: @escaping (URL) throws -> AVAudioFile = { try AVAudioFile(forReading: $0) },
    reportVoiceFailure: @escaping (VoiceDecodePurpose, Error) -> Void = {
      UnexpectedNativeError.report(operation: $0.rawValue, category: "audio_decode_failed", error: $1)
    },
    audioSessionPool: AlertAudioSessionLeasePool = .shared
  ) {
    self.assetsDirectory = assetsDirectory
    self.speedScaleAllowed = speedScaleAllowed
    self.soundPack = effectsPackId(initialSoundPack)
    self.reportToSentry = reportToSentry
    self.geigerQueue = geigerQueue
    self.criticalVoiceQueue = criticalVoiceQueue
    self.backgroundVoiceQueue = backgroundVoiceQueue
    self.scheduler = scheduler ?? DispatchQueueScheduler(queue: geigerQueue)
    self.nowMs = nowMs
    self.openVoiceFile = openVoiceFile
    self.reportVoiceFailure = reportVoiceFailure
    self.audioSessionPool = audioSessionPool
    playback = PlaybackTracker(deliver: { geigerQueue.async(execute: $0) })
    synthesizer.delegate = speechCompletions
    geigerQueue.setSpecific(key: Self.geigerQueueMarker, value: ObjectIdentifier(self))
    let standardFormat = makeStandardFormat()
    self.standardFormat = standardFormat
    engine.mainMixerNode.outputVolume = outputVolume
    do {
      try audioSessionPool.acquire(owner: self)
      try engine.start()
      started = true
      Self.log("AlertAudioPlayer: engine started (format=\(standardFormat.sampleRate)Hz ch=\(standardFormat.channelCount) common=\(standardFormat.isStandard))")
    } catch {
      started = false
      audioSessionPool.release(owner: self)
      Self.log("AlertAudioPlayer: engine.start FAILED: \(error)")
      UnexpectedNativeError.report(operation: "alert_audio_engine_start", category: "audio_start_failed", error: error)
    }
    loadBuffers(using: standardFormat)
    Self.log("AlertAudioPlayer: buffers loaded=\(buffersBySlot.keys.sorted())")
  }

  deinit {
    release()
  }

  private var isReleased: Bool {
    releasedLock.lock()
    defer { releasedLock.unlock() }
    return released
  }

  private func onGeigerQueue(_ block: @escaping (AlertAudioPlayer) -> Void) {
    geigerQueue.async { [weak self] in
      guard let self, !self.isReleased else { return }
      block(self)
    }
  }

  private func markReleased() -> Bool {
    releasedLock.lock()
    defer { releasedLock.unlock() }
    if released { return false }
    released = true
    return true
  }

  private static func log(_ message: String) {
    NSLog("[VescAlerts] %@", message)
  }

  private func startIfNeeded(clearIdleRequest: Bool = true) {
    if clearIdleRequest { idleRequested = false }
    guard !isReleased, !started || !engine.isRunning else { return }
    do {
      try audioSessionPool.acquire(owner: self)
      try engine.start()
      started = true
    } catch {
      started = false
      audioSessionPool.release(owner: self)
      UnexpectedNativeError.report(operation: "alert_audio_engine_restart", category: "audio_start_failed", error: error)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `goIdle`
  func goIdle() {
    geigerQueue.async { [weak self] in
      guard let self, !self.isReleased else { return }
      self.flushLatencySummaryOnQueue()
      self.sessionSpeedKmh = nil
      self.refreshSustainedGeigerVolume()
      self.idleRequested = true
      self.idleIfQuietOnQueue()
    }
  }

  private func currentGain(ignoreSpeedScale: Bool = false) -> Float {
    if ignoreSpeedScale || !speedScaleAllowed { return 1 }
    return speedScaledAlertGain(
      enabled: speedScaledVolumeEnabled,
      minPercent: speedScaledVolumeMinPercent,
      minSpeedKmh: speedScaledVolumeMinSpeedKmh,
      maxSpeedKmh: speedScaledVolumeMaxSpeedKmh,
      speedKmh: sessionSpeedKmh
    )
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `updateSessionSpeed`
  func updateSessionSpeed(_ speedKmh: Double?) {
    onGeigerQueue { owner in
      owner.sessionSpeedKmh = speedKmh
      owner.refreshSustainedGeigerVolume()
    }
  }

  private func refreshSustainedGeigerVolume() {
    let gain = currentGain()
    if gain == lastSustainedGain { return }
    lastSustainedGain = gain
    for loop in geigerLoops.values where loop.sustained && !loop.ignoreSpeedScale {
      loop.sustainedNode?.node.volume = gain
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `wake`
  func wake() {
    onGeigerQueue { owner in
      owner.latencyTracker.reset()
      owner.startIfNeeded()
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `prepare`
  func prepare(Specs: [String]) {
    onGeigerQueue { owner in
      owner.ensurePackBuffersLoaded(owner.soundPack)
      let pack = effectsPackId(owner.soundPack)
      let prefix = "\(pack)/"
      let packSlots = Set(owner.buffersBySlot.keys.filter { $0.hasPrefix(prefix) }.compactMap { $0.split(separator: "/").last.map(String.init) })
      let slots = packSlots.union(optionalSlotFallback.keys)
      let voice = owner.voicePack()
      owner.backgroundVoiceQueue.async { [weak owner] in
        guard let owner, !owner.isReleased else { return }
        for slot in slots {
          let target = lookupSlot(slot, hasOverride: { MySounds.overrideFile($0) != nil }, packHas: { packSlots.contains($0) })
          if let url = MySounds.overrideFile(target) { _ = owner.myBufferKey(url) }
        }
        for spec in Specs { if let url = mySoundId(spec).flatMap(MySounds.file) { _ = owner.myBufferKey(url) } }
        owner.prewarmCriticalVoice(voice)
      }
    }
  }

  private func idleIfQuietOnQueue() {
    guard idleRequested, !isReleased else { return }
    guard geigerLoops.isEmpty, activeOneShotNodes.isEmpty else { return }
    idleRequested = false
    synthesizer.stopSpeaking(at: .immediate)
    if engine.isRunning { engine.stop() }
    started = false
    audioSessionPool.release(owner: self)
  }

  private func loadBuffers(using standardFormat: AVAudioFormat) {
    let root: URL
    if let assetsDirectory {
      root = assetsDirectory
    } else {
      guard let bundleURL = bundledAssetsURL() else {
        Self.log("AlertAudioPlayer: bundledAssetsURL missing, no sounds will play")
        UnexpectedNativeError.report(operation: "alert_audio_bundle_missing", category: "required_asset_missing", error: CocoaError(.fileNoSuchFile))
        return
      }
      root = bundleURL.appendingPathComponent("alert-packs")
    }
    packsRoot = root
    effectsVoices = effectsPackVoices(root: root)
    ensurePackBuffersLoaded(soundPack, using: standardFormat)
  }

  private func ensurePackBuffersLoaded(_ pack: String, using format: AVAudioFormat? = nil) {
    let id = effectsPackId(pack)
    guard !loadedEffectPacks.contains(id), let root = packsRoot else { return }
    let targetFormat = format ?? standardFormat ?? makeStandardFormat()
    let files = effectsPackSlotFiles(root: root, pack: id)
    if files.isEmpty {
      UnexpectedNativeError.report(operation: "alert_audio_asset_missing", category: "required_asset_missing", error: CocoaError(.fileNoSuchFile))
      return
    }
    for (key, url) in files {
      // intentional-suppression: audio teardown is best effort and asset-open failure is reported
      guard let file = try? AVAudioFile(forReading: url) else {
        Self.log("AlertAudioPlayer: AVAudioFile read failed for \(key)")
        UnexpectedNativeError.report(operation: "alert_audio_asset_open", category: "audio_decode_failed", error: CocoaError(.fileReadCorruptFile))
        continue
      }
      guard let buffer = convertOrReport(file: file, standardFormat: targetFormat) else {
        Self.log("AlertAudioPlayer: convert failed for \(key) src=\(file.processingFormat)")
        continue
      }
      buffersBySlot[key] = buffer
      clipDurationsMs[key] = Int64(Double(buffer.frameLength) / buffer.format.sampleRate * 1000)
    }
    loadedEffectPacks.insert(id)
  }

  internal var loadedEffectsBufferCount: Int {
    if DispatchQueue.getSpecific(key: Self.geigerQueueMarker) == ObjectIdentifier(self) {
      return buffersBySlot.count
    }
    return geigerQueue.sync { buffersBySlot.count }
  }

  internal var pinnedVoiceClipCount: Int { voiceCache.pinnedCount }
  internal var preparedVoiceLineCount: Int { voiceLock.withLock { preparedVoice.count } }
  internal var lazyVoiceClipCount: Int { voiceCache.lazyCount }
  internal func isVoicePackWarm(_ pack: String) -> Bool { voiceCache.isPackWarm(voicePackIds.contains(pack) ? pack : voicePackFallback) }

  private func slotKey(_ slot: String, pack: String? = nil) -> String {
    "\(effectsPackId(pack ?? soundPack))/\(slot)"
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt `slotClip`
  private func clipKey(_ slot: String, my: String? = nil, pack: String? = nil) -> String {
    if let key = my.flatMap(MySounds.file).flatMap(myBufferKey) { return key }
    let packHas = { self.buffersBySlot[self.slotKey($0, pack: pack)] != nil }
    let target = lookupSlot(slot, hasOverride: { MySounds.overrideFile($0) != nil }, packHas: packHas)
    if let key = MySounds.overrideFile(target).flatMap(myBufferKey) { return key }
    return slotKey(lookupSlot(slot, hasOverride: { _ in false }, packHas: packHas), pack: pack)
  }

  private func myBufferKey(_ url: URL) -> String? {
    let key = "my/\(url.lastPathComponent)"
    myBuffersLock.lock()
    defer { myBuffersLock.unlock() }
    if let cachedBuffer = myBuffers[key] { return cachedBuffer == nil ? nil : key }
    // intentional-suppression: an undecodable My sound plays the pack slot instead
    let buffer = (try? AVAudioFile(forReading: url)).flatMap {
      convertOrReport(file: $0, standardFormat: makeStandardFormat())
    }
    myBuffers[key] = .some(buffer)
    return buffer == nil ? nil : key
  }

  private func buffer(_ key: String) -> AVAudioPCMBuffer? {
    guard key.hasPrefix("my/") else { return buffersBySlot[key] }
    myBuffersLock.lock()
    defer { myBuffersLock.unlock() }
    return myBuffers[key] ?? nil
  }

  private func clipDurationMs(_ key: String) -> Int64 {
    guard key.hasPrefix("my/") else { return clipDurationsMs[key] ?? 0 }
    return buffer(key).map { Int64(Double($0.frameLength) / $0.format.sampleRate * 1000) } ?? 0
  }

  private func makeStandardFormat() -> AVAudioFormat {
    if let format = AVAudioFormat(
      standardFormatWithSampleRate: engine.mainMixerNode.outputFormat(forBus: 0).sampleRate,
      channels: 1
    ) { return format }
    return AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1)!
  }

  private func convertOrReport(file: AVAudioFile, standardFormat: AVAudioFormat) -> AVAudioPCMBuffer? {
    do {
      return try convertToStandard(file: file, standardFormat: standardFormat)
    } catch {
      let failure = error as? AudioConversionFailure
      UnexpectedNativeError.report(
        operation: failure?.operation ?? "alert_audio_asset_convert",
        category: "audio_decode_failed",
        error: failure?.underlying ?? error
      )
      return nil
    }
  }

  private func convertToStandard(file: AVAudioFile, standardFormat: AVAudioFormat) throws -> AVAudioPCMBuffer {
    func conversionFailure(_ error: Error = CocoaError(.fileReadCorruptFile)) -> AudioConversionFailure {
      AudioConversionFailure(operation: "alert_audio_asset_convert", underlying: error)
    }
    let srcFormat = file.processingFormat
    guard
      let srcBuffer = AVAudioPCMBuffer(pcmFormat: srcFormat, frameCapacity: AVAudioFrameCount(file.length))
    else { throw conversionFailure() }
    do {
      try file.read(into: srcBuffer)
    } catch {
      throw AudioConversionFailure(operation: "alert_audio_asset_decode", underlying: error)
    }
    if srcFormat == standardFormat { return srcBuffer }
    guard let converter = AVAudioConverter(from: srcFormat, to: standardFormat) else { throw conversionFailure() }
    let ratio = standardFormat.sampleRate / srcFormat.sampleRate
    let outFrameCapacity = AVAudioFrameCount(ceil(Double(srcBuffer.frameLength) * ratio))
    guard let outBuffer = AVAudioPCMBuffer(pcmFormat: standardFormat, frameCapacity: outFrameCapacity) else {
      throw conversionFailure()
    }
    var consumed = false
    let inputBlock: AVAudioConverterInputBlock = { _, outStatus in
      if consumed {
        outStatus.pointee = .endOfStream
        return nil
      }
      consumed = true
      outStatus.pointee = .haveData
      return srcBuffer
    }
    var convertError: NSError?
    let status = converter.convert(to: outBuffer, error: &convertError, withInputFrom: inputBlock)
    if let convertError { throw conversionFailure(convertError) }
    guard status != .error else { throw conversionFailure() }
    return outBuffer
  }

  private func bundledAssetsURL() -> URL? {
    let moduleBundle = Bundle(for: AlertAudioPlayer.self)
    if let url = moduleBundle.url(forResource: "VescapeCoreAssets", withExtension: "bundle") {
      return url
    }
    return nil
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `setSoundSettings`
  func applySoundSettings(_ settings: [String: Any?]) {
    let nextSoundPack = settings["soundPack"] as? String ?? soundPack
    soundPack = nextSoundPack
    voice = settings["voice"] as? String ?? voice
    voiceLevel = settings["voiceLevel"] as? String ?? voiceLevel
    let enabled = settings["speedScaledVolumeEnabled"] as? Bool
    let minPercent = (settings["speedScaledVolumeMinPercent"] as? NSNumber)?.intValue
    let minSpeed = (settings["speedScaledVolumeMinSpeedKmh"] as? NSNumber)?.intValue
    let maxSpeed = (settings["speedScaledVolumeMaxSpeedKmh"] as? NSNumber)?.intValue
    onGeigerQueue { owner in
      owner.ensurePackBuffersLoaded(nextSoundPack)
      if let enabled { owner.speedScaledVolumeEnabled = enabled }
      if let minPercent { owner.speedScaledVolumeMinPercent = minPercent }
      if let minSpeed { owner.speedScaledVolumeMinSpeedKmh = minSpeed }
      if let maxSpeed { owner.speedScaledVolumeMaxSpeedKmh = maxSpeed }
      owner.refreshSustainedGeigerVolume()
    }
    let pack = voicePack()
    backgroundVoiceQueue.async { [weak self] in
      guard let self, !self.isReleased else { return }
      self.prewarmCriticalVoice(pack)
    }
  }

  private func voicePack() -> String {
    voicePackId(voice, effectsVoice: effectsVoices[effectsPackId(soundPack)])
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `boardLinkCue`
  func boardLinkCue(_ cue: BoardLinkCue, playCue: Bool) {
    onBoardLinkCueForTesting?(cue, playCue)
    onGeigerQueue { player in
      switch cue {
      case .on: player.announcements.connected(now: Self.uptimeMs())
      case .off: player.clearAnnouncementsOnQueue()
      case .ready: break
      }
      if playCue { player.enqueueAppCue(cue.appCue, onDone: { _ in }) }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `playAppCue`
  func playAppCue(_ cue: String, onDone: @escaping PlaybackDone = { _ in }) {
    guard appCuePriority(cue) != nil else {
      onDone(.failed)
      return
    }
    onGeigerQueue { $0.enqueueAppCue(cue, onDone: onDone) }
  }

  private func enqueueAppCue(_ cue: String, onDone: @escaping PlaybackDone) {
    guard let priority = appCuePriority(cue) else {
      onDone(.failed)
      return
    }
    announce(priority: priority, onDone: onDone) { [weak self] done in self?.playAppCueNow(cue, done: done) }
  }

  private func playAppCueNow(_ cue: String, done: PlaybackCompletion) {
    guard let slot = appCueSlot(cue) else {
      done.finish(.failed)
      return
    }
    if appCueSpeaks(cue, voiceLevel: voiceLevel), let key = appCueVoiceKey(cue) {
      speakVoiceTracked(VoiceAnnouncement(severity: .info, key: key), slot: slot, requestedAtMs: nowMs(), done: done)
    } else {
      playOnQueue(clipKey(slot), requestedAtMs: nowMs()) { done.finish($0) }
    }
  }

  private final class QueuedAnnouncement {
    let play: (PlaybackCompletion) -> Void
    let onDone: PlaybackDone
    var attempt: PlaybackCompletion?

    init(play: @escaping (PlaybackCompletion) -> Void, onDone: @escaping PlaybackDone) {
      self.play = play
      self.onDone = onDone
    }
  }

  private let announcements = AnnouncementQueue<QueuedAnnouncement>()
  private var pendingPump: Cancellable?

  private static func uptimeMs() -> Int64 { Int64(DispatchTime.now().uptimeNanoseconds / 1_000_000) }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `announce`
  private func announce(
    priority: AnnouncementPriority,
    ttlMs: Int64? = nil,
    onDone: @escaping PlaybackDone,
    play: @escaping (PlaybackCompletion) -> Void
  ) {
    guard !isReleased else {
      onDone(.cancelled)
      return
    }
    announcements.enqueue(QueuedAnnouncement(play: play, onDone: onDone), priority: priority, now: Self.uptimeMs(), ttlMs: ttlMs)
    pumpAnnouncements()
  }

  private func pumpAnnouncements() {
    pendingPump?.cancel()
    pendingPump = nil
    guard !isReleased else { return }
    let now = Self.uptimeMs()
    switch announcements.next(now: now, onDrop: { $0.onDone(.cancelled) }) {
    case .play(let item):
      let attempt = track { [weak self] outcome in
        guard let self, self.announcements.playing === item else { return }
        self.announcements.finished(outcome, now: Self.uptimeMs())?.onDone(outcome)
        self.pumpAnnouncements()
      }
      item.attempt = attempt
      item.play(attempt)
    case .waitUntil(let at):
      pendingPump = scheduler.postDelayed(max(0, at - now)) { [weak self] in
        self?.onGeigerQueue { $0.pumpAnnouncements() }
      }
    case .idle:
      break
    }
  }

  private func stopAnnouncement(_ item: QueuedAnnouncement) {
    guard let attempt = item.attempt else { return }
    guard playback.isSpeech(attempt) else {
      attempt.finish(.completed)
      return
    }
    _ = nextSpeechGeneration()
    synthesizer.stopSpeaking(at: .immediate)
    stopVoiceOnQueue()
    attempt.finish(.cancelled)
  }

  private func clearAnnouncementsOnQueue() {
    pendingPump?.cancel()
    pendingPump = nil
    for item in announcements.clear() {
      stopAnnouncement(item)
      item.onDone(.cancelled)
    }
  }

  private func startCritical(
    _ onDone: @escaping PlaybackDone,
    _ start: @escaping (AlertAudioPlayer, PlaybackCompletion) -> Void
  ) {
    geigerQueue.async { [weak self] in
      guard let self else { return onDone(.cancelled) }
      let done = self.track(self.critical(onDone))
      guard !self.isReleased else {
        done.finish(.cancelled)
        return
      }
      start(self, done)
    }
  }

  private func critical(_ onDone: @escaping PlaybackDone) -> PlaybackDone {
    if let item = announcements.criticalStarted() { stopAnnouncement(item) }
    return { [weak self] outcome in
      if let self {
        self.announcements.criticalEnded(now: Self.uptimeMs())
        self.pumpAnnouncements()
      }
      onDone(outcome)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `track`
  private func track(_ onDone: @escaping PlaybackDone) -> PlaybackCompletion {
    let done = playback.start(onDone)
    scheduler.postDelayed(playbackDoneTimeoutMs) { done.finish(.failed) }
    return done
  }

  func playPackSound(pack: String, slot: String) {
    let requestedAtMs = nowMs()
    onGeigerQueue { owner in
      owner.ensurePackBuffersLoaded(pack)
      owner.playOnQueue(owner.clipKey(slot, pack: pack), requestedAtMs: requestedAtMs, ignoreSpeedScale: true)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `playSingle`
  func playSingle(spec: String, onDone: @escaping PlaybackDone = { _ in }) {
    let requestedAtMs = nowMs()
    startCritical(onDone) { player, done in
      player.playSeverity(parseSlotAlertSound(spec), my: mySoundId(spec), requestedAtMs: requestedAtMs) { done.finish($0) }
    }
  }

  private func playSeverity(
    _ sound: SlotAlertSound,
    my: String? = nil,
    requestedAtMs: Int64? = nil,
    ignoreSpeedScale: Bool = false,
    gainOverride: Float? = nil,
    tier: AudioLatencyTier = .lazy,
    onDone: PlaybackDone? = nil
  ) {
    guard !isReleased else {
      onDone?(.cancelled)
      return
    }
    ensurePackBuffersLoaded(soundPack)
    let key = clipKey(sound.severity.slot, my: my)
    playOnQueue(
      key,
      requestedAtMs: requestedAtMs ?? nowMs(),
      ignoreSpeedScale: ignoreSpeedScale,
      gainOverride: gainOverride,
      kind: .beep,
      tier: tier,
      onDone: sound.count > 1 ? nil : onDone
    )
    guard sound.count > 1 else { return }
    let duration = Double(clipDurationMs(key))
    let interval = duration > alertBeepSpacingMs ? duration + alertBeepSpacingMs : alertBeepSpacingMs
    for index in 1..<sound.count {
      let last = index == sound.count - 1
      scheduler.postDelayed(Int64(interval * Double(index))) { [weak self] in
        self?.onGeigerQueue {
          $0.playOnQueue(key, requestedAtMs: $0.nowMs(), ignoreSpeedScale: ignoreSpeedScale, gainOverride: gainOverride, kind: .beep, tier: tier, onDone: last ? onDone : nil)
        }
      }
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `speakAfterSeverity`
  func speakAfterSeverity(
    _ severity: AlertSeverity,
    text: String,
    ignoreSpeedScale: Bool = false,
    onDone: @escaping PlaybackDone = { _ in }
  ) {
    startCritical(onDone) { player, done in
      player.speakAfterSeverityOnQueue(severity, text: text, ignoreSpeedScale: ignoreSpeedScale, done: done)
    }
  }

  private func speakAfterSeverityOnQueue(
    _ severity: AlertSeverity,
    text: String,
    ignoreSpeedScale: Bool = false,
    done: PlaybackCompletion
  ) {
    pendingSpeech?.cancel()
    playback.claimSpeech(done)
    let generation = nextSpeechGeneration()
    let gain = currentGain(ignoreSpeedScale: ignoreSpeedScale)
    playSeverity(SlotAlertSound(count: 1, severity: severity), ignoreSpeedScale: ignoreSpeedScale, gainOverride: gain)
    let delay = speechDelayMs(clipDurationMs(clipKey(severity.slot)))
    pendingSpeech = scheduler.postDelayed(delay) { [weak self] in
      guard let self, self.isCurrentSpeech(generation) else { return }
      self.speakTracked(text, gain: gain, done: done)
    }
  }

  private var pendingSpeech: Cancellable?
  private var speechGeneration = 0
  private let speechGenerationLock = NSLock()

  private func nextSpeechGeneration() -> Int {
    speechGenerationLock.lock()
    defer { speechGenerationLock.unlock() }
    speechGeneration += 1
    return speechGeneration
  }

  private func isCurrentSpeech(_ generation: Int) -> Bool {
    speechGenerationLock.lock()
    defer { speechGenerationLock.unlock() }
    return speechGeneration == generation
  }

  var presetVoiceEnabled: Bool { voiceLevel != "off" }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `speakVoice`
  func speakVoice(
    _ announcement: VoiceAnnouncement,
    slot: String? = nil,
    ignoreSpeedScale: Bool = false,
    onDone: @escaping PlaybackDone = { _ in }
  ) {
    let requestedAtMs = nowMs()
    startCritical(onDone) { player, done in
      player.speakVoiceTracked(announcement, slot: slot, requestedAtMs: requestedAtMs, ignoreSpeedScale: ignoreSpeedScale, done: done)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertFeedback.kt `speakAdvisory`
  func speakAdvisory(_ announcement: VoiceAnnouncement, onDone: @escaping PlaybackDone = { _ in }) {
    onGeigerQueue { player in
      guard player.presetVoiceEnabled else {
        onDone(.cancelled)
        return
      }
      player.announce(priority: .advisory, onDone: onDone) { [weak player] done in
        guard let player else { return }
        player.speakVoiceTracked(announcement, slot: nil, requestedAtMs: player.nowMs(), done: done)
      }
    }
  }

  private func speakVoiceTracked(
    _ announcement: VoiceAnnouncement,
    slot: String?,
    requestedAtMs: Int64,
    ignoreSpeedScale: Bool = false,
    done: PlaybackCompletion
  ) {
    guard !isReleased else {
      done.finish(.cancelled)
      return
    }
    pendingSpeech?.cancel()
    pendingSpeech = nil
    playback.claimSpeech(done)
    let generation = nextSpeechGeneration()
    let critical = isCriticalVoiceKey(announcement.key)
    let tier: AudioLatencyTier = critical ? .critical : .lazy
    let gain = currentGain(ignoreSpeedScale: ignoreSpeedScale)
    ensurePackBuffersLoaded(soundPack)
    let lead = clipKey(slot ?? announcement.severity.slot)
    let leadEnd = LeadEnd()
    let dueMs = nowMs() + speechDelayMs(clipDurationMs(lead))
    playOnQueue(
      lead,
      requestedAtMs: requestedAtMs,
      ignoreSpeedScale: ignoreSpeedScale,
      gainOverride: gain,
      kind: .beep,
      tier: tier
    ) { outcome in
      if leadEnd.noLine { done.finish(outcome) } else { leadEnd.outcome = outcome }
    }
    let pack = voicePack()
    let level = voiceLevel
    let voiceQueue = critical ? criticalVoiceQueue : backgroundVoiceQueue
    voiceQueue.async { [weak self] in
      guard let self, !self.isReleased else { return }
      let joined = self.joinedVoice(announcement, pack: pack, level: level, critical: critical)
      let readyAtMs = self.nowMs()
      self.onGeigerQueue { owner in
        guard owner.isCurrentSpeech(generation) else { return }
        guard let buffer = joined.buffer else {
          if let outcome = leadEnd.outcome { done.finish(outcome) } else { leadEnd.noLine = true }
          return
        }
        let now = owner.nowMs()
        if !critical, now - dueMs > lazyVoiceStaleCutoffMs {
          owner.latencyTracker.recordStaleVoiceDrop()
          if let outcome = leadEnd.outcome { done.finish(outcome) } else { leadEnd.noLine = true }
          return
        }
        let waitMs = max(0, dueMs - now)
        let playVoiceLine: () -> Void = { [weak owner] in
          guard let owner, !owner.isReleased, owner.isCurrentSpeech(generation) else { return }
          owner.synthesizer.stopSpeaking(at: .immediate)
          owner.stopVoiceOnQueue()
          let actualOverrunMs = max(0, owner.nowMs() - dueMs)
          let prepMs = max(0, readyAtMs - requestedAtMs)
          owner.reportVoiceLatency(
            "voice/\(announcement.key ?? "")",
            tier: tier,
            overrunMs: actualOverrunMs,
            prepMs: prepMs,
            cacheHit: joined.cacheHit
          )
          let idle = owner.idleRequested || !owner.started
          owner.voiceNode = owner.playBufferOnQueue(
            buffer,
            label: "voice/\(announcement.key ?? "")",
            requestedAtMs: owner.nowMs(),
            gain: gain,
            recordLatency: false
          ) { done.finish($0) }
          if owner.voiceNode == nil { done.finish(.failed) }
          if idle { owner.idleRequested = true }
        }
        if waitMs == 0 {
          playVoiceLine()
        } else {
          owner.pendingSpeech = owner.scheduler.postDelayed(waitMs) { [weak owner] in
            owner?.onGeigerQueue { _ in playVoiceLine() }
          }
        }
      }
    }
  }

  private func stopVoiceOnQueue() {
    if let voiceNode { returnNode(voiceNode) }
    voiceNode = nil
  }

  private func voiceManifest(_ pack: String) -> VoicePackManifest? {
    voiceLock.lock()
    defer { voiceLock.unlock() }
    if let cached = voiceManifests[pack] { return cached }
    guard let root = packsRoot, let manifest = voicePackManifest(root: root, pack: pack) else { return nil }
    voiceManifests[pack] = manifest
    return manifest
  }

  private func decodeVoiceFile(_ url: URL) throws -> AVAudioPCMBuffer {
    let decoded = try convertToStandard(file: openVoiceFile(url), standardFormat: standardFormat ?? makeStandardFormat())
    guard let samples = decoded.floatChannelData?[0] else { throw CocoaError(.fileReadCorruptFile) }
    let frames = Int(decoded.frameLength)
    let skip = leadingSilenceFrames(
      UnsafeBufferPointer(start: samples, count: frames),
      maxFrames: Int(voicePrimingMaxSeconds * decoded.format.sampleRate)
    )
    guard let trimmed = AVAudioPCMBuffer(pcmFormat: decoded.format, frameCapacity: AVAudioFrameCount(frames - skip)),
      let target = trimmed.floatChannelData?[0]
    else { throw CocoaError(.fileReadCorruptFile) }
    target.update(from: samples + skip, count: frames - skip)
    trimmed.frameLength = AVAudioFrameCount(frames - skip)
    return trimmed
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoicePacks.kt `retryOnceOnCodecFailure`
  /// @platform-diff iOS retries any failure, because its read errors do not separate a transient codec failure from a bad file; Android retries only codec failures.
  private func retryVoiceDecodeOnce(_ url: URL) throws -> AVAudioPCMBuffer {
    do {
      return try decodeVoiceFile(url)
    } catch {
      Self.log("AlertAudioPlayer: voice clip decode failed, retrying: \(error)")
      return try decodeVoiceFile(url)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoicePacks.kt `decode`
  private func voiceClip(
    _ pack: String,
    _ file: String,
    critical: Bool,
    purpose: VoiceDecodePurpose
  ) -> (buffer: AVAudioPCMBuffer?, cacheHit: Bool) {
    let key = "\(pack)/\(file)"
    switch voiceCache.get(key, critical: critical) {
    case .hit(let cached): return (cached, true)
    case .negativeCached: return (nil, true)
    case .miss: break
    }
    guard let url = packsRoot?.appendingPathComponent("voice-\(pack)/\(file)") else { return (nil, false) }
    do {
      let clip = try retryVoiceDecodeOnce(url)
      let bytes = Int(clip.frameLength) * Int(clip.format.streamDescription.pointee.mBytesPerFrame)
      voiceCache.put(key, value: clip, bytes: bytes, critical: critical)
      return (clip, false)
    } catch {
      voiceCache.recordFailure(key)
      reportVoiceFailure(purpose, (error as? AudioConversionFailure)?.underlying ?? error)
      return (nil, false)
    }
  }

  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/VoicePacks.kt `prewarmCritical`
  private func prewarmCriticalVoice(_ pack: String) {
    let id = voicePackIds.contains(pack) ? pack : voicePackFallback
    guard voiceCache.tryBeginPrewarm(id) else { return }
    var allDecoded = false
    defer { voiceCache.finishPrewarm(id, allDecoded: allDecoded) }
    guard let manifest = voiceManifest(id) else { return }
    var failedCount = 0
    for file in manifest.criticalFiles() {
      if isReleased { return }
      if voiceClip(id, file, critical: true, purpose: .prewarm).buffer == nil { failedCount += 1 }
    }
    allDecoded = failedCount == 0
  }

  private func joinedVoice(
    _ spoken: VoiceAnnouncement,
    pack: String,
    level: String,
    critical: Bool
  ) -> (buffer: AVAudioPCMBuffer?, cacheHit: Bool) {
    var announcement = spoken
    announcement.wording = VoiceWording(level: level)
    let id = voicePackIds.contains(pack) ? pack : voicePackFallback
    guard let manifest = voiceManifest(id), let files = voicePicker.clips(manifest, announcement) else {
      return (nil, false)
    }
    let slot = "\(id)/\(announcement.key ?? "").\(announcement.severity.rawValue).\(announcement.wording.rawValue)"
    voiceLock.lock()
    let prepared = preparedVoice.removeValue(forKey: slot)
    voiceLock.unlock()
    let result: (buffer: AVAudioPCMBuffer?, cacheHit: Bool)
    if let prepared, prepared.files == files {
      result = (prepared.buffer, true)
    } else {
      result = concatVoice(id, files, critical: critical)
    }
    backgroundVoiceQueue.async { [weak self] in
      guard let self, !self.isReleased, let next = self.voicePicker.next(manifest, announcement),
        next.allSatisfy({ self.voiceClip(id, $0, critical: critical, purpose: .prewarm).buffer != nil }),
        let joined = self.concatVoice(id, next, critical: critical).buffer
      else { return }
      self.voiceLock.lock()
      self.preparedVoice[slot] = (next, joined)
      self.voiceLock.unlock()
    }
    return result
  }

  private func concatVoice(_ pack: String, _ files: [String], critical: Bool) -> (buffer: AVAudioPCMBuffer?, cacheHit: Bool) {
    var allCacheHits = true
    var clips: [AVAudioPCMBuffer] = []
    for file in files {
      let (clip, hit) = voiceClip(pack, file, critical: critical, purpose: .playback)
      if !hit { allCacheHits = false }
      if let clip { clips.append(clip) }
    }
    guard let format = clips.first?.format else { return (nil, allCacheHits) }
    let total = clips.reduce(0) { $0 + $1.frameLength }
    guard total > 0, let joined = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: total),
      let target = joined.floatChannelData?[0]
    else { return (nil, allCacheHits) }
    var offset = 0
    for clip in clips {
      guard let source = clip.floatChannelData?[0] else { continue }
      (target + offset).update(from: source, count: Int(clip.frameLength))
      offset += Int(clip.frameLength)
    }
    joined.frameLength = AVAudioFrameCount(offset)
    return (joined, allCacheHits)
  }

  func preview(spec: String, distanceUnit: String = "km", temperatureUnit: String = "celsius") {
    guard !isReleased else { return }
    Self.log("AlertAudioPlayer.preview: \(spec)")
    if let sound = parseVoiceAlertSound(spec) {
      speakVoice(
        voiceAnnouncement(sound, controlId: nil, reading: nil, percentAvailable: true, distanceUnit: distanceUnit, temperatureUnit: temperatureUnit),
        ignoreSpeedScale: true
      )
      return
    }
    if let tts = parseTtsAlertSound(spec) {
      let text = renderAlertMessageTemplate(
        tts.text,
        alert: ttsSampleAlert(spec: spec),
        batteryPercent: 42.0,
        distanceUnit: distanceUnit,
        temperatureUnit: temperatureUnit
      )
      Self.log("AlertAudioPlayer.preview TTS text='\(text)'")
      if !text.isEmpty { speakAfterSeverity(tts.severity, text: text, ignoreSpeedScale: true) }
      return
    }
    let key = clipKey(previewSlot(spec), my: mySoundId(spec))
    Self.log("AlertAudioPlayer.preview resolved=\(key)")
    play(key, ignoreSpeedScale: true)
  }

  func updateGeiger(ruleId: String, spec: String, rangeDepth: Double, ignoreSpeedScale: Bool = false) {
    guard !isReleased else { return }
    let requestedAtMs = nowMs()
    geigerQueue.async { [weak self] in
      guard let self, !self.isReleased else { return }
      self.updateGeigerSync(
        ruleId: ruleId,
        spec: spec,
        rangeDepth: rangeDepth,
        ignoreSpeedScale: ignoreSpeedScale,
        requestedAtMs: requestedAtMs
      )
    }
  }

  private func updateGeigerSync(
    ruleId: String,
    spec: String,
    rangeDepth: Double,
    ignoreSpeedScale: Bool,
    requestedAtMs: Int64
  ) {
    ensurePackBuffersLoaded(soundPack)
    startIfNeeded(clearIdleRequest: true)
    let depth = min(max(rangeDepth, 0.0), 1.0)
    let tickSlot = geigerSlot(spec)
    let tickKey = clipKey(tickSlot, my: mySoundId(spec))
    let existing = geigerLoops[ruleId]

    if depth >= 1.0 {
      existing?.workItem?.cancel()
      if existing?.sustained == true && existing?.sustainedPlaying == true && existing?.sustainedKey == tickKey && existing?.ignoreSpeedScale == ignoreSpeedScale {
        return
      }
      stopSustained(ruleId: ruleId)
      let loop = GeigerLoop(spec: spec, rangeDepth: depth, sustained: true, ignoreSpeedScale: ignoreSpeedScale)
      geigerLoops[ruleId] = loop
      scheduleSustainedLoop(loop: loop, ruleId: ruleId, clipKey: tickKey, requestedAtMs: requestedAtMs)
      return
    }

    if existing?.sustained == true {
      stopSustained(ruleId: ruleId)
    }
    if let existing, !existing.sustained, existing.spec == spec, existing.ignoreSpeedScale == ignoreSpeedScale {
      existing.rangeDepth = depth
      return
    }
    existing?.workItem?.cancel()
    let loop = GeigerLoop(spec: spec, rangeDepth: depth, sustained: false, ignoreSpeedScale: ignoreSpeedScale)
    geigerLoops[ruleId] = loop
    playOnQueue(tickKey, requestedAtMs: requestedAtMs, ignoreSpeedScale: ignoreSpeedScale, kind: .tick, tier: .critical)
    let interval = geigerIntervalMs(rangeDepth: loop.rangeDepth)
    scheduleGeigerTick(loop: loop, ruleId: ruleId, slot: tickSlot, delayMs: interval)
  }

  func stopGeiger(ruleId: String) {
    geigerQueue.async { [weak self] in
      guard let self else { return }
      if let loop = self.geigerLoops.removeValue(forKey: ruleId) {
        loop.workItem?.cancel()
        if loop.sustained { self.stopSustainedPlaybackForLoop(loop) }
      }
      self.idleIfQuietOnQueue()
    }
  }

  internal func activeGeigerStateForTesting() -> [String: Bool] {
    geigerQueue.sync { geigerLoops.mapValues { $0.sustained } }
  }

  internal var isEngineRunningForTesting: Bool {
    geigerQueue.sync { engine.isRunning }
  }

  private func scheduleGeigerTick(loop: GeigerLoop, ruleId: String, slot: String, delayMs: Int) {
    loop.workItem = scheduler.postDelayed(Int64(delayMs)) { [weak self] in
      self?.onGeigerQueue { owner in
        guard let existing = owner.geigerLoops[ruleId], existing === loop, !existing.sustained else { return }
        owner.playOnQueue(
          owner.clipKey(slot, my: mySoundId(loop.spec)),
          requestedAtMs: owner.nowMs(),
          ignoreSpeedScale: loop.ignoreSpeedScale,
          kind: .tick,
          tier: .lazy,
          clearIdleRequest: false
        )
        let interval = owner.geigerIntervalMs(rangeDepth: loop.rangeDepth)
        owner.scheduleGeigerTick(loop: loop, ruleId: ruleId, slot: slot, delayMs: interval)
      }
    }
  }

  private func scheduleSustainedLoop(loop: GeigerLoop, ruleId: String, clipKey: String, requestedAtMs: Int64) {
    let token = UUID()
    loop.sustainToken = token
    loop.sustainedKey = clipKey
    scheduleSustainedBuffer(
      loop: loop,
      ruleId: ruleId,
      clipKey: clipKey,
      token: token,
      requestedAtMs: requestedAtMs,
      clearIdleRequest: true
    )
  }

  private func scheduleSustainedBuffer(
    loop: GeigerLoop,
    ruleId: String,
    clipKey: String,
    token: UUID,
    requestedAtMs: Int64? = nil,
    clearIdleRequest: Bool
  ) {
    guard let buffer = buffer(clipKey) else { return }
    startIfNeeded(clearIdleRequest: clearIdleRequest)
    let leased = loop.sustainedNode ?? leaseNode(format: buffer.format)
    let node = leased.node
    let gain = currentGain(ignoreSpeedScale: loop.ignoreSpeedScale)
    if !loop.ignoreSpeedScale { lastSustainedGain = gain }
    node.volume = gain
    loop.sustainedNode = leased
    loop.sustainedPlaying = true
    node.scheduleBuffer(buffer, at: nil, options: [], completionHandler: { [weak self] in
      self?.geigerQueue.async {
        guard let self else { return }
        guard
          let current = self.geigerLoops[ruleId],
          current === loop, current.sustainToken == token
        else {
          self.returnNode(leased)
          return
        }
        self.scheduleSustainedBuffer(loop: loop, ruleId: ruleId, clipKey: clipKey, token: token, clearIdleRequest: false)
      }
    })
    node.play()
    if let requestedAtMs {
      reportLatency(clipKey, requestedAtMs: requestedAtMs, kind: .tick, tier: .critical)
    }
  }

  private func stopSustained(ruleId: String) {
    if let loop = geigerLoops[ruleId] {
      stopSustainedPlaybackForLoop(loop)
    }
  }

  private func stopSustainedPlaybackForLoop(_ loop: GeigerLoop) {
    loop.sustainToken = nil
    loop.sustainedPlaying = false
    if let leased = loop.sustainedNode {
      returnNode(leased)
      loop.sustainedNode = nil
    }
  }

  private func geigerIntervalMs(rangeDepth: Double) -> Int {
    let clipped = min(max(rangeDepth, 0.0), 1.0)
    return Int(max(60, min(800, 800 - Int(740 * clipped))))
  }

  private func speakTracked(_ text: String, gain: Float, done: PlaybackCompletion) {
    guard !isReleased else {
      done.finish(.cancelled)
      return
    }
    let reactivate = { [self] in
      idleRequested = false
      stopVoiceOnQueue()
      // intentional-suppression: a refused activation degrades to silence, never a crash
      try? audioSessionPool.acquire(owner: self)
    }
    if DispatchQueue.getSpecific(key: Self.geigerQueueMarker) == ObjectIdentifier(self) {
      reactivate()
    } else {
      geigerQueue.sync(execute: reactivate)
    }
    let utterance = AVSpeechUtterance(string: text)
    utterance.voice = AVSpeechSynthesisVoice(language: "en-US")
    utterance.preUtteranceDelay = 0
    utterance.volume = max(0, min(1, gain))
    speechCompletions.register(utterance, done)
    synthesizer.stopSpeaking(at: .immediate)
    synthesizer.speak(utterance)
  }

  func vibrate(rangeDepth: Double?) {
    guard !isReleased else { return }
    #if canImport(UIKit)
    if let rangeDepth {
      let intensity = min(max(rangeDepth, 0.0), 1.0)
      let generator = UIImpactFeedbackGenerator(style: intensity > 0.7 ? .heavy : .medium)
      generator.impactOccurred(intensity: 0.5 + CGFloat(0.5 * intensity))
      return
    }
    let notification = UINotificationFeedbackGenerator()
    notification.notificationOccurred(.warning)
    #endif
  }

  func release() {
    guard markReleased() else { return }
    playback.cancelAll()
    speechCompletions.clear()
    synthesizer.stopSpeaking(at: .immediate)
    if DispatchQueue.getSpecific(key: Self.geigerQueueMarker) == ObjectIdentifier(self) {
      releaseOnQueue()
    } else {
      geigerQueue.sync { releaseOnQueue() }
    }
    audioSessionPool.release(owner: self)
  }

  private func releaseOnQueue() {
    flushLatencySummaryOnQueue()
    clearAnnouncementsOnQueue()
    for loop in geigerLoops.values {
      loop.workItem?.cancel()
      stopSustainedPlaybackForLoop(loop)
    }
    geigerLoops.removeAll(keepingCapacity: true)
    for (node, _) in attachedNodes.values {
      node.stop()
      detachPlayerNode(node)
    }
    attachedNodes.removeAll()
    idleNodes.removeAll()
    nodeLeases.removeAll()
    voiceNode = nil
    activeOneShotNodes.removeAll(keepingCapacity: true)
    if engine.isRunning { engine.stop() }
    started = false
    buffersBySlot.removeAll(keepingCapacity: true)
    loadedEffectPacks.removeAll(keepingCapacity: true)
  }

  private func play(
    _ clipKey: String,
    ignoreSpeedScale: Bool = false,
    gainOverride: Float? = nil,
    kind: AudioLatencyKind = .beep,
    tier: AudioLatencyTier = .lazy,
    onDone: PlaybackDone? = nil
  ) {
    guard !isReleased else {
      onDone?(.cancelled)
      return
    }
    let requestedAtMs = nowMs()
    geigerQueue.async { [weak self] in
      self?.playOnQueue(
        clipKey,
        requestedAtMs: requestedAtMs,
        ignoreSpeedScale: ignoreSpeedScale,
        gainOverride: gainOverride,
        kind: kind,
        tier: tier,
        onDone: onDone
      )
    }
  }

  private func playOnQueue(
    _ clipKey: String,
    requestedAtMs: Int64,
    ignoreSpeedScale: Bool = false,
    gainOverride: Float? = nil,
    kind: AudioLatencyKind = .beep,
    tier: AudioLatencyTier = .lazy,
    clearIdleRequest: Bool = true,
    onDone: PlaybackDone? = nil
  ) {
    guard !isReleased else {
      onDone?(.cancelled)
      return
    }
    guard let buffer = buffer(clipKey) else {
      Self.log("AlertAudioPlayer.play: NO BUFFER for \(clipKey)")
      onDone?(.failed)
      return
    }
    playBufferOnQueue(
      buffer,
      label: clipKey,
      requestedAtMs: requestedAtMs,
      gain: gainOverride ?? currentGain(ignoreSpeedScale: ignoreSpeedScale),
      kind: kind,
      tier: tier,
      recordLatency: true,
      clearIdleRequest: clearIdleRequest,
      onDone: onDone
    )
  }

  @discardableResult
  private func playBufferOnQueue(
    _ buffer: AVAudioPCMBuffer,
    label: String,
    requestedAtMs: Int64,
    gain: Float? = nil,
    kind: AudioLatencyKind = .beep,
    tier: AudioLatencyTier = .lazy,
    recordLatency: Bool = true,
    clearIdleRequest: Bool = true,
    onDone: PlaybackDone? = nil
  ) -> LeasedNode? {
    guard !isReleased else {
      onDone?(.cancelled)
      return nil
    }
    startIfNeeded(clearIdleRequest: clearIdleRequest)
    let leased = leaseNode(format: buffer.format)
    let node = leased.node
    node.volume = max(0, min(1, gain ?? currentGain()))
    activeOneShotNodes.append(node)
    node.scheduleBuffer(buffer, at: nil, options: [], completionHandler: { [weak self] in
      guard let self else { return }
      self.geigerQueue.async {
        self.returnNode(leased)
        self.idleIfQuietOnQueue()
        onDone?(.completed)
      }
    })
    node.play()
    if recordLatency {
      reportLatency(label, requestedAtMs: requestedAtMs, kind: kind, tier: tier)
    }
    return leased
  }

  private func reportLatency(
    _ sound: String,
    requestedAtMs: Int64,
    kind: AudioLatencyKind,
    tier: AudioLatencyTier
  ) {
    let latencyMs = max(0, nowMs() - requestedAtMs)
    let route = detectAudioRoute()
    let outputLatencyMs = currentAudioOutputLatencyMs()
    guard let outlier = latencyTracker.recordPlay(
      sound: sound,
      kind: kind,
      tier: tier,
      latencyMs: latencyMs,
      path: "ready",
      audioRoute: route,
      outputLatencyMs: outputLatencyMs,
      cacheHit: true
    ) else { return }
    onDiagnostic("alert_audio_latency", outlier.diagnosticProps)
    if reportToSentry { reportCriticalAlertAudioOutlierToSentry(outlier) }
  }

  private func reportVoiceLatency(
    _ sound: String,
    tier: AudioLatencyTier,
    overrunMs: Int64,
    prepMs: Int64,
    cacheHit: Bool
  ) {
    let route = detectAudioRoute()
    let outputLatencyMs = currentAudioOutputLatencyMs()
    guard let outlier = latencyTracker.recordVoiceOverrun(
      sound: sound,
      tier: tier,
      overrunMs: overrunMs,
      prepMs: prepMs,
      audioRoute: route,
      outputLatencyMs: outputLatencyMs,
      cacheHit: cacheHit
    ) else { return }
    onDiagnostic("alert_audio_latency", outlier.diagnosticProps)
    if reportToSentry { reportCriticalAlertAudioOutlierToSentry(outlier) }
  }

  private func flushLatencySummaryOnQueue() {
    guard let summary = latencyTracker.snapshotAndReset(
      audioRoute: detectAudioRoute(),
      outputLatencyMs: currentAudioOutputLatencyMs()
    ) else { return }
    onDiagnostic("alert_audio_latency_summary", summary.toDiagnosticMap())
    if reportToSentry { reportAlertAudioLatencySummaryToSentry(summary) }
  }

  private func leaseNode(format: AVAudioFormat) -> LeasedNode {
    let node: AVAudioPlayerNode
    if let index = idleNodes.firstIndex(where: { attachedNodes[ObjectIdentifier($0)]?.format == format }) {
      node = idleNodes.remove(at: index)
    } else {
      node = AVAudioPlayerNode()
      engine.attach(node)
      engine.connect(node, to: engine.mainMixerNode, format: format)
      attachedNodes[ObjectIdentifier(node)] = (node, format)
    }
    let lease = UUID()
    nodeLeases[ObjectIdentifier(node)] = lease
    return LeasedNode(node: node, lease: lease)
  }

  private func returnNode(_ leased: LeasedNode) {
    let id = ObjectIdentifier(leased.node)
    guard nodeLeases[id] == leased.lease else { return }
    nodeLeases[id] = nil
    activeOneShotNodes.removeAll { $0 === leased.node }
    guard leased.node.engine != nil else {
      attachedNodes[id] = nil
      return
    }
    leased.node.stop()
    if idleNodes.count < Self.idleNodeLimit {
      idleNodes.append(leased.node)
    } else {
      detachPlayerNode(leased.node)
      attachedNodes[id] = nil
    }
  }

  private func detachPlayerNode(_ node: AVAudioPlayerNode) {
    guard node.engine != nil else {
      Self.log("AlertAudioPlayer.detachPlayerNode: already detached, skipping")
      return
    }
    engine.disconnectNodeOutput(node)
    engine.detach(node)
  }
}

private final class LeadEnd {
  var outcome: PlaybackOutcome?
  var noLine = false
}

/// @platform-diff Android finishes utterances from `UtteranceProgressListener` by utterance id.
private final class SpeechCompletions: NSObject, AVSpeechSynthesizerDelegate {
  private var byUtterance: [ObjectIdentifier: PlaybackCompletion] = [:]
  private let lock = NSLock()

  func register(_ utterance: AVSpeechUtterance, _ done: PlaybackCompletion) {
    lock.lock()
    byUtterance[ObjectIdentifier(utterance)] = done
    lock.unlock()
  }

  func clear() {
    lock.lock()
    byUtterance.removeAll()
    lock.unlock()
  }

  private func end(_ utterance: AVSpeechUtterance, _ outcome: PlaybackOutcome) {
    lock.lock()
    let done = byUtterance.removeValue(forKey: ObjectIdentifier(utterance))
    lock.unlock()
    done?.finish(outcome)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    end(utterance, .completed)
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    end(utterance, .cancelled)
  }
}
