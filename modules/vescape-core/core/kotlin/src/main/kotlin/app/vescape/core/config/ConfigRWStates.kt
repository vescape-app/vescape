package app.vescape.core.config

import app.vescape.core.protocol.BoardTransport

// @parity /modules/vescape-core/core/swift/config/ConfigRWStates.swift `ReadContext`
data class ReadContext(
    val opId: String,
    val canId: Int?,
    val transport: BoardTransport,
    val wasPolling: Boolean,
    val appBoardId: String?,
    val fwVersion: String?,
    val refloatBaseVersion: String? = null,
    val refloatVersion: String? = null,
    val fallbackRefloatVersion: String? = null,
)

// @parity /modules/vescape-core/core/swift/config/ConfigRWStates.swift `ConfigWriteIntent`
sealed class ConfigWriteIntent {
    data class Changeset(
        val changes: Map<String, Any?>,
        val source: BoardConfigRevisionSource = BoardConfigRevisionSource.APP,
        val expectedSchemaHash: String? = null,
    ) : ConfigWriteIntent()

    data class Profile(
        val profileId: String,
        val fields: Map<String, Any?>,
    ) : ConfigWriteIntent()
}

// @parity /modules/vescape-core/core/swift/config/ConfigRWStates.swift `WriteContext`
data class WriteContext(
    val opId: String,
    val canId: Int?,
    val transport: BoardTransport,
    val wasPolling: Boolean,
    val intent: ConfigWriteIntent,
    val appBoardId: String?,
    val fwVersion: String?,
    val refloatBaseVersion: String? = null,
    val refloatVersion: String? = null,
)

// @parity /modules/vescape-core/core/swift/config/ConfigRWStates.swift `CachedRefloatSchema`
data class CachedRefloatSchema(
    val boardId: String,
    val refloatVersion: String,
    val packageSignature: Long,
    val schema: RefloatConfigSchema,
) {
    fun matches(refloatVersion: String?, packageSignature: Long): Boolean =
        refloatVersion == this.refloatVersion && packageSignature == this.packageSignature
}

// @parity /modules/vescape-core/core/swift/config/ConfigRWStates.swift `ConfigRWState`
sealed class ConfigRWState {
    object Idle : ConfigRWState()

    data class ReadCollectingXml(
        val ctx: ReadContext,
        val xmlBytes: ByteArray,
        val expectedXmlLength: Int?,
        val nextOffset: Int,
        val retried: Boolean = false,
    ) : ConfigRWState()

    data class ReadAwaitingConfig(
        val ctx: ReadContext,
        val xmlBytes: ByteArray,
        val cachedSchema: CachedRefloatSchema? = null,
    ) : ConfigRWState()

    data class WriteCollectingXml(
        val ctx: WriteContext,
        val xmlBytes: ByteArray,
        val expectedXmlLength: Int?,
        val nextOffset: Int,
        val retried: Boolean = false,
    ) : ConfigRWState()

    data class WriteAwaitingConfig(
        val ctx: WriteContext,
        val xmlBytes: ByteArray,
    ) : ConfigRWState()

    data class WriteAwaitingIdle(
        val ctx: WriteContext,
        val schema: RefloatConfigSchema,
        val originalConfig: ByteArray,
        val patchedConfig: ByteArray,
        val expectedPackageSignature: Long,
        val minRideStateAtMs: Long,
    ) : ConfigRWState()

    data class WriteAwaitingSetAck(
        val ctx: WriteContext,
        val schema: RefloatConfigSchema,
        val originalConfig: ByteArray,
        val patchedConfig: ByteArray,
        val expectedPackageSignature: Long,
    ) : ConfigRWState()

    data class WriteVerifying(
        val ctx: WriteContext,
        val schema: RefloatConfigSchema,
        val originalConfig: ByteArray,
        val patchedConfig: ByteArray,
        val expectedPackageSignature: Long,
    ) : ConfigRWState()
}

// @parity /modules/vescape-core/core/swift/config/ConfigRWStates.swift `ConfigWritePhaseTag`
enum class ConfigWritePhaseTag {
    READING_SCHEMA,
    READING_CONFIG,
    SENDING_WRITE,
    VERIFYING;

    companion object {
        fun of(state: ConfigRWState): ConfigWritePhaseTag = when (state) {
            is ConfigRWState.WriteCollectingXml -> READING_SCHEMA
            is ConfigRWState.WriteAwaitingConfig -> READING_CONFIG
            is ConfigRWState.WriteAwaitingIdle -> SENDING_WRITE
            is ConfigRWState.WriteAwaitingSetAck -> SENDING_WRITE
            is ConfigRWState.WriteVerifying -> VERIFYING
            else -> READING_SCHEMA
        }
    }
}
