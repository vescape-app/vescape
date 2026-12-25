package app.vescape.wear

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import androidx.annotation.WorkerThread
import androidx.compose.runtime.mutableStateOf
import app.vescape.core.standalone.ClockPing
import app.vescape.core.standalone.ClockPong
import app.vescape.core.standalone.DEFAULT_CLOCK_OFFSET_MS
import app.vescape.core.standalone.StandaloneMessageCodec
import app.vescape.core.standalone.StandaloneWireException
import app.vescape.core.standalone.StandaloneWirePaths
import app.vescape.core.standalone.computeClockOffsetMs
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import org.json.JSONException
import org.json.JSONObject

internal const val MAX_CLOCK_SYNC_RTT_MS = 5_000L
internal const val MAX_CLOCK_WALL_JUMP_MS = 1_000L
internal const val CLOCK_SYNC_MIN_INTERVAL_MS = 300_000L
internal const val CLOCK_OFFSET_MAX_AGE_MS = 24L * 60L * 60L * 1_000L
private const val CLOCK_OFFSET_FILE = "standalone-clock-offset.json"
private const val CLOCK_REQUEST_TIMEOUT_S = 5L

internal data class ClockSyncSnapshot(
    val offsetMs: Long = DEFAULT_CLOCK_OFFSET_MS,
    val synced: Boolean = false,
    val rttMs: Long? = null,
    val syncedAtMs: Long? = null,
    val syncedElapsedMs: Long? = null,
    val bootCount: Int? = null,
)

internal data class PendingClockPing(
    val watchSentAtMs: Long,
    val sentElapsedMs: Long,
)

/**
 * TODO(watchOS parity): watchOS clock sync arrives with #843.
 */
