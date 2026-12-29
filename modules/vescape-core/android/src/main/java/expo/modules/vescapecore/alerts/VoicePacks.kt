package expo.modules.vescapecore.alerts

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.util.Log
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import org.json.JSONObject
import java.nio.ByteOrder
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.abs
import kotlin.math.roundToInt

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift
 * @parity /src/modules/settings/lib/appSounds.ts `VOICE_PACKS`
 */
internal val VOICE_PACK_IDS = listOf("nova", "radio", "nicole")

internal val RENAMED_VOICE_PACK_IDS = mapOf("clean" to "nova", "hev" to "radio")

internal const val VOICE_PACK_FALLBACK = "nova"

internal const val VOICE_MATCHING = "matching"

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `voiceLevels`
 * @parity /src/modules/settings/lib/appSounds.ts `VOICE_LEVELS`
 */
internal val VOICE_LEVELS = listOf("off", "minimal", "standard", "full")
internal const val VOICE_LEVEL_DEFAULT = "standard"

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `voicePackId`
 * @parity /src/modules/settings/lib/appSounds.ts `resolvedVoiceId`
 */
internal fun voicePackId(voice: String, effectsVoice: String?): String = when {
    voice in VOICE_PACK_IDS -> voice
    effectsVoice in VOICE_PACK_IDS -> effectsVoice!!
    else -> VOICE_PACK_FALLBACK
}

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `voiceKeyValueTypes`
 * @parity /src/modules/alerts/lib/alertSoundString.ts `VOICE_KEY_BY_CONTROL`
 */
internal val VOICE_KEY_VALUE_TYPES: Map<String, String?> = mapOf(
    "battery" to "percent",
    "motorTemp" to "degrees",
    "controllerTemp" to "degrees",
    "speed" to "number",
    "dutyCycle" to "number",
    "boardConnection.connected" to null,
    "boardConnection.lost" to null,
    "boardConnection.ready" to null,
    "system.error" to null,
    "rideTogether.created" to null,
    "rideTogether.joined" to null,
    "rideTogether.riderJoined" to null,
    "rideTogether.riderLeft" to null,
    "rideTogether.lost" to null,
    "rideTogether.restored" to null,
    "rideTogether.signal.down" to null,
    "rideTogether.signal.minor" to null,
    "rideTogether.signal.serious" to null,
    "rideTogether.signal.battery" to null,
    "rideTogether.signal.tire" to null,
    "rideTogether.signal.overheat" to null,
    "rideTogether.signal.board" to null,
    "rideTogether.signal.wait" to null,
    "rideTogether.signal.break" to null,
    "rideTogether.signal.ok" to null,
    "rideTogether.signal.sent" to null,
    "rideTogether.signal.cleared" to null,
    "rideTogether.hazard.water" to null,
    "rideTogether.hazard.terrain" to null,
    "rideTogether.hazard.obstacle" to null,
    "rideTogether.hazard.police" to null,
    "rideTogether.hazard.sent" to null,
    "ride.end" to null,
    "weather.storm" to null,
    "weather.storm.now" to null,
    "weather.wind" to null,
    "weather.wind.now" to null,
    "weather.rain" to null,
    "weather.rain.now" to null,
    "voice.intro" to null,
)

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `voiceKey`
 * @parity /src/modules/alerts/lib/alertSoundString.ts `VOICE_KEY_BY_CONTROL`
 */
internal fun voiceKey(controlId: String): String? = when (controlId) {
    "battery" -> "battery"
    "motor-temp" -> "motorTemp"
    "controller-temp" -> "controllerTemp"
    "speed" -> "speed"
    "duty" -> "dutyCycle"
    else -> null
}

private const val KM_PER_MILE = 1.609344

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `VoiceWording`
 */
internal enum class VoiceWording {
    MINIMAL, STANDARD, FULL;

    companion object {
        fun of(level: String) = when (level) {
            "minimal" -> MINIMAL
            "full" -> FULL
            else -> STANDARD
        }
    }
}

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `VoiceValue`
 */
internal data class VoiceValue(val type: String, val value: Int)

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `VoiceAnnouncement`
 */
