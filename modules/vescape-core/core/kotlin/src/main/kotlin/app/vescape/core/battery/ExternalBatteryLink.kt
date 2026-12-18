package app.vescape.core.battery

import androidx.annotation.MainThread
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler

private const val SETUP_TIMEOUT_MS = 20_000L
private const val MAX_MISSED_REPLIES = 3
private const val QUICK_RETRIES = 5
private const val QUICK_RETRY_DELAY_MS = 1_000L
private const val FIRST_RETRY_DELAY_MS = 5_000L
private const val MAX_RETRY_DELAY_MS = 60_000L
private const val MAX_NEARBY_RETRY_DELAY_MS = 10_000L
private const val NEARBY_RETRIES = 6
private const val LOGGED_FRAMES = 60
private const val RSSI_UNAVAILABLE = 127

/**
 * @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryPhase`
 * @parity /modules/vescape-core/src/index.ts `ExternalBatteryPhase`
 */
enum class ExternalBatteryPhase(val wire: String) {
    IDLE("idle"),
    CONNECTING("connecting"),
    LIVE("live"),
}

/**
 * @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryError`
 * @parity /modules/vescape-core/src/index.ts `ExternalBatteryError`
 */
enum class ExternalBatteryError(val wire: String) {
    BLUETOOTH_UNAVAILABLE("bluetooth-unavailable"),
    CONNECT_FAILED("connect-failed"),
    DISCONNECTED("disconnected"),
    PROFILE_MISSING("profile-missing"),
    TIMEOUT("timeout"),
}

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryTransportListener` */
@MainThread
interface ExternalBatteryTransportListener {
    fun onTransportReady()
    fun onTransportBytes(chunk: ByteArray)
    fun onTransportRssi(rssi: Int)
    fun onTransportClosed(error: ExternalBatteryError)
}

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryTransport` */
@MainThread
interface ExternalBatteryTransport {
    fun connect(listener: ExternalBatteryTransportListener)
    fun write(payload: ByteArray)
    fun readRssi()
    fun disconnect()
}

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryLink` */
@MainThread
class ExternalBatteryLink(
    private val driver: BmsDriver,
    private val transport: ExternalBatteryTransport,
    private val scheduler: Scheduler,
    private val nowMs: () -> Long,
    private val isBoardConnected: () -> Boolean,
    private val log: ExternalBatteryLog,
    private val onChanged: () -> Unit,
) : ExternalBatteryTransportListener {
    var phase = ExternalBatteryPhase.IDLE
        private set
    var error: ExternalBatteryError? = null
        private set
    var reading: BatteryReading? = null
        private set
    var rssi: Int? = null
        private set

    private var reader: BmsReader? = null
    private var missedReplies = 0
    private var quickRetriesLeft = QUICK_RETRIES
    private var nearbyRetriesLeft = NEARBY_RETRIES
    private var retryDelayMs = FIRST_RETRY_DELAY_MS
    private var connectStartedAtMs = 0L
    private var loggedFramesLeft = 0
    private var setupTimeout: Cancellable? = null
    private var replyTimeout: Cancellable? = null
    private var nextPoll: Cancellable? = null
    private var retry: Cancellable? = null

    fun start() {
        if (phase != ExternalBatteryPhase.IDLE && retry == null) return
        loggedFramesLeft = LOGGED_FRAMES
        resetRetries()
        connect(null)
    }

    fun stop() {
        if (phase == ExternalBatteryPhase.IDLE) return
        log.record("external_battery_stopped", mapOf("phase" to phase.wire))
        release()
        publish(ExternalBatteryPhase.IDLE, null)
    }

    override fun onTransportReady() {
        if (phase != ExternalBatteryPhase.CONNECTING || retry != null) return
        reader = driver.newReader()
        missedReplies = 0
        request()
    }

    override fun onTransportBytes(chunk: ByteArray) {
        logFrame("rx", chunk)
        when (val reply = reader?.receive(chunk)) {
            null -> return
            BmsReply.RequestNext -> {
                missedReplies = 0
                request()
            }
            is BmsReply.Cells -> {
                cancelReplyTimeout()
                setupTimeout?.cancel()
                setupTimeout = null
                missedReplies = 0
                resetRetries()
                reading = BatteryReading(nowMs(), reply.voltages)
                if (phase != ExternalBatteryPhase.LIVE) logLive(reply.voltages)
                nextPoll?.cancel()
                nextPoll = scheduler.postDelayed(driver.pollIntervalMs, ::request)
                phase = ExternalBatteryPhase.LIVE
                error = null
                onChanged()
            }
        }
    }

    override fun onTransportRssi(rssi: Int) {
        if (reader == null || rssi == RSSI_UNAVAILABLE) return
        this.rssi = rssi
    }

    override fun onTransportClosed(error: ExternalBatteryError) {
        if (phase == ExternalBatteryPhase.IDLE || retry != null) return
        fail(error)
    }

    private fun connect(retryAfter: ExternalBatteryError?) {
        release()
        publish(ExternalBatteryPhase.CONNECTING, if (retryAfter == null) null else error)
        connectStartedAtMs = nowMs()
        log.record("external_battery_connecting", mapOf("message" to retryAfter?.wire?.let { "retry after $it" }))
        setupTimeout = scheduler.postDelayed(SETUP_TIMEOUT_MS) { fail(ExternalBatteryError.TIMEOUT) }
        transport.connect(this)
    }

    private fun request() {
        val payload = reader?.nextRequest() ?: return
        cancelReplyTimeout()
        replyTimeout = scheduler.postDelayed(driver.replyTimeoutMs, ::onReplyMissed)
        logFrame("tx", payload)
        transport.write(payload)
        transport.readRssi()
    }

    private fun onReplyMissed() {
        missedReplies += 1
        if (phase == ExternalBatteryPhase.LIVE) loggedFramesLeft = LOGGED_FRAMES
        log.record(
            "external_battery_reply_missed",
            mapOf("phase" to phase.wire, "message" to "$missedReplies of $MAX_MISSED_REPLIES", "rssi" to rssi),
        )
        if (missedReplies >= MAX_MISSED_REPLIES) fail(ExternalBatteryError.TIMEOUT) else request()
    }

    private fun fail(error: ExternalBatteryError) {
        val refused = error == ExternalBatteryError.CONNECT_FAILED || error == ExternalBatteryError.DISCONNECTED
        val quick = refused && quickRetriesLeft > 0
        val nearby = refused && !quick && nearbyRetriesLeft > 0 && isBoardConnected()
        val delayMs = when {
            quick -> QUICK_RETRY_DELAY_MS
            nearby -> retryDelayMs.coerceAtMost(MAX_NEARBY_RETRY_DELAY_MS)
            else -> retryDelayMs
        }
        log.record(
            "external_battery_failed",
            mapOf(
                "message" to error.wire,
                "phase" to phase.wire,
                "setup_complete" to (setupTimeout == null),
                "subscribed" to (reader != null),
                "after_ms" to nowMs() - connectStartedAtMs,
                "retry_in_ms" to delayMs,
                "rssi" to rssi,
            ),
        )
        if (phase == ExternalBatteryPhase.LIVE) loggedFramesLeft = LOGGED_FRAMES
        release()
        retry = scheduler.postDelayed(delayMs) { connect(error) }
        if (quick) {
            quickRetriesLeft -= 1
        } else {
            if (nearby) nearbyRetriesLeft -= 1
            retryDelayMs = (retryDelayMs * 2).coerceAtMost(MAX_RETRY_DELAY_MS)
        }
        publish(ExternalBatteryPhase.CONNECTING, if (quick) null else error)
    }

    private fun resetRetries() {
        quickRetriesLeft = QUICK_RETRIES
        nearbyRetriesLeft = NEARBY_RETRIES
        retryDelayMs = FIRST_RETRY_DELAY_MS
    }

    private fun release() {
        setupTimeout?.cancel()
        setupTimeout = null
        cancelReplyTimeout()
        nextPoll?.cancel()
        nextPoll = null
        retry?.cancel()
        retry = null
        reader = null
        rssi = null
        transport.disconnect()
    }

    private fun logFrame(direction: String, bytes: ByteArray) {
        if (loggedFramesLeft == 0) return
        loggedFramesLeft -= 1
        log.record(
            "external_battery_frame",
            mapOf("phase" to direction, "message" to bytes.toLogHex(), "length" to bytes.size),
        )
    }

    private fun logLive(voltages: List<Double>) {
        log.record(
            "external_battery_live",
            mapOf(
                "message" to "${voltages.size} cells",
                "cell_voltages" to voltages.joinToString(" "),
                "after_ms" to nowMs() - connectStartedAtMs,
                "rssi" to rssi,
            ),
        )
    }

    private fun cancelReplyTimeout() {
        replyTimeout?.cancel()
        replyTimeout = null
    }

    private fun publish(phase: ExternalBatteryPhase, error: ExternalBatteryError?) {
        if (this.phase == phase && this.error == error) return
        this.phase = phase
        this.error = error
        onChanged()
    }
}