internal class StandaloneClockOffsetTracker(
    private val file: File,
    private val wallNowMs: () -> Long = System::currentTimeMillis,
    private val elapsedNowMs: () -> Long = SystemClock::elapsedRealtime,
    private val bootCount: () -> Int? = { null },
    private val maxAgeMs: Long = CLOCK_OFFSET_MAX_AGE_MS,
    private val onDiagnostic: (String, Boolean) -> Unit = { _, _ -> },
) {
    private val lock = Any()
    private var snapshot: ClockSyncSnapshot = loadFromDisk()
    private var pending: PendingClockPing? = null
    private var lastSyncedElapsedMs: Long? = null

    @AnyThread
    fun current(): ClockSyncSnapshot = synchronized(lock) { resolveLocked(snapshot) }

    @AnyThread
    fun currentOffsetMs(): Long = synchronized(lock) { resolveLocked(snapshot).offsetMs }

    @AnyThread
    fun shouldSync(minIntervalMs: Long = CLOCK_SYNC_MIN_INTERVAL_MS): Boolean = synchronized(lock) {
        if (!resolveLocked(snapshot).synced) return true
        val last = lastSyncedElapsedMs ?: return true
        elapsedNowMs() - last >= minIntervalMs
    }

    @AnyThread
    fun beginPing(): Pair<ClockPing, PendingClockPing> = synchronized(lock) {
        val sentWallMs = wallNowMs()
        val sentElapsedMs = elapsedNowMs()
        val entry = PendingClockPing(watchSentAtMs = sentWallMs, sentElapsedMs = sentElapsedMs)
        pending = entry
        ClockPing(watchSentAtMs = sentWallMs) to entry
    }

    @WorkerThread
    fun acceptPong(pong: ClockPong, matchedPing: PendingClockPing? = null): ClockSyncSnapshot? {
        val receivedWallMs = wallNowMs()
        val receivedElapsedMs = elapsedNowMs()
        val currentBoot = bootCount()
        val next = synchronized(lock) {
            val expected = matchedPing ?: pending ?: return null
            if (pong.watchSentAtMs != expected.watchSentAtMs) return null
            val rttMs = receivedElapsedMs - expected.sentElapsedMs
            if (rttMs < 0L || rttMs > MAX_CLOCK_SYNC_RTT_MS) {
                onDiagnostic("clock sync ignored, rtt ${rttMs}ms", true)
                return null
            }
            val wallDelta = receivedWallMs - expected.watchSentAtMs
            if (abs(wallDelta - rttMs) > MAX_CLOCK_WALL_JUMP_MS) {
                onDiagnostic("clock sync ignored, watch clock jumped", true)
                return null
            }
            val offsetMs = computeClockOffsetMs(
                watchSentAtMs = expected.watchSentAtMs,
                watchReceivedAtMs = expected.watchSentAtMs + rttMs,
                phoneAtMs = pong.phoneAtMs,
            )
            if (pending == expected) pending = null
            lastSyncedElapsedMs = receivedElapsedMs
            ClockSyncSnapshot(
                offsetMs = offsetMs,
                synced = true,
                rttMs = rttMs,
                syncedAtMs = receivedWallMs,
                syncedElapsedMs = receivedElapsedMs,
                bootCount = currentBoot,
            ).also { snapshot = it }
        }
        saveToDisk(next)
        return next
    }

    private fun resolveLocked(raw: ClockSyncSnapshot): ClockSyncSnapshot {
        if (!raw.synced) return ClockSyncSnapshot()
        val syncedWallMs = raw.syncedAtMs ?: return ClockSyncSnapshot()
        val syncedElapsedMs = raw.syncedElapsedMs ?: return ClockSyncSnapshot()
        val nowWallMs = wallNowMs()
        val nowElapsedMs = elapsedNowMs()
        val nowBoot = bootCount()
        val bootMismatch = raw.bootCount != null && nowBoot != null && raw.bootCount != nowBoot
        if (bootMismatch || nowElapsedMs < syncedElapsedMs) return ClockSyncSnapshot()
        val ageMs = nowElapsedMs - syncedElapsedMs
        if (ageMs > maxAgeMs) return ClockSyncSnapshot()
        val anchorWallMinusElapsed = syncedWallMs - syncedElapsedMs
        val currentWallMinusElapsed = nowWallMs - nowElapsedMs
        val wallDriftMs = currentWallMinusElapsed - anchorWallMinusElapsed
        val effectiveOffset = if (abs(wallDriftMs) > MAX_CLOCK_WALL_JUMP_MS) {
            raw.offsetMs - wallDriftMs
        } else {
            raw.offsetMs
        }
        return raw.copy(offsetMs = effectiveOffset)
    }

    private fun loadFromDisk(): ClockSyncSnapshot {
        val bytes = try {
            file.readBytes()
        } catch (_: FileNotFoundException) {
            // intentional-suppression: first launch before any clock sync has no saved offset file
            return ClockSyncSnapshot()
        } catch (error: IOException) {
            onDiagnostic("clock offset read failed: ${error.message}", true)
            return ClockSyncSnapshot()
        }
        return try {
            val root = JSONObject(String(bytes, StandardCharsets.UTF_8))
            ClockSyncSnapshot(
                offsetMs = root.getLong("offsetMs"),
                synced = root.optBoolean("synced", true),
                rttMs = if (root.has("rttMs") && !root.isNull("rttMs")) root.getLong("rttMs") else null,
                syncedAtMs = if (root.has("syncedAtMs") && !root.isNull("syncedAtMs")) root.getLong("syncedAtMs") else null,
                syncedElapsedMs = if (root.has("syncedElapsedMs") && !root.isNull("syncedElapsedMs")) {
                    root.getLong("syncedElapsedMs")
                } else null,
                bootCount = if (root.has("bootCount") && !root.isNull("bootCount")) root.getInt("bootCount") else null,
            )
        } catch (error: JSONException) {
            onDiagnostic("clock offset corrupt: ${error.message}", true)
            ClockSyncSnapshot()
        }
    }

    private fun saveToDisk(value: ClockSyncSnapshot) {
        val root = JSONObject().apply {
            put("offsetMs", value.offsetMs)
            put("synced", value.synced)
            value.rttMs?.let { put("rttMs", it) }
            value.syncedAtMs?.let { put("syncedAtMs", it) }
            value.syncedElapsedMs?.let { put("syncedElapsedMs", it) }
            value.bootCount?.let { put("bootCount", it) }
        }
        try {
            file.parentFile?.mkdirs()
            val tmp = File(file.path + ".tmp")
            FileOutputStream(tmp).use { out ->
                out.write(root.toString().toByteArray(StandardCharsets.UTF_8))
                out.fd.sync()
            }
            if (!tmp.renameTo(file)) {
                if (file.exists() && !file.delete() || !tmp.renameTo(file)) {
                    throw IOException("Could not replace $file")
                }
            }
        } catch (error: IOException) {
            onDiagnostic("clock offset write failed: ${error.message}", true)
        }
    }
}