internal data class VoiceAnnouncement(
    val severity: AlertSeverity,
    val key: String?,
    val values: List<VoiceValue> = emptyList(),
    val wording: VoiceWording = VoiceWording.STANDARD,
)

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `voiceAnnouncement`
 */
internal fun voiceAnnouncement(
    sound: VoiceAlertSound,
    controlId: String?,
    reading: Double?,
    percentAvailable: Boolean,
    distanceUnit: String,
    temperatureUnit: String,
): VoiceAnnouncement {
    val key = sound.key ?: controlId?.let(::voiceKey)
    val raw = sound.value ?: reading?.takeIf { key != "battery" || percentAvailable }
    val type = key?.let { VOICE_KEY_VALUE_TYPES[it] }
    val value = when (type) {
        "percent" -> raw
        "number" -> raw?.let { if (key == "speed" && distanceUnit == "mi") it / KM_PER_MILE else it }
        "degrees" -> raw?.let { if (temperatureUnit == "fahrenheit") it * 9.0 / 5.0 + 32.0 else it }
        else -> null
    }
    val clip = value?.takeIf { it.isFinite() }?.roundToInt()
    return VoiceAnnouncement(sound.severity, key, listOfNotNull(type?.let { t -> clip?.let { VoiceValue(t, it) } }))
}

internal data class VoiceLine(
    val start: List<String>,
    val minimal: List<String> = emptyList(),
    val fullStart: List<String> = emptyList(),
    val fullEnd: List<String> = emptyList(),
    val endChance: Double = 1.0,
    val fullRare: List<String> = emptyList(),
    val rareChance: Double = 0.0,
) {
    val files: List<String> get() = start + minimal + fullStart + fullEnd + fullRare
}

internal data class VoicePhrases(
    val start: List<String>,
    val end: List<String>,
    val endChance: Double,
    val rare: List<String> = emptyList(),
    val rareChance: Double = 0.0,
)

internal class VoicePackManifest(val lines: Map<String, VoiceLine>, val values: Map<String, Map<Int, String>>) {
    fun phrases(key: String, severity: AlertSeverity, wording: VoiceWording): VoicePhrases? {
        val line = (if (wording == VoiceWording.MINIMAL) lines[key] else lines["$key.${severity.id}"] ?: lines[key])
            ?: return null
        return when (wording) {
            VoiceWording.MINIMAL -> VoicePhrases(line.minimal.ifEmpty { line.start }, emptyList(), 0.0)
            VoiceWording.STANDARD -> VoicePhrases(line.start, emptyList(), 0.0)
            VoiceWording.FULL -> VoicePhrases(
                line.fullStart.ifEmpty { line.start },
                line.fullEnd,
                line.endChance,
                line.fullRare,
                line.rareChance,
            )
        }.takeIf { it.start.isNotEmpty() }
    }

    fun valueClip(value: VoiceValue): String? = values[value.type]?.get(value.value)

    /**
     * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `criticalFiles`
     */
    fun criticalFiles(): List<String> {
        val files = LinkedHashSet<String>()
        for (key in CRITICAL_VOICE_KEYS) {
            lines[key]?.files?.let(files::addAll)
            for (severity in AlertSeverity.entries) {
                lines["$key.${severity.id}"]?.files?.let(files::addAll)
            }
        }
        val numbers = values["number"]
        if (numbers != null) {
            for (n in CRITICAL_NUMBER_MIN..CRITICAL_NUMBER_MAX) {
                numbers[n]?.let(files::add)
            }
        }
        return files.toList()
    }

    companion object {
        fun parse(json: JSONObject): VoicePackManifest {
            val lines = json.getJSONObject("lines")
            val values = json.optJSONObject("values") ?: JSONObject()
            fun list(obj: JSONObject, name: String) = obj.optJSONArray(name)?.let { array -> (0 until array.length()).map(array::getString) }.orEmpty()
            return VoicePackManifest(
                lines = lines.keys().asSequence().associateWith { key ->
                    lines.getJSONObject(key).let { line ->
                        val full = line.optJSONObject("full") ?: JSONObject()
                        VoiceLine(
                            start = list(line, "start"),
                            minimal = list(line, "minimal"),
                            fullStart = list(full, "start"),
                            fullEnd = list(full, "end"),
                            endChance = full.optDouble("endChance", 1.0),
                            fullRare = list(full, "rare"),
                            rareChance = full.optDouble("rareChance", 0.0),
                        )
                    }
                },
                values = values.keys().asSequence().associateWith { type ->
                    val clips = values.getJSONObject(type)
                    clips.keys().asSequence().mapNotNull { n -> n.toIntOrNull()?.let { it to clips.getString(n) } }.toMap()
                },
            )
        }
    }
}

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `VoiceVariantPicker`
 */
