package app.vescape.core.lights

import androidx.annotation.MainThread
import app.vescape.core.protocol.BoardLightsGeneration
import app.vescape.core.protocol.BoardLightsState
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.buildLightsControlCommand
import app.vescape.core.protocol.lightsCommandChangesBoardConfig
import app.vescape.core.runtime.Scheduler

/**
 * @parity /modules/vescape-core/core/swift/lights/BoardLightsCoordinator.swift `BoardLightsCoordinator`
 */
@MainThread
class BoardLightsCoordinator(
    scheduler: Scheduler,
    onEchoTimeout: () -> Unit,
    private val onLightsChanged: (BoardLightsState?) -> Unit,
    echoTimeoutMs: Long = LIGHTS_CONFIG_ECHO_TIMEOUT_MS,
) {
    private val legacyGate = LegacyLightsConfigGate(scheduler, onEchoTimeout, echoTimeoutMs)

    var state: BoardLightsState? = null
        private set

    val isEchoPending: Boolean
        get() = legacyGate.isEchoPending

    fun generation(refloatBaseVersion: String?): BoardLightsGeneration =
        BoardLightsGeneration.forBaseVersion(refloatBaseVersion)

    fun setLights(
        enabled: Boolean,
        headlightsEnabled: Boolean,
        commandsTrusted: Boolean,
        transport: BoardTransport?,
        refloatBaseVersion: String?,
        configWriteInFlight: Boolean,
        send: (ByteArray) -> Boolean,
    ): Boolean {
        if (!commandsTrusted) return false
        if (!legacyGate.canSendLights(refloatBaseVersion, configWriteInFlight)) return false
        if (transport == null) return false
        val payload = buildLightsControlCommand(
            transport = transport,
            generation = generation(refloatBaseVersion),
            enabled = enabled,
            headlightsEnabled = headlightsEnabled,
        )
        val sent = send(payload)
        if (sent) legacyGate.onLightsCommandSent(refloatBaseVersion)
        return sent
    }

    fun onLightsEcho(
        lights: BoardLightsState,
        refloatBaseVersion: String?,
        configWriteInFlight: Boolean,
    ): Boolean {
        legacyGate.onLightsEchoReceived()
        state = lights
        onLightsChanged(lights)
        return lightsCommandChangesBoardConfig(refloatBaseVersion) && !configWriteInFlight
    }

    fun syncFromConfig(
        refloatBaseVersion: String?,
        ledsOn: Boolean?,
        headlightsOn: Boolean?,
    ): Boolean {
        if (generation(refloatBaseVersion) == BoardLightsGeneration.Current && state != null) return false
        val enabled = ledsOn ?: return false
        val next = BoardLightsState(enabled = enabled, headlightsEnabled = headlightsOn ?: false)
        if (next == state) return false
        state = next
        onLightsChanged(next)
        return true
    }

    fun resetGate() {
        legacyGate.reset()
    }

    fun clearState() {
        legacyGate.reset()
        state = null
        onLightsChanged(null)
    }
}
