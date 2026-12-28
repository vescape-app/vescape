package expo.modules.vescapecore.alerts

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import io.sentry.Breadcrumb
import io.sentry.Sentry
import io.sentry.SentryLevel

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `alertAudioLatencyReportMs`
 */
internal const val ALERT_AUDIO_LATENCY_REPORT_MS = 150L

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `criticalAlertAudioLatencyReportMs`
 */
internal const val CRITICAL_ALERT_AUDIO_LATENCY_REPORT_MS = 100L

private const val MAX_LATENCY_SAMPLES_PER_BUCKET = 512

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `AudioLatencyTier`
 */
internal enum class AudioLatencyTier(val wire: String) {
    CRITICAL("critical"),
    LAZY("lazy"),
}

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `AudioLatencyKind`
 */
internal enum class AudioLatencyKind(val wire: String) {
    TICK("tick"),
    BEEP("beep"),
    VOICE("voice"),
}

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `LatencyBucketSummary`
 */
internal data class LatencyBucketSummary(
    val count: Int,
    val p50Ms: Long,
    val p95Ms: Long,
    val maxMs: Long,
)

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `AudioLatencyOutlier`
 */
internal data class AudioLatencyOutlier(
    val diagnosticProps: Map<String, Any?>,
    val reportCriticalToSentry: Boolean,
    val kind: AudioLatencyKind,
    val latencyMs: Long,
    val audioRoute: String,
    val sound: String,
    val cacheHit: Boolean?,
    val outputLatencyMs: Long?,
)

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `SessionLatencySummary`
 */
internal data class SessionLatencySummary(
    val criticalTick: LatencyBucketSummary?,
    val criticalBeep: LatencyBucketSummary?,
    val criticalVoiceOverrun: LatencyBucketSummary?,
    val criticalVoicePrep: LatencyBucketSummary?,
    val lazyVoiceOverrun: LatencyBucketSummary?,
    val staleDrops: Int,
    val criticalCacheHits: Int,
    val criticalColdDecodes: Int,
    val audioRoute: String,
    val outputLatencyMs: Long?,
) {
    val hasCriticalSamples: Boolean
        get() = criticalTick != null || criticalBeep != null || criticalVoiceOverrun != null

    val hasAnySamples: Boolean
        get() = hasCriticalSamples || lazyVoiceOverrun != null || staleDrops > 0

    fun toDiagnosticMap(): Map<String, Any?> = buildMap {
        put("audio_route", audioRoute)
        if (outputLatencyMs != null) put("output_latency_ms", outputLatencyMs)
        put("stale_drops", staleDrops)
        put("critical_cache_hits", criticalCacheHits)
        put("critical_cold_decodes", criticalColdDecodes)
        criticalTick?.let {
            put("critical_tick_count", it.count)
            put("critical_tick_p50_ms", it.p50Ms)
            put("critical_tick_p95_ms", it.p95Ms)
            put("critical_tick_max_ms", it.maxMs)
        }
        criticalBeep?.let {
            put("critical_beep_count", it.count)
            put("critical_beep_p50_ms", it.p50Ms)
            put("critical_beep_p95_ms", it.p95Ms)
            put("critical_beep_max_ms", it.maxMs)
        }
        criticalVoiceOverrun?.let {
            put("critical_voice_overrun_count", it.count)
            put("critical_voice_overrun_p50_ms", it.p50Ms)
            put("critical_voice_overrun_p95_ms", it.p95Ms)
            put("critical_voice_overrun_max_ms", it.maxMs)
        }
        criticalVoicePrep?.let {
            put("critical_voice_prep_p50_ms", it.p50Ms)
            put("critical_voice_prep_p95_ms", it.p95Ms)
            put("critical_voice_prep_max_ms", it.maxMs)
        }
        lazyVoiceOverrun?.let {
            put("lazy_voice_overrun_count", it.count)
            put("lazy_voice_overrun_p50_ms", it.p50Ms)
            put("lazy_voice_overrun_p95_ms", it.p95Ms)
            put("lazy_voice_overrun_max_ms", it.maxMs)
        }
    }
}

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `AlertAudioLatencyTracker`
 */
internal class AlertAudioLatencyTracker {
    private val lock = Any()
    private val criticalTickSamples = ArrayList<Long>()
    private val criticalBeepSamples = ArrayList<Long>()
    private val criticalVoiceOverrunSamples = ArrayList<Long>()
    private val criticalVoicePrepSamples = ArrayList<Long>()
    private val lazyVoiceOverrunSamples = ArrayList<Long>()
    private val lateReported = HashSet<String>()
    private val sentryLateKinds = HashSet<AudioLatencyKind>()
    private var staleDrops = 0
    private var criticalCacheHits = 0
    private var criticalColdDecodes = 0