internal class VoiceVariantPicker(private val random: (Int) -> Int = { kotlin.random.Random.nextInt(it) }) {
    private data class Choice(val start: Int, val isRare: Boolean, val end: Int?) {
        fun fits(line: VoicePhrases): Boolean {
            val headFits = if (isRare) start < line.rare.size else start < line.start.size
            return headFits && (end?.let { it < line.end.size } ?: true)
        }
    }

    private val upcoming = HashMap<String, Choice>()

    @Synchronized
    fun clips(manifest: VoicePackManifest, announcement: VoiceAnnouncement): List<String>? {
        val (key, line) = resolve(manifest, announcement) ?: return null
        val lineKey = "$key.${announcement.severity.id}.${announcement.wording}"
        val choice = upcoming[lineKey]?.takeIf { it.fits(line) }
            ?: choose(line, avoid = null)
        upcoming[lineKey] = choose(line, avoid = if (choice.isRare) null else choice.start)
        return files(manifest, line, choice, announcement.values)
    }

    @Synchronized
    fun next(manifest: VoicePackManifest, announcement: VoiceAnnouncement): List<String>? {
        val (key, line) = resolve(manifest, announcement) ?: return null
        val choice = upcoming["$key.${announcement.severity.id}.${announcement.wording}"]?.takeIf { it.fits(line) } ?: return null
        return files(manifest, line, choice, announcement.values)
    }

    private fun resolve(manifest: VoicePackManifest, announcement: VoiceAnnouncement): Pair<String, VoicePhrases>? {
        val key = announcement.key ?: return null
        return manifest.phrases(key, announcement.severity, announcement.wording)?.let { key to it }
    }

    private fun choose(line: VoicePhrases, avoid: Int?): Choice {
        if (line.rare.isNotEmpty() && random(100) < (line.rareChance * 100).roundToInt()) {
            return Choice(random(line.rare.size), isRare = true, end = null)
        }
        var start = random(line.start.size)
        if (line.start.size > 1 && start == avoid) start = (start + 1) % line.start.size
        val ends = line.end.isNotEmpty() && random(100) < (line.endChance * 100).roundToInt()
        return Choice(start, isRare = false, end = if (ends) random(line.end.size) else null)
    }

    private fun files(manifest: VoicePackManifest, line: VoicePhrases, choice: Choice, values: List<VoiceValue>): List<String> {
        val head = if (choice.isRare) line.rare[choice.start] else line.start[choice.start]
        return listOf(head) + values.mapNotNull(manifest::valueClip) + listOfNotNull(choice.end?.let { line.end[it] })
    }
}

/**
 * @parity /modules/vescape-core/ios/alerts/VoicePacks.swift `leadingSilenceFrames`
 */
internal fun leadingSilenceFrames(samples: ShortArray, threshold: Int = VOICE_SILENCE_THRESHOLD, maxFrames: Int = VOICE_PRIMING_MAX_FRAMES): Int {
    val limit = minOf(samples.size, maxFrames)
    for (index in 0 until limit) if (abs(samples[index].toInt()) >= threshold) return index
    return limit
}

internal const val VOICE_SILENCE_THRESHOLD = 64

internal const val VOICE_PRIMING_MAX_FRAMES = 2048

internal class VoicePcm(val samples: ShortArray, val sampleRate: Int) {
    val durationMs: Long get() = samples.size * 1000L / sampleRate
    val byteSize: Int get() = samples.size * 2
}

internal data class VoiceJoinResult(
    val pcm: VoicePcm?,
    val cacheHit: Boolean,
)

