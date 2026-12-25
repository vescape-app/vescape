package app.vescape.wear

import androidx.annotation.MainThread
import androidx.compose.runtime.mutableStateOf
import app.vescape.core.standalone.StandaloneBoard
import java.util.Locale

internal const val PHONE_SILENT_MS = 4_000L
internal const val BOARD_SEEN_MS = 10_000L

internal enum class StandaloneRadio { READY, PERMISSION_MISSING, BLUETOOTH_OFF, LOCATION_OFF }

internal sealed interface StandaloneOffer {
    data object Hidden : StandaloneOffer
    data class Blocked(val radio: StandaloneRadio) : StandaloneOffer
    data class Connect(val boards: List<StandaloneBoard>) : StandaloneOffer
}

internal data class StandaloneConnectFacts(
    val nowMs: Long,
    val watchingSinceMs: Long,
    val lastPhoneFrameAtMs: Long?,
    val riding: Boolean,
    val radio: StandaloneRadio,
    val boards: List<StandaloneBoard>,
    val seenAtMs: Map<String, Long>,
) {
    private val quietSinceMs = maxOf(watchingSinceMs, lastPhoneFrameAtMs ?: watchingSinceMs)
    val phoneSilent: Boolean get() = nowMs - quietSinceMs >= PHONE_SILENT_MS
    val connectable: List<StandaloneBoard> get() = boards.filter { it.bleId != null }
    val wantsScan: Boolean
        get() = !riding && phoneSilent && connectable.isNotEmpty() && radio == StandaloneRadio.READY
}

/**
 * TODO(watchOS parity): the watchOS Connect rule arrives with its standalone host (#844).
 */
internal fun standaloneOffer(facts: StandaloneConnectFacts): StandaloneOffer {
    if (facts.riding || !facts.phoneSilent || facts.connectable.isEmpty()) return StandaloneOffer.Hidden
    if (facts.radio != StandaloneRadio.READY) return StandaloneOffer.Blocked(facts.radio)
    val nearby = facts.connectable.filter { board ->
        val seenAtMs = facts.seenAtMs[bleKey(board.bleId.orEmpty())] ?: return@filter false
        facts.nowMs - seenAtMs <= BOARD_SEEN_MS
    }
    return if (nearby.isEmpty()) StandaloneOffer.Hidden else StandaloneOffer.Connect(nearby)
}

internal fun bleKey(bleId: String): String = bleId.uppercase(Locale.US)

@MainThread
internal object StandaloneOfferState {
    val offer = mutableStateOf<StandaloneOffer>(StandaloneOffer.Hidden)
}
