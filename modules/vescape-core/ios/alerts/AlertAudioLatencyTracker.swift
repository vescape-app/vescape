import AVFoundation
import Foundation
#if canImport(Sentry)
import Sentry
#endif

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `ALERT_AUDIO_LATENCY_REPORT_MS`
internal let alertAudioLatencyReportMs: Int64 = 150

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `CRITICAL_ALERT_AUDIO_LATENCY_REPORT_MS`
internal let criticalAlertAudioLatencyReportMs: Int64 = 100

private let maxLatencySamplesPerBucket = 512

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `AudioLatencyTier`
internal enum AudioLatencyTier: String {
  case critical
  case lazy
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `AudioLatencyKind`
internal enum AudioLatencyKind: String {
  case tick
  case beep
  case voice
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `LatencyBucketSummary`
internal struct LatencyBucketSummary: Equatable {
  let count: Int
  let p50Ms: Int64
  let p95Ms: Int64
  let maxMs: Int64
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `AudioLatencyOutlier`
internal struct AudioLatencyOutlier {
  let diagnosticProps: [String: Any?]
  let reportCriticalToSentry: Bool
  let kind: AudioLatencyKind
  let latencyMs: Int64
  let audioRoute: String
  let sound: String
  let cacheHit: Bool?
  let outputLatencyMs: Int64?
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `SessionLatencySummary`
internal struct SessionLatencySummary: Equatable {
  let criticalTick: LatencyBucketSummary?
  let criticalBeep: LatencyBucketSummary?
  let criticalVoiceOverrun: LatencyBucketSummary?
  let criticalVoicePrep: LatencyBucketSummary?
  let lazyVoiceOverrun: LatencyBucketSummary?
  let staleDrops: Int
  let criticalCacheHits: Int
  let criticalColdDecodes: Int
  let audioRoute: String
  let outputLatencyMs: Int64?

  var hasCriticalSamples: Bool {
    criticalTick != nil || criticalBeep != nil || criticalVoiceOverrun != nil
  }

  var hasAnySamples: Bool {
    hasCriticalSamples || lazyVoiceOverrun != nil || staleDrops > 0
  }

