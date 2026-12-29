package expo.modules.vescapecore.alerts

/**
 * @parity /modules/vescape-core/ios/alerts/VoiceClipCache.swift `criticalVoiceKeys`
 */
internal val CRITICAL_VOICE_KEYS = setOf("speed", "dutyCycle")

/**
 * @parity /modules/vescape-core/ios/alerts/VoiceClipCache.swift `criticalNumberMin`
 */
internal const val CRITICAL_NUMBER_MIN = 0

/**
 * @parity /modules/vescape-core/ios/alerts/VoiceClipCache.swift `criticalNumberMax`
 */
internal const val CRITICAL_NUMBER_MAX = 100

/**
 * @parity /modules/vescape-core/ios/alerts/VoiceClipCache.swift `lazyVoiceStaleCutoffMs`
 */
internal const val LAZY_VOICE_STALE_CUTOFF_MS = 1_500L

/**
 * @parity /modules/vescape-core/ios/alerts/VoiceClipCache.swift `voiceDecodeFailureBackoffMs`
 */
internal const val VOICE_DECODE_FAILURE_BACKOFF_MS = 5_000L

/**
 * @parity /modules/vescape-core/ios/alerts/VoiceClipCache.swift `lazyVoiceCacheBudgetBytes`
 * @platform-diff Android stores Int16 PCM at 22.05 kHz; iOS stores Float32 at 48 kHz (~4x larger).
 */
internal const val LAZY_VOICE_CACHE_BUDGET_BYTES = 16 * 1024 * 1024

/**
 * @parity /modules/vescape-core/ios/alerts/VoiceClipCache.swift `isCriticalVoiceKey`
 */
internal fun isCriticalVoiceKey(key: String?): Boolean = key != null && key in CRITICAL_VOICE_KEYS

/**
 * @parity /modules/vescape-core/ios/alerts/VoiceClipCache.swift `VoiceClipCache`
 */
internal class VoiceClipCache<T : Any>(
    private val lazyBudgetBytes: Int = LAZY_VOICE_CACHE_BUDGET_BYTES,
    private val failureBackoffMs: Long = VOICE_DECODE_FAILURE_BACKOFF_MS,
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
) {
    sealed interface Lookup<out T> {
        data class Hit<T>(val value: T) : Lookup<T>
        data object NegativeCached : Lookup<Nothing>
        data object Miss : Lookup<Nothing>
    }

    private data class Entry<T>(val value: T, val bytes: Int)

    private val lock = Any()
    private val pinned = HashMap<String, Entry<T>>()
    private val lazy = LinkedHashMap<String, Entry<T>>(16, 0.75f, true)
    private val failedUntilMs = HashMap<String, Long>()
    private val warmingPacks = HashSet<String>()
    private val warmedPacks = HashSet<String>()
    private var lazyBytesTotal = 0

    val pinnedCount: Int get() = synchronized(lock) { pinned.size }
    val lazyCount: Int get() = synchronized(lock) { lazy.size }
    val lazyBytes: Int get() = synchronized(lock) { lazyBytesTotal }

    fun get(key: String, critical: Boolean): Lookup<T> = synchronized(lock) {
        pinned[key]?.let { return Lookup.Hit(it.value) }
        lazy[key]?.let { entry ->
            if (critical) {
                lazy.remove(key)
                lazyBytesTotal -= entry.bytes
                pinned[key] = entry
            }
            return Lookup.Hit(entry.value)
        }
        if (critical) return Lookup.Miss
        val untilMs = failedUntilMs[key]
        if (untilMs != null) {
            if (nowMs() < untilMs) return Lookup.NegativeCached
            failedUntilMs.remove(key)
        }
        Lookup.Miss
    }

    fun put(key: String, value: T, bytes: Int, critical: Boolean) = synchronized(lock) {
        val safeBytes = bytes.coerceAtLeast(0)
        failedUntilMs.remove(key)
        if (critical) {
            lazy.remove(key)?.let { lazyBytesTotal -= it.bytes }
            pinned[key] = Entry(value, safeBytes)
            return@synchronized
        }
        if (key in pinned) return@synchronized
        lazy.remove(key)?.let { lazyBytesTotal -= it.bytes }
        if (safeBytes > lazyBudgetBytes) return@synchronized
        lazy[key] = Entry(value, safeBytes)
        lazyBytesTotal += safeBytes
        evictToBudgetLocked()
    }

    fun recordFailure(key: String) = synchronized(lock) {
        failedUntilMs[key] = nowMs() + failureBackoffMs
    }

    fun tryBeginPrewarm(packId: String): Boolean = synchronized(lock) {
        if (packId in warmedPacks || packId in warmingPacks) return false
        warmingPacks += packId
        val keepPrefix = "$packId/"
        pinned.keys.removeAll { !it.startsWith(keepPrefix) }
        warmedPacks.retainAll(setOf(packId))
        true
    }

    fun finishPrewarm(packId: String, allDecoded: Boolean) = synchronized(lock) {
        warmingPacks -= packId
        if (allDecoded) warmedPacks += packId
    }

    fun isPackWarm(packId: String): Boolean = synchronized(lock) { packId in warmedPacks }

    fun clear() = synchronized(lock) {
        pinned.clear()
        lazy.clear()
        failedUntilMs.clear()
        warmingPacks.clear()
        warmedPacks.clear()
        lazyBytesTotal = 0
    }

    private fun evictToBudgetLocked() {
        val iterator = lazy.entries.iterator()
        while (lazyBytesTotal > lazyBudgetBytes && iterator.hasNext()) {
            val oldest = iterator.next()
            lazyBytesTotal -= oldest.value.bytes
            iterator.remove()
        }
    }
}