internal class VoiceJoinCoordinator(
    private val criticalExecutor: java.util.concurrent.Executor,
    private val backgroundExecutor: java.util.concurrent.Executor,
) {
    fun submit(critical: Boolean, task: () -> Unit) {
        val executor = if (critical) criticalExecutor else backgroundExecutor
        executor.execute(task)
    }
}

/**
 * @parity /modules/vescape-core/ios/alerts/AlertAudioPlayer.swift `retryVoiceDecodeOnce`
 * @platform-diff Android retries only codec failures, because a missing or malformed asset throws a different exception here; iOS read errors do not tell the two apart, so it retries any failure.
 */
internal inline fun <T> retryOnceOnCodecFailure(decode: () -> T): T = try {
    decode()
} catch (e: MediaCodec.CodecException) {
    Log.w(VESC_SESSION_TAG, "Voice clip decode failed with codec error ${e.errorCode}, retrying")
    decode()
}

internal object VoicePackAssets {
    /**
     * @parity /modules/vescape-core/ios/alerts/AlertAudioPlayer.swift `VoiceDecodePurpose`
     */
    private const val DECODE_FOR_PREWARM = "alert_voice_prewarm"
    private const val DECODE_FOR_PLAYBACK = "alert_voice_decode"
    private const val ROOT = "alert-packs"
    private val manifests = ConcurrentHashMap<String, VoicePackManifest>()
    private val cache = VoiceClipCache<VoicePcm>()
    val picker = VoiceVariantPicker()
    private val prepared = ConcurrentHashMap<String, Pair<List<String>, VoicePcm>>()

    fun manifest(context: Context, pack: String): VoicePackManifest? {
        val id = if (pack in VOICE_PACK_IDS) pack else VOICE_PACK_FALLBACK
        manifests[id]?.let { return it }
        return try {
            context.assets.open("$ROOT/voice-$id/pack.json").bufferedReader().use { VoicePackManifest.parse(JSONObject(it.readText())) }
                .also { manifests[id] = it }
        } catch (e: Exception) {
            UnexpectedNativeError.report("alert_voice_manifest", "bundled_asset", e)
            null
        }
    }

    /**
     * @parity /modules/vescape-core/ios/alerts/AlertAudioPlayer.swift `prewarmCriticalVoice`
     */
    fun prewarmCritical(context: Context, pack: String) {
        val id = if (pack in VOICE_PACK_IDS) pack else VOICE_PACK_FALLBACK
        if (!cache.tryBeginPrewarm(id)) return
        var allDecoded = false
        try {
            val manifest = manifest(context, id) ?: return
            allDecoded = manifest.criticalFiles()
                .count { decode(context, id, it, critical = true, DECODE_FOR_PREWARM).first == null } == 0
        } finally {
            cache.finishPrewarm(id, allDecoded)
        }
    }

    fun join(
        context: Context,
        pack: String,
        announcement: VoiceAnnouncement,
        prepareExecutor: java.util.concurrent.Executor? = null,
    ): VoiceJoinResult {
        val id = if (pack in VOICE_PACK_IDS) pack else VOICE_PACK_FALLBACK
        val manifest = manifest(context, id) ?: return VoiceJoinResult(null, cacheHit = false)
        val files = picker.clips(manifest, announcement) ?: return VoiceJoinResult(null, cacheHit = false)
        val critical = isCriticalVoiceKey(announcement.key)
        val slot = "$id/${announcement.key}.${announcement.severity.id}.${announcement.wording}"
        val cachedPrepared = prepared.remove(slot)?.takeIf { it.first == files }?.second
        val result = if (cachedPrepared != null) {
            VoiceJoinResult(cachedPrepared, cacheHit = true)
        } else {
            concat(context, id, files, critical)
        }
        prepareExecutor?.execute {
            val next = picker.next(manifest, announcement) ?: return@execute
            if (next.any { decode(context, id, it, critical, DECODE_FOR_PREWARM).first == null }) return@execute
            concat(context, id, next, critical).pcm?.let { prepared[slot] = next to it }
        }
        return result
    }