@MainThread
internal object StandaloneClockState {
    val snapshot = mutableStateOf(ClockSyncSnapshot())
}

/**
 * TODO(watchOS parity): watchOS clock sync arrives with #843.
 */
internal object StandaloneClockSync {
    private val worker = Executors.newSingleThreadExecutor { Thread(it, "vescape-wear-clock") }
    @Volatile private var tracker: StandaloneClockOffsetTracker? = null

    @AnyThread
    fun currentOffsetMs(context: Context): Long = ensureTracker(context).currentOffsetMs()

    @AnyThread
    fun attach(context: Context) {
        val t = ensureTracker(context)
        publish(t.current())
    }

    @AnyThread
    fun syncIfDue(context: Context, force: Boolean = false) {
        val appContext = context.applicationContext
        val t = ensureTracker(appContext)
        if (!force && !t.shouldSync()) return
        worker.execute { runSync(appContext, t) }
    }

    @AnyThread
    fun onPong(context: Context, pong: ClockPong) {
        val appContext = context.applicationContext
        val t = ensureTracker(appContext)
        worker.execute {
            t.acceptPong(pong)?.let(::publish)
        }
    }

    private fun ensureTracker(context: Context): StandaloneClockOffsetTracker = tracker ?: synchronized(this) {
        tracker ?: StandaloneClockOffsetTracker(
            file = File(context.applicationContext.filesDir, CLOCK_OFFSET_FILE),
            bootCount = { readBootCount(context.applicationContext) },
            onDiagnostic = { text, warn -> WatchDiagnostics.post { recordStandalone(text, warn) } },
        ).also { tracker = it }
    }

    private fun readBootCount(appContext: Context): Int? = try {
        Settings.Global.getInt(appContext.contentResolver, Settings.Global.BOOT_COUNT, -1).takeIf { it >= 0 }
    } catch (error: RuntimeException) {
        WatchDiagnostics.post { recordStandalone("boot count unavailable: ${error.message}", warn = true) }
        null
    }

    @WorkerThread
    private fun runSync(appContext: Context, t: StandaloneClockOffsetTracker) {
        val nodeId = resolvePhoneNodeId(appContext, CLOCK_REQUEST_TIMEOUT_S, "clock sync") ?: return
        val (ping, pending) = t.beginPing()
        val payload = StandaloneMessageCodec.encodeClockPing(ping)
        val replyBytes = try {
            Tasks.await(
                Wearable.getMessageClient(appContext).sendRequest(nodeId, StandaloneWirePaths.CLOCK_PATH, payload),
                CLOCK_REQUEST_TIMEOUT_S,
                TimeUnit.SECONDS,
            )
        } catch (error: Exception) {
            WatchDiagnostics.post { recordStandalone("clock sync failed: ${error.message}", warn = true) }
            return
        }
        val pong = try {
            StandaloneMessageCodec.decodeClockPong(replyBytes)
        } catch (error: StandaloneWireException) {
            WatchDiagnostics.post { recordStandalone("clock pong invalid: ${error.message}", warn = true) }
            return
        }
        t.acceptPong(pong, pending)?.let { updated ->
            publish(updated)
            WatchDiagnostics.post { recordStandalone("clock offset ${updated.offsetMs}ms (rtt ${updated.rttMs}ms)") }
        }
    }

    private fun publish(value: ClockSyncSnapshot) {
        WatchDiagnostics.post { StandaloneClockState.snapshot.value = value }
    }
}
