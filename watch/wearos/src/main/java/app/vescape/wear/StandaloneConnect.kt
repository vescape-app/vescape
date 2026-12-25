package app.vescape.wear

import androidx.annotation.MainThread
import androidx.compose.runtime.mutableStateOf
import app.vescape.core.standalone.StandaloneBoard
import java.util.Locale

internal const val PHONE_SILENT_MS = 4_000L
internal const val BOARD_SEEN_MS = 10_000L

private val BLE_ADDRESS = Regex("(?:[0-9A-F]{2}:){5}[0-9A-F]{2}")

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
    val handingOver: Boolean = false,
) {
    private val quietSinceMs = maxOf(watchingSinceMs, lastPhoneFrameAtMs ?: watchingSinceMs)
    val phoneSilent: Boolean get() = nowMs - quietSinceMs >= PHONE_SILENT_MS
    val connectable: List<StandaloneBoard> get() = boards.filter { bleAddress(it.bleId) != null }
    val scanAddresses: Set<String>
        get() = if (riding || handingOver || !phoneSilent || radio != StandaloneRadio.READY) emptySet()
        else connectable.mapNotNullTo(mutableSetOf()) { bleAddress(it.bleId) }
}

/**
 * TODO(watchOS parity): the watchOS Connect rule arrives with its standalone host (#839).
 */
internal fun standaloneOffer(facts: StandaloneConnectFacts): StandaloneOffer {
    if (facts.riding || facts.handingOver || !facts.phoneSilent || facts.connectable.isEmpty()) return StandaloneOffer.Hidden
    if (facts.radio != StandaloneRadio.READY) return StandaloneOffer.Blocked(facts.radio)
    val nearby = facts.connectable.filter { board ->
        val seenAtMs = facts.seenAtMs[bleAddress(board.bleId)] ?: return@filter false
        facts.nowMs - seenAtMs <= BOARD_SEEN_MS
    }
    return if (nearby.isEmpty()) StandaloneOffer.Hidden else StandaloneOffer.Connect(nearby)
}

internal enum class PresenceScanStep { KEEP, STOP, RESTART }

internal fun presenceScanStep(running: Set<String>?, wanted: Set<String>, budgetDelayMs: Long): PresenceScanStep = when {
    wanted.isEmpty() -> PresenceScanStep.STOP
    running == wanted || budgetDelayMs > 0 -> PresenceScanStep.KEEP
    else -> PresenceScanStep.RESTART
}

internal fun bleAddress(bleId: String?): String? = bleId?.uppercase(Locale.US)?.takeIf(BLE_ADDRESS::matches)

@MainThread
internal object StandaloneOfferState {
    val offer = mutableStateOf<StandaloneOffer>(StandaloneOffer.Hidden)
}