    private fun concat(context: Context, pack: String, files: List<String>, critical: Boolean): VoiceJoinResult {
        var allCacheHits = true
        val clips = ArrayList<VoicePcm>(files.size)
        for (file in files) {
            val (clip, hit) = decode(context, pack, file, critical, DECODE_FOR_PLAYBACK)
            if (!hit) allCacheHits = false
            if (clip != null) clips += clip
        }
        if (clips.isEmpty()) return VoiceJoinResult(null, cacheHit = allCacheHits)
        val rate = clips.first().sampleRate
        val joined = ShortArray(clips.sumOf { if (it.sampleRate == rate) it.samples.size else 0 })
        var offset = 0
        for (clip in clips) {
            if (clip.sampleRate != rate) continue
            clip.samples.copyInto(joined, offset)
            offset += clip.samples.size
        }
        return VoiceJoinResult(VoicePcm(joined, rate), cacheHit = allCacheHits)
    }

    /**
     * @parity /modules/vescape-core/ios/alerts/AlertAudioPlayer.swift `voiceClip`
     */
    private fun decode(
        context: Context,
        pack: String,
        file: String,
        critical: Boolean,
        operation: String,
    ): Pair<VoicePcm?, Boolean> {
        val key = "$pack/$file"
        val path = "$ROOT/voice-$pack/$file"
        when (val lookup = cache.get(key, critical)) {
            is VoiceClipCache.Lookup.Hit -> return lookup.value to true
            VoiceClipCache.Lookup.NegativeCached -> return null to true
            VoiceClipCache.Lookup.Miss -> Unit
        }
        var codecName: String? = null
        return try {
            val pcm = retryOnceOnCodecFailure { decodeAsset(context, path) { codecName = it } }
            cache.put(key, pcm, pcm.byteSize, critical)
            pcm to false
        } catch (e: Exception) {
            cache.recordFailure(key)
            UnexpectedNativeError.report(
                operation,
                "audio_decode_failed",
                e,
                listOfNotNull("asset" to path, codecName?.let { "codec" to it }).toMap(),
            )
            null to false
        }
    }

    private fun decodeAsset(context: Context, path: String, onCodec: (String) -> Unit): VoicePcm {
        val extractor = MediaExtractor()
        try {
            context.assets.openFd(path).use { extractor.setDataSource(it.fileDescriptor, it.startOffset, it.length) }
            val track = (0 until extractor.trackCount).first {
                extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
            }
            extractor.selectTrack(track)
            val format = extractor.getTrackFormat(track)
            var sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            val codec = MediaCodec.createDecoderByType(format.getString(MediaFormat.KEY_MIME)!!)
            val out = java.io.ByteArrayOutputStream()
            try {
                onCodec(codec.name)
                codec.configure(format, null, null, 0)
                codec.start()
                val info = MediaCodec.BufferInfo()
                var inputDone = false
                while (true) {
                    if (!inputDone) {
                        val input = codec.dequeueInputBuffer(10_000)
                        if (input >= 0) {
                            val size = extractor.readSampleData(codec.getInputBuffer(input)!!, 0)
                            if (size < 0) {
                                codec.queueInputBuffer(input, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                                inputDone = true
                            } else {
                                codec.queueInputBuffer(input, 0, size, extractor.sampleTime, 0)
                                extractor.advance()
                            }
                        }
                    }
                    val output = codec.dequeueOutputBuffer(info, 10_000)
                    if (output == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        sampleRate = codec.outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                        channels = codec.outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    } else if (output >= 0) {
                        val buffer = codec.getOutputBuffer(output)!!
                        buffer.position(info.offset)
                        buffer.limit(info.offset + info.size)
                        val chunk = ByteArray(info.size)
                        buffer.get(chunk)
                        out.write(chunk)
                        codec.releaseOutputBuffer(output, false)
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) break
                    }
                }
                codec.stop()
            } finally {
                codec.release()
            }
            val shorts = java.nio.ByteBuffer.wrap(out.toByteArray()).order(ByteOrder.nativeOrder()).asShortBuffer()
            val frames = ShortArray(shorts.remaining() / channels) { shorts.get(it * channels) }
            return VoicePcm(frames.copyOfRange(leadingSilenceFrames(frames), frames.size), sampleRate)
        } finally {
            extractor.release()
        }
    }
}
