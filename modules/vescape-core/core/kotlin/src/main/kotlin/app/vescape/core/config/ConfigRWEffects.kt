package app.vescape.core.config

// @parity /modules/vescape-core/core/swift/config/ConfigRWEffects.swift
sealed class ConfigRWEffect {
    data class SendFrame(
        val payload: ByteArray,
        val requiresIdleBoard: Boolean = false,
        val minRideStateAtMs: Long? = null,
        val frameTag: String? = null,
    ) : ConfigRWEffect()

    data class ScheduleTimeout(
        val code: RefloatConfigErrorCode,
        val timeoutMs: Long,
    ) : ConfigRWEffect()

    object CancelTimeout : ConfigRWEffect()

    object DemoteWriteBase : ConfigRWEffect()

    data class EmitBoardConfigValues(
        val boardConfigValues: BoardConfigValues,
        val origin: BoardConfigOperationOrigin,
    ) : ConfigRWEffect()

    data class EmitReadComplete(
        val boardConfigValues: BoardConfigValues,
        val resumePolling: Boolean,
        val cachedSchema: CachedRefloatSchema? = null,
    ) : ConfigRWEffect()

    data class EmitReadFailure(
        val code: RefloatConfigErrorCode,
        val message: String,
        val opId: String,
        val resumePolling: Boolean,
        val rawConfig: ByteArray?,
    ) : ConfigRWEffect()

    data class EmitWriteComplete(
        val boardConfigValues: BoardConfigValues,
        val resumePolling: Boolean,
        val origin: BoardConfigOperationOrigin = BoardConfigOperationOrigin.VescapeWrite(),
        val emitBoardConfigValues: Boolean = true,
    ) : ConfigRWEffect()

    data class EmitWriteFailure(
        val code: RefloatConfigErrorCode,
        val message: String,
        val opId: String,
        val resumePolling: Boolean,
        val phase: ConfigWritePhaseTag,
        val rawConfig: ByteArray?,
        val demotedWriteBase: Boolean = false,
    ) : ConfigRWEffect()

    data class DumpDebugBytes(
        val xmlBytes: ByteArray,
        val configBytes: ByteArray,
    ) : ConfigRWEffect()
}
