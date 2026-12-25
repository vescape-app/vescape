package app.vescape.wear

import android.content.Context
import android.util.AtomicFile
import androidx.annotation.MainThread
import androidx.compose.runtime.mutableStateOf
import app.vescape.core.standalone.StandaloneColdState
import app.vescape.core.standalone.StandaloneColdStateCodec
import app.vescape.core.standalone.StandaloneLastBattery
import app.vescape.core.standalone.StandaloneWireException
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException
import java.util.concurrent.Executors

private const val CONFIG_FILE = "standalone-config.json"

/**
 * TODO(watchOS parity): the watchOS standalone host (#839) persists the same merge.
 */
internal fun mergeStandaloneConfig(stored: StandaloneColdState?, incoming: StandaloneColdState): StandaloneColdState {
    if (stored == null) return incoming
    if (incoming.revision < stored.revision) return stored
    val batteries = stored.boards.associate { it.id to it.lastBattery }
    return incoming.copy(
        boards = incoming.boards.map { it.copy(lastBattery = newerBattery(batteries[it.id], it.lastBattery)) },
    )
}

internal fun withLastBattery(
    stored: StandaloneColdState,
    boardId: String,
    battery: StandaloneLastBattery,
): StandaloneColdState = stored.copy(
    boards = stored.boards.map {
        if (it.id == boardId) it.copy(lastBattery = newerBattery(it.lastBattery, battery)) else it
    },
)

private fun newerBattery(stored: StandaloneLastBattery?, incoming: StandaloneLastBattery?): StandaloneLastBattery? = when {
    stored == null -> incoming
    incoming == null -> stored
    incoming.at > stored.at -> incoming
    else -> stored
}

@MainThread
internal object StandaloneConfigState {
    val config = mutableStateOf<StandaloneColdState?>(null)
    private val writes = Executors.newSingleThreadExecutor { Thread(it, "vescape-standalone-config") }
    private var file: AtomicFile? = null

    fun attach(context: Context) {
        if (file != null) return
        val opened = AtomicFile(File(context.applicationContext.filesDir, CONFIG_FILE))
        file = opened
        try {
            decode(opened.readFully())?.let { config.value = it }
        } catch (_: FileNotFoundException) {
            // intentional-suppression: a watch that never received a config has no file yet
            return
        } catch (error: IOException) {
            WatchDiagnostics.recordStandalone("config read failed: ${error.message}", warn = true)
        }
    }

    fun accept(bytes: ByteArray) {
        val incoming = decode(bytes) ?: return
        update(mergeStandaloneConfig(config.value, incoming))
    }

    fun recordLastBattery(boardId: String, battery: StandaloneLastBattery) {
        update(withLastBattery(config.value ?: return, boardId, battery))
    }

    private fun decode(bytes: ByteArray): StandaloneColdState? = try {
        StandaloneColdStateCodec.decode(bytes)
    } catch (error: StandaloneWireException) {
        WatchDiagnostics.recordStandalone("config unreadable: ${error.message}", warn = true)
        null
    }

    private fun update(next: StandaloneColdState) {
        if (next == config.value) return
        config.value = next
        val target = file ?: return
        writes.execute { write(target, StandaloneColdStateCodec.encode(next)) }
    }

    private fun write(target: AtomicFile, bytes: ByteArray) {
        try {
            val stream = target.startWrite()
            try {
                stream.write(bytes)
                target.finishWrite(stream)
            } catch (error: IOException) {
                target.failWrite(stream)
                throw error
            }
        } catch (error: IOException) {
            WatchDiagnostics.post { recordStandalone("config write failed: ${error.message}", warn = true) }
        }
    }
}
