package app.vescape.core.power

import androidx.annotation.MainThread
import app.vescape.core.config.BoardIdleGate
import app.vescape.core.config.BoardRideState
import app.vescape.core.connection.BoardPhase
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.buildShutdownCommand
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler
import kotlin.math.abs

/**
 * @parity /modules/vescape-core/core/swift/power/BoardPowerOffCoordinator.swift `BoardPowerOffOutcome`
 * @parity /modules/vescape-core/src/index.ts `BoardPowerOffOutcome`
 */
enum class BoardPowerOffOutcome(val wireValue: String) {
    PoweredOff("powered-off"),
    DidNotPowerOff("did-not-power-off"),
    NotConnected("not-connected"),
    NotSupported("not-supported"),
    NotIdle("not-idle"),
    NotTrusted("not-trusted"),
    Busy("busy"),
    SendFailed("send-failed"),
}

private const val POWER_OFF_MIN_VESC_MAJOR = 6
private const val POWER_OFF_MIN_VESC_MINOR = 5
private const val POWER_OFF_V7_MIN_VESC_MAJOR = 7
const val POWER_OFF_MAX_ABS_ERPM = 100
const val POWER_OFF_CONFIRM_TIMEOUT_MS = 10_000L

private val FW_VERSION_REGEX = Regex("""^FW\s+(\d+)\.(\d+)$""", RegexOption.IGNORE_CASE)

private val SUPPORTED_UBOX_V605_PREFIXES = listOf(
    "uboxv2100",
    "uboxsingle100",
    "uboxsingle80",
    "uboxsingle85200",
)

private val SUPPORTED_HW_EXACT = setOf(
    "60",
    "hd60",
    "hd75",
    "edu",
    "m600",
    "mk8",
    "g300",
    "bm60",
    "bm75",
    "z500",
)

private val SUPPORTED_HW_PREFIXES = listOf(
    "thor300",
    "thor301",
    "thor400",
    "lightning400",
    "littlefocerv4",
    "littlefocer4",
    "60mk",
    "6075",
    "60100",
    "75300mkiv",
    "75300mk4",
    "100250mkiii",
    "100250mk3",
    "str500",
    "stormcore60d",
    "stormcore100d",
    "stormcore100s",
    "mksesc75100v2",
    "mksesc75200v2",
    "mksesc84100hp",
    "mksesc84200hp",
    "mksesc100300hp",
    "flipsky6",
    "classic",
    "duet",
    "maxim",
    "minim",
    "pronto",
    "str365",
    "lunam600",
    "dv6pro",
    "gofocdv6pro",
    "gofocg300",
    "jetfleetf6",
    "bmescbm60",
    "bmescbm75",
    "mbot",
    "unity",
)

private fun normalizeHardwareName(hwName: String): String =
    hwName.lowercase().filter { it != ' ' && it != '_' && it != '-' }

/**
 * @parity /modules/vescape-core/core/swift/power/BoardPowerOffCoordinator.swift `supportsBoardPowerOff`
 */
fun supportsBoardPowerOff(vescFirmwareVersion: String?): Boolean {
    val raw = vescFirmwareVersion?.trim()?.takeIf { it.isNotEmpty() } ?: return false
    val parts = raw.split(" · ")
    val versionMatch = FW_VERSION_REGEX.matchEntire(parts[0].trim()) ?: return false
    val major = versionMatch.groupValues[1].toIntOrNull() ?: return false
    val minor = versionMatch.groupValues[2].toIntOrNull() ?: return false
    if (major < POWER_OFF_MIN_VESC_MAJOR || (major == POWER_OFF_MIN_VESC_MAJOR && minor < POWER_OFF_MIN_VESC_MINOR)) {
        return false
    }
    val hwName = parts.getOrNull(1)?.trim()?.takeIf { it.isNotEmpty() } ?: return false
    val normalized = normalizeHardwareName(hwName)
    if (normalized.startsWith("ubox")) {
        return major >= POWER_OFF_V7_MIN_VESC_MAJOR ||
            SUPPORTED_UBOX_V605_PREFIXES.any { normalized.startsWith(it) }
    }
    if (normalized.startsWith("maximp")) return major >= POWER_OFF_V7_MIN_VESC_MAJOR
    if (normalized.startsWith("ennoid") && normalized.contains("mk8")) return true
    if (normalized in SUPPORTED_HW_EXACT) return true
    return SUPPORTED_HW_PREFIXES.any { normalized.startsWith(it) }
}

/**
 * @parity /modules/vescape-core/core/swift/power/BoardPowerOffCoordinator.swift `BoardPowerOffCoordinator`
 */
@MainThread
class BoardPowerOffCoordinator(
    private val scheduler: Scheduler,
    private val confirmTimeoutMs: Long = POWER_OFF_CONFIRM_TIMEOUT_MS,
) {
    private var pendingCompletion: ((BoardPowerOffOutcome) -> Unit)? = null
    private var timeoutHandle: Cancellable? = null

    val isPending: Boolean
        get() = pendingCompletion != null

    fun requestPowerOff(
        phase: BoardPhase,
        firmwareVersion: String?,
        commandsTrusted: Boolean,
        transport: BoardTransport?,
        configWriteInFlight: Boolean,
        rideState: BoardRideState?,
        erpm: Int?,
        nowMs: Long,
        send: (ByteArray) -> Boolean,
        onComplete: (BoardPowerOffOutcome) -> Unit,
    ) {
        if (pendingCompletion != null) {
            onComplete(BoardPowerOffOutcome.Busy)
            return
        }
        if (phase != BoardPhase.Connected || transport == null) {
            onComplete(BoardPowerOffOutcome.NotConnected)
            return
        }
        if (!supportsBoardPowerOff(firmwareVersion)) {
            onComplete(BoardPowerOffOutcome.NotSupported)
            return
        }
        if (!commandsTrusted) {
            onComplete(BoardPowerOffOutcome.NotTrusted)
            return
        }
        if (configWriteInFlight) {
            onComplete(BoardPowerOffOutcome.Busy)
            return
        }
        val idleBlock = BoardIdleGate.blockReason(rideState, BoardIdleGate.freshSinceMs(nowMs))
        if (idleBlock != null || erpm == null || abs(erpm) > POWER_OFF_MAX_ABS_ERPM) {
            onComplete(BoardPowerOffOutcome.NotIdle)
            return
        }
        val sent = send(buildShutdownCommand(transport))
        if (!sent) {
            onComplete(BoardPowerOffOutcome.SendFailed)
            return
        }
        pendingCompletion = onComplete
        timeoutHandle = scheduler.postDelayed(confirmTimeoutMs) {
            timeoutHandle = null
            val completion = pendingCompletion ?: return@postDelayed
            pendingCompletion = null
            completion(BoardPowerOffOutcome.DidNotPowerOff)
        }
    }

    fun consumeExpectedDisconnect(): Boolean {
        val completion = pendingCompletion ?: return false
        pendingCompletion = null
        timeoutHandle?.cancel()
        timeoutHandle = null
        completion(BoardPowerOffOutcome.PoweredOff)
        return true
    }

    fun cancel(outcome: BoardPowerOffOutcome = BoardPowerOffOutcome.NotConnected) {
        timeoutHandle?.cancel()
        timeoutHandle = null
        val completion = pendingCompletion ?: return
        pendingCompletion = null
        completion(outcome)
    }
}