    fun reset() = synchronized(lock) {
        criticalTickSamples.clear()
        criticalBeepSamples.clear()
        criticalVoiceOverrunSamples.clear()
        criticalVoicePrepSamples.clear()
        lazyVoiceOverrunSamples.clear()
        lateReported.clear()
        sentryLateKinds.clear()
        staleDrops = 0
        criticalCacheHits = 0
        criticalColdDecodes = 0
    }

    fun recordPlay(
        sound: String,
        kind: AudioLatencyKind,
        tier: AudioLatencyTier,
        latencyMs: Long,
        path: String,
        audioRoute: String,
        outputLatencyMs: Long? = null,
        cacheHit: Boolean? = null,
    ): AudioLatencyOutlier? = synchronized(lock) {
        val clampedMs = latencyMs.coerceAtLeast(0L)
        if (tier == AudioLatencyTier.CRITICAL) {
            when (kind) {
                AudioLatencyKind.TICK -> appendBounded(criticalTickSamples, clampedMs)
                AudioLatencyKind.BEEP -> appendBounded(criticalBeepSamples, clampedMs)
                AudioLatencyKind.VOICE -> appendBounded(criticalVoiceOverrunSamples, clampedMs)
            }
        }
        val thresholdMs = if (tier == AudioLatencyTier.CRITICAL) CRITICAL_ALERT_AUDIO_LATENCY_REPORT_MS else ALERT_AUDIO_LATENCY_REPORT_MS
        if (clampedMs < thresholdMs) return null
        val dedupeKey = "${kind.wire}:$sound"
        if (!lateReported.add(dedupeKey)) return null
        val reportToSentry = tier == AudioLatencyTier.CRITICAL && sentryLateKinds.add(kind)
        AudioLatencyOutlier(
            diagnosticProps = buildMap {
                put("sound", sound)
                put("kind", kind.wire)
                put("tier", tier.wire)
                put("latency_ms", clampedMs)
                put("path", path)
                put("audio_route", audioRoute)
                if (cacheHit != null) put("cache_hit", cacheHit)
                if (outputLatencyMs != null) put("output_latency_ms", outputLatencyMs)
            },
            reportCriticalToSentry = reportToSentry,
            kind = kind,
            latencyMs = clampedMs,
            audioRoute = audioRoute,
            sound = sound,
            cacheHit = cacheHit,
            outputLatencyMs = outputLatencyMs,
        )
    }

    fun recordVoiceOverrun(
        sound: String,
        tier: AudioLatencyTier,
        overrunMs: Long,
        prepMs: Long,
        audioRoute: String,
        outputLatencyMs: Long? = null,
        cacheHit: Boolean,
    ): AudioLatencyOutlier? = synchronized(lock) {
        val clampedOverrunMs = overrunMs.coerceAtLeast(0L)
        val clampedPrepMs = prepMs.coerceAtLeast(0L)
        if (tier == AudioLatencyTier.CRITICAL) {
            appendBounded(criticalVoiceOverrunSamples, clampedOverrunMs)
            appendBounded(criticalVoicePrepSamples, clampedPrepMs)
            if (cacheHit) criticalCacheHits++ else criticalColdDecodes++
        } else {
            appendBounded(lazyVoiceOverrunSamples, clampedOverrunMs)
        }
        val thresholdMs = if (tier == AudioLatencyTier.CRITICAL) CRITICAL_ALERT_AUDIO_LATENCY_REPORT_MS else ALERT_AUDIO_LATENCY_REPORT_MS
        if (clampedOverrunMs < thresholdMs) return null
        val dedupeKey = "voice:$sound"
        if (!lateReported.add(dedupeKey)) return null
        val reportToSentry = tier == AudioLatencyTier.CRITICAL && sentryLateKinds.add(AudioLatencyKind.VOICE)
        AudioLatencyOutlier(
            diagnosticProps = buildMap {
                put("sound", sound)
                put("kind", AudioLatencyKind.VOICE.wire)
                put("tier", tier.wire)
                put("latency_ms", clampedOverrunMs)
                put("prep_ms", clampedPrepMs)
                put("path", if (cacheHit) "cache" else "decode")
                put("cache_hit", cacheHit)
                put("audio_route", audioRoute)
                if (outputLatencyMs != null) put("output_latency_ms", outputLatencyMs)
            },
            reportCriticalToSentry = reportToSentry,
            kind = AudioLatencyKind.VOICE,
            latencyMs = clampedOverrunMs,
            audioRoute = audioRoute,
            sound = sound,
            cacheHit = cacheHit,
            outputLatencyMs = outputLatencyMs,
        )
    }

