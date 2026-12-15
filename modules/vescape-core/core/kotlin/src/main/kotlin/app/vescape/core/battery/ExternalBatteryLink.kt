package app.vescape.core.battery

import androidx.annotation.MainThread
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.Scheduler

private const val SETUP_TIMEOUT_MS = 20_000L
private const val MAX_MISSED_REPLIES = 3
private const val FIRST_RETRY_DELAY_MS = 5_000L
private const val MAX_RETRY_DELAY_MS = 60_000L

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
    fun onTransportClosed(error: ExternalBatteryError)
}

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryTransport` */
@MainThread
interface ExternalBatteryTransport {
    fun connect(listener: ExternalBatteryTransportListener)
    fun write(payload: ByteArray)
    fun disconnect()
}

/** @parity /modules/vescape-core/core/swift/battery/ExternalBatteryLink.swift `ExternalBatteryLink` */
@MainThread
class ExternalBatteryLink(
    private val driver: BmsDriver,
    private val transport: ExternalBatteryTransport,
    private val scheduler: Scheduler,
    private val nowMs: () -> Long,
    private val onChanged: () -> Unit,
) : ExternalBatteryTransportListener {
    var phase = ExternalBatteryPhase.IDLE
        private set
    var error: ExternalBatteryError? = null
        private set
    var reading: BatteryReading? = null
        private set

    private var reader: BmsReader? = null
    private var missedReplies = 0
    private var retryDelayMs = FIRST_RETRY_DELAY_MS
    private var setupTimeout: Cancellable? = null
    private var replyTimeout: Cancellable? = null
    private var nextPoll: Cancellable? = null
    private var retry: Cancellable? = null

    fun start() {
        if (phase != ExternalBatteryPhase.IDLE && retry == null) return
        retryDelayMs = FIRST_RETRY_DELAY_MS
        connect()
    }

    fun stop() {
        if (phase == ExternalBatteryPhase.IDLE) return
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
                retryDelayMs = FIRST_RETRY_DELAY_MS
                reading = BatteryReading(nowMs(), reply.voltages)
                nextPoll?.cancel()
                nextPoll = scheduler.postDelayed(driver.pollIntervalMs, ::request)
                phase = ExternalBatteryPhase.LIVE
                error = null
                onChanged()
            }
        }
    }

    override fun onTransportClosed(error: ExternalBatteryError) {
        if (phase == ExternalBatteryPhase.IDLE || retry != null) return
        fail(error)
    }

    private fun connect() {
        release()
        publish(ExternalBatteryPhase.CONNECTING, error)
        setupTimeout = scheduler.postDelayed(SETUP_TIMEOUT_MS) { fail(ExternalBatteryError.TIMEOUT) }
        transport.connect(this)
    }

    private fun request() {
        val payload = reader?.nextRequest() ?: return
        cancelReplyTimeout()
        replyTimeout = scheduler.postDelayed(driver.replyTimeoutMs, ::onReplyMissed)
        transport.write(payload)
    }

    private fun onReplyMissed() {
        missedReplies += 1
        if (missedReplies >= MAX_MISSED_REPLIES) fail(ExternalBatteryError.TIMEOUT) else request()
    }

    private fun fail(error: ExternalBatteryError) {
        release()
        retry = scheduler.postDelayed(retryDelayMs, ::connect)
        retryDelayMs = (retryDelayMs * 2).coerceAtMost(MAX_RETRY_DELAY_MS)
        publish(ExternalBatteryPhase.CONNECTING, error)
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
        transport.disconnect()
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