  func toDiagnosticMap() -> [String: Any?] {
    var map: [String: Any?] = [
      "audio_route": audioRoute,
      "stale_drops": staleDrops,
      "critical_cache_hits": criticalCacheHits,
      "critical_cold_decodes": criticalColdDecodes,
    ]
    if let outputLatencyMs { map["output_latency_ms"] = outputLatencyMs }
    if let criticalTick {
      map["critical_tick_count"] = criticalTick.count
      map["critical_tick_p50_ms"] = criticalTick.p50Ms
      map["critical_tick_p95_ms"] = criticalTick.p95Ms
      map["critical_tick_max_ms"] = criticalTick.maxMs
    }
    if let criticalBeep {
      map["critical_beep_count"] = criticalBeep.count
      map["critical_beep_p50_ms"] = criticalBeep.p50Ms
      map["critical_beep_p95_ms"] = criticalBeep.p95Ms
      map["critical_beep_max_ms"] = criticalBeep.maxMs
    }
    if let criticalVoiceOverrun {
      map["critical_voice_overrun_count"] = criticalVoiceOverrun.count
      map["critical_voice_overrun_p50_ms"] = criticalVoiceOverrun.p50Ms
      map["critical_voice_overrun_p95_ms"] = criticalVoiceOverrun.p95Ms
      map["critical_voice_overrun_max_ms"] = criticalVoiceOverrun.maxMs
    }
    if let criticalVoicePrep {
      map["critical_voice_prep_p50_ms"] = criticalVoicePrep.p50Ms
      map["critical_voice_prep_p95_ms"] = criticalVoicePrep.p95Ms
      map["critical_voice_prep_max_ms"] = criticalVoicePrep.maxMs
    }
    if let lazyVoiceOverrun {
      map["lazy_voice_overrun_count"] = lazyVoiceOverrun.count
      map["lazy_voice_overrun_p50_ms"] = lazyVoiceOverrun.p50Ms
      map["lazy_voice_overrun_p95_ms"] = lazyVoiceOverrun.p95Ms
      map["lazy_voice_overrun_max_ms"] = lazyVoiceOverrun.maxMs
    }
    return map
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `AlertAudioLatencyTracker`
internal final class AlertAudioLatencyTracker {
  private let lock = NSLock()
  private var criticalTickSamples: [Int64] = []
  private var criticalBeepSamples: [Int64] = []
  private var criticalVoiceOverrunSamples: [Int64] = []
  private var criticalVoicePrepSamples: [Int64] = []
  private var lazyVoiceOverrunSamples: [Int64] = []
  private var lateReported: Set<String> = []
  private var sentryLateKinds: Set<AudioLatencyKind> = []
  private var staleDrops = 0
  private var criticalCacheHits = 0
  private var criticalColdDecodes = 0

  func reset() {
    lock.lock()
    defer { lock.unlock() }
    resetLocked()
  }

  private func resetLocked() {
    criticalTickSamples.removeAll()
    criticalBeepSamples.removeAll()
    criticalVoiceOverrunSamples.removeAll()
    criticalVoicePrepSamples.removeAll()
    lazyVoiceOverrunSamples.removeAll()
    lateReported.removeAll()
    sentryLateKinds.removeAll()
    staleDrops = 0
    criticalCacheHits = 0
    criticalColdDecodes = 0
  }

  func recordPlay(
    sound: String,
    kind: AudioLatencyKind,
    tier: AudioLatencyTier,
    latencyMs: Int64,
    path: String,
    audioRoute: String,
    outputLatencyMs: Int64? = nil,
    cacheHit: Bool? = nil
  ) -> AudioLatencyOutlier? {
    lock.lock()
    defer { lock.unlock() }
    let clampedMs = max(0, latencyMs)
    if tier == .critical {
      switch kind {
      case .tick: appendBounded(&criticalTickSamples, clampedMs)
      case .beep: appendBounded(&criticalBeepSamples, clampedMs)
      case .voice: appendBounded(&criticalVoiceOverrunSamples, clampedMs)
      }
    }
    let thresholdMs = tier == .critical ? criticalAlertAudioLatencyReportMs : alertAudioLatencyReportMs
    guard clampedMs >= thresholdMs else { return nil }
    let dedupeKey = "\(kind.rawValue):\(sound)"
    guard lateReported.insert(dedupeKey).inserted else { return nil }
    let reportToSentry = tier == .critical && sentryLateKinds.insert(kind).inserted
    var props: [String: Any?] = [
      "sound": sound,
      "kind": kind.rawValue,
      "tier": tier.rawValue,
      "latency_ms": clampedMs,
      "path": path,
      "audio_route": audioRoute,
    ]
    if let cacheHit { props["cache_hit"] = cacheHit }
    if let outputLatencyMs { props["output_latency_ms"] = outputLatencyMs }
    return AudioLatencyOutlier(
      diagnosticProps: props,
      reportCriticalToSentry: reportToSentry,
      kind: kind,
      latencyMs: clampedMs,
      audioRoute: audioRoute,
      sound: sound,
      cacheHit: cacheHit,
      outputLatencyMs: outputLatencyMs
    )
  }

  func recordVoiceOverrun(
    sound: String,
    tier: AudioLatencyTier,
    overrunMs: Int64,
    prepMs: Int64,
    audioRoute: String,
    outputLatencyMs: Int64? = nil,
    cacheHit: Bool
  ) -> AudioLatencyOutlier? {
    lock.lock()
    defer { lock.unlock() }
    let clampedOverrunMs = max(0, overrunMs)
    let clampedPrepMs = max(0, prepMs)
    if tier == .critical {
      appendBounded(&criticalVoiceOverrunSamples, clampedOverrunMs)
      appendBounded(&criticalVoicePrepSamples, clampedPrepMs)
      if cacheHit { criticalCacheHits += 1 } else { criticalColdDecodes += 1 }
    } else {
      appendBounded(&lazyVoiceOverrunSamples, clampedOverrunMs)
    }
    let thresholdMs = tier == .critical ? criticalAlertAudioLatencyReportMs : alertAudioLatencyReportMs
    guard clampedOverrunMs >= thresholdMs else { return nil }
    let dedupeKey = "voice:\(sound)"
    guard lateReported.insert(dedupeKey).inserted else { return nil }
    let reportToSentry = tier == .critical && sentryLateKinds.insert(.voice).inserted
    var props: [String: Any?] = [
      "sound": sound,
      "kind": AudioLatencyKind.voice.rawValue,
      "tier": tier.rawValue,
      "latency_ms": clampedOverrunMs,
      "prep_ms": clampedPrepMs,
      "path": cacheHit ? "cache" : "decode",
      "cache_hit": cacheHit,
      "audio_route": audioRoute,
    ]
    if let outputLatencyMs { props["output_latency_ms"] = outputLatencyMs }
    return AudioLatencyOutlier(
      diagnosticProps: props,
      reportCriticalToSentry: reportToSentry,
      kind: .voice,
      latencyMs: clampedOverrunMs,
      audioRoute: audioRoute,
      sound: sound,
      cacheHit: cacheHit,
      outputLatencyMs: outputLatencyMs
    )
  }

  func recordStaleVoiceDrop() {
    lock.lock()
    defer { lock.unlock() }
    staleDrops += 1
  }

  func snapshotAndReset(audioRoute: String, outputLatencyMs: Int64?) -> SessionLatencySummary? {
    lock.lock()
    defer { lock.unlock() }
    let summary = SessionLatencySummary(
      criticalTick: summarize(criticalTickSamples),
      criticalBeep: summarize(criticalBeepSamples),
      criticalVoiceOverrun: summarize(criticalVoiceOverrunSamples),
      criticalVoicePrep: summarize(criticalVoicePrepSamples),
      lazyVoiceOverrun: summarize(lazyVoiceOverrunSamples),
      staleDrops: staleDrops,
      criticalCacheHits: criticalCacheHits,
      criticalColdDecodes: criticalColdDecodes,
      audioRoute: audioRoute,
      outputLatencyMs: outputLatencyMs
    )
    resetLocked()
    return summary.hasAnySamples ? summary : nil
  }

  private func appendBounded(_ list: inout [Int64], _ value: Int64) {
    if list.count >= maxLatencySamplesPerBucket { list.removeFirst() }
    list.append(value)
  }

  private func summarize(_ samples: [Int64]) -> LatencyBucketSummary? {
    guard !samples.isEmpty else { return nil }
    let sorted = samples.sorted()
    return LatencyBucketSummary(
      count: sorted.count,
      p50Ms: percentile(sorted, p: 50),
      p95Ms: percentile(sorted, p: 95),
      maxMs: sorted[sorted.count - 1]
    )
  }

  private func percentile(_ sorted: [Int64], p: Int) -> Int64 {
    let index = min(max(((p * sorted.count) + 99) / 100 - 1, 0), sorted.count - 1)
    return sorted[index]
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `detectAudioRoute`
internal func detectAudioRoute() -> String {
  #if os(iOS)
  let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
  if outputs.contains(where: { $0.portType == .bluetoothLE }) { return "bt_le" }
  if outputs.contains(where: { $0.portType == .bluetoothA2DP }) { return "bt_a2dp" }
  if outputs.contains(where: { $0.portType == .bluetoothHFP }) { return "bt_sco" }
  if outputs.contains(where: { $0.portType == .headphones || $0.portType == .usbAudio }) { return "wired" }
  if outputs.contains(where: { $0.portType == .builtInSpeaker || $0.portType == .builtInReceiver }) { return "speaker" }
  return "other"
  #else
  return "other"
  #endif
}

internal func currentAudioOutputLatencyMs() -> Int64? {
  #if os(iOS)
  let session = AVAudioSession.sharedInstance()
  let seconds = session.outputLatency + session.ioBufferDuration
  guard seconds.isFinite, seconds >= 0 else { return nil }
  return Int64((seconds * 1000.0).rounded())
  #else
  return nil
  #endif
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `reportAlertAudioLatencySummaryToSentry`
internal func reportAlertAudioLatencySummaryToSentry(_ summary: SessionLatencySummary) {
  #if canImport(Sentry)
  let props = summary.toDiagnosticMap()
  let crumb = Breadcrumb(level: .info, category: "alert.audio")
  crumb.message = "Alert audio latency summary"
  var data: [String: Any] = [:]
  for (k, v) in props { if let v { data[k] = v } }
  crumb.data = data
  SentrySDK.addBreadcrumb(crumb)
  guard summary.hasCriticalSamples else { return }
  let event = Event(level: .info)
  event.message = SentryMessage(formatted: "Alert audio latency summary")
  event.tags = [
    "platform": "ios",
    "audio.route": summary.audioRoute,
    "alert.critical_cold_decode": summary.criticalColdDecodes > 0 ? "true" : "false",
  ]
  event.fingerprint = ["alert-audio-latency-summary", "ios"]
  event.extra = data
  SentrySDK.capture(event: event)
  #endif
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/AlertAudioLatencyTracker.kt `reportCriticalAlertAudioOutlierToSentry`
internal func reportCriticalAlertAudioOutlierToSentry(_ outlier: AudioLatencyOutlier) {
  guard outlier.reportCriticalToSentry else { return }
  #if canImport(Sentry)
  let event = Event(level: .warning)
  event.message = SentryMessage(formatted: "Critical alert audio delayed")
  var tags: [String: String] = [
    "platform": "ios",
    "alert.kind": outlier.kind.rawValue,
    "audio.route": outlier.audioRoute,
  ]
  if let cacheHit = outlier.cacheHit { tags["alert.cache_hit"] = cacheHit ? "true" : "false" }
  event.tags = tags
  event.fingerprint = ["alert-audio-critical-late", "ios", outlier.kind.rawValue, outlier.audioRoute]
  var extra: [String: Any] = [:]
  for (k, v) in outlier.diagnosticProps { if let v { extra[k] = v } }
  event.extra = extra
  SentrySDK.capture(event: event)
  #endif
}