    fun recordStaleVoiceDrop() = synchronized(lock) {
        staleDrops++
    }

    fun snapshotAndReset(audioRoute: String, outputLatencyMs: Long?): SessionLatencySummary? = synchronized(lock) {
        val summary = SessionLatencySummary(
            criticalTick = summarize(criticalTickSamples),
            criticalBeep = summarize(criticalBeepSamples),
            criticalVoiceOverrun = summarize(criticalVoiceOverrunSamples),
            criticalVoicePrep = summarize(criticalVoicePrepSamples),
            lazyVoiceOverrun = summarize(lazyVoiceOverrunSamples),
            staleDrops = staleDrops,
            criticalCacheHits = criticalCacheHits,
            criticalColdDecodes = criticalColdDecodes,
            audioRoute = audioRoute,
            outputLatencyMs = outputLatencyMs,
        )
        reset()
        summary.takeIf { it.hasAnySamples }
    }

    private fun appendBounded(list: ArrayList<Long>, value: Long) {
        if (list.size >= MAX_LATENCY_SAMPLES_PER_BUCKET) list.removeAt(0)
        list.add(value)
    }

    private fun summarize(samples: List<Long>): LatencyBucketSummary? {
        if (samples.isEmpty()) return null
        val sorted = samples.sorted()
        return LatencyBucketSummary(
            count = sorted.size,
            p50Ms = percentile(sorted, 50),
            p95Ms = percentile(sorted, 95),
            maxMs = sorted.last(),
        )
    }

    private fun percentile(sorted: List<Long>, p: Int): Long {
        val index = (((p * sorted.size) + 99) / 100 - 1).coerceIn(0, sorted.lastIndex)
        return sorted[index]
    }
}

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `detectAudioRoute`
 */
internal fun detectAudioRoute(context: Context): String {
    // intentional-suppression: audio route lookup is best-effort telemetry
    val manager = runCatching { context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager }.getOrNull()
        ?: return "other"
    // intentional-suppression: audio route lookup is best-effort telemetry
    val outputs = runCatching { manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS) }.getOrNull().orEmpty()
    if (outputs.any { it.type == AudioDeviceInfo.TYPE_BLE_HEADSET || it.type == AudioDeviceInfo.TYPE_BLE_SPEAKER }) return "bt_le"
    if (outputs.any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP }) return "bt_a2dp"
    if (outputs.any { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }) return "bt_sco"
    if (outputs.any { it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET || it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || it.type == AudioDeviceInfo.TYPE_USB_HEADSET }) return "wired"
    if (outputs.any { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }) return "speaker"
    return "other"
}

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `reportAlertAudioLatencySummaryToSentry`
 */
internal fun reportAlertAudioLatencySummaryToSentry(summary: SessionLatencySummary) {
    val props = summary.toDiagnosticMap()
    // intentional-suppression: Sentry telemetry reporting must never fail alert playback
    runCatching {
        Sentry.addBreadcrumb(Breadcrumb().apply {
            category = "alert.audio"
            message = "Alert audio latency summary"
            level = SentryLevel.INFO
            for ((k, v) in props) if (v != null) setData(k, v)
        })
        if (!summary.hasCriticalSamples) return@runCatching
        Sentry.captureMessage("Alert audio latency summary", SentryLevel.INFO) { scope ->
            scope.setTag("platform", "android")
            scope.setTag("audio.route", summary.audioRoute)
            scope.setTag("alert.critical_cold_decode", (summary.criticalColdDecodes > 0).toString())
            scope.setFingerprint(listOf("alert-audio-latency-summary", "android"))
            for ((k, v) in props) if (v != null) scope.setExtra(k, v.toString())
        }
    }
}

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioLatencyTracker.swift `reportCriticalAlertAudioOutlierToSentry`
 */
internal fun reportCriticalAlertAudioOutlierToSentry(outlier: AudioLatencyOutlier) {
    if (!outlier.reportCriticalToSentry) return
    // intentional-suppression: Sentry telemetry reporting must never fail alert playback
    runCatching {
        Sentry.captureMessage("Critical alert audio delayed", SentryLevel.WARNING) { scope ->
            scope.setTag("platform", "android")
            scope.setTag("alert.kind", outlier.kind.wire)
            scope.setTag("audio.route", outlier.audioRoute)
            outlier.cacheHit?.let { scope.setTag("alert.cache_hit", it.toString()) }
            scope.setFingerprint(listOf("alert-audio-critical-late", "android", outlier.kind.wire, outlier.audioRoute))
            for ((k, v) in outlier.diagnosticProps) if (v != null) scope.setExtra(k, v.toString())
        }
    }
}
