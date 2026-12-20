package app.vescape.core.config

import org.junit.Assert.assertArrayEquals
import app.vescape.core.protocol.COMM_FORWARD_CAN
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_GET_CUSTOM_CONFIG
import app.vescape.core.protocol.COMM_GET_CUSTOM_CONFIG_XML
import app.vescape.core.protocol.COMM_SET_CUSTOM_CONFIG
import app.vescape.core.protocol.REFLOAT_GET_INFO
import app.vescape.core.protocol.REFLOAT_MAGIC
import app.vescape.core.protocol.BoardTransport
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class ConfigRWFsmTest {
    private val canId: Int? = 7
    private val opId = "op-1"

    private val schemaXml = """
        <CustomConfiguration>
          <params>
            <param name="kp" type="float" min="0" max="100" />
          </params>
        </CustomConfiguration>
    """.trimIndent().encodeToByteArray()

    private val configBytes: ByteArray = ByteBuffer.allocate(4)
        .order(ByteOrder.BIG_ENDIAN)
        .putFloat(12.5f)
        .array()

    private val profileFields = mapOf<String, Any>("kp" to 33.0)

    @Test
    fun `read happy path emits snapshot via two xml chunks then config`() {
        val (afterStart, startEffects) = ConfigRWFsm.apply(
            ConfigRWState.Idle,
            startRead(canId, wasPolling = true),
        )
        assertTrue(afterStart is ConfigRWState.ReadCollectingXml)
        assertTimeoutScheduled(startEffects, RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT)
        assertSendFrame(startEffects)

        val (afterInfo, infoEffects) = ConfigRWFsm.apply(
            afterStart,
            ConfigRWEvent.InfoPayloadReceived(buildInfoV1Payload(12)),
        )
        assertTrue(infoEffects.isEmpty())

        val firstHalf = schemaXml.copyOfRange(0, schemaXml.size / 2)
        val secondHalf = schemaXml.copyOfRange(schemaXml.size / 2, schemaXml.size)

        val (afterFirst, firstEffects) = ConfigRWFsm.apply(
            afterInfo,
            ConfigRWEvent.XmlPayloadReceived(
                buildXmlChunkPayload(schemaXml.size, 0, firstHalf),
            ),
        )
        assertTrue(afterFirst is ConfigRWState.ReadCollectingXml)
        assertTimeoutScheduled(firstEffects, RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT)

        val (afterSecond, secondEffects) = ConfigRWFsm.apply(
            afterFirst,
            ConfigRWEvent.XmlPayloadReceived(
                buildXmlChunkPayload(schemaXml.size, firstHalf.size, secondHalf),
            ),
        )
        assertTrue(afterSecond is ConfigRWState.ReadAwaitingConfig)
        assertTimeoutScheduled(secondEffects, RefloatConfigErrorCode.CONFIG_READ_TIMEOUT)

        val (afterConfig, configEffects) = ConfigRWFsm.apply(
            afterSecond,
            ConfigRWEvent.ConfigBytesPayloadReceived(
                buildConfigBytesPayload(configBytes),
                capturedAtMs = 12345L,
            ),
        )
        assertSame(ConfigRWState.Idle, afterConfig)
        val complete = configEffects.filterIsInstance<ConfigRWEffect.EmitReadComplete>().single()
        assertEquals(12345L, complete.boardConfigValues.capturedAtMs)
        assertTrue(complete.resumePolling)
        assertEquals(4, complete.boardConfigValues.writeBase?.rawConfig?.size)
        assertEquals("3.0", complete.boardConfigValues.refloatBaseVersion)
    }

    @Test
    fun `cached schema reads only info and config when version and signature still match`() {
        val cached = cachedSchemaFromFullRead()

        val (afterStart, startEffects) = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = true, cached))
        assertTrue(afterStart is ConfigRWState.ReadAwaitingConfig)
        assertTimeoutScheduled(startEffects, RefloatConfigErrorCode.CONFIG_READ_TIMEOUT)
        assertEquals(listOf(COMM_CUSTOM_APP_DATA, COMM_GET_CUSTOM_CONFIG), sentCommands(startEffects))

        val (afterInfo, _) = ConfigRWFsm.apply(afterStart, ConfigRWEvent.InfoPayloadReceived(buildInfoV1Payload(12)))
        val (afterConfig, configEffects) = ConfigRWFsm.apply(
            afterInfo,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), capturedAtMs = 777L),
        )

        assertSame(ConfigRWState.Idle, afterConfig)
        val complete = configEffects.filterIsInstance<ConfigRWEffect.EmitReadComplete>().single()
        assertSame(cached.schema, complete.boardConfigValues.writeBase?.schema)
        assertEquals(12.5, complete.boardConfigValues.values["kp"] as Double, 0.0001)
    }

    @Test
    fun `cached schema falls back to a full xml read when the package signature changed`() {
        val cached = cachedSchemaFromFullRead().copy(packageSignature = 1L)

        val (afterStart, _) = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = true, cached))
        val (afterInfo, _) = ConfigRWFsm.apply(afterStart, ConfigRWEvent.InfoPayloadReceived(buildInfoV1Payload(12)))
        val (afterConfig, configEffects) = ConfigRWFsm.apply(
            afterInfo,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), capturedAtMs = 777L),
        )

        assertTrue(afterConfig is ConfigRWState.ReadCollectingXml)
        assertEquals(0, (afterConfig as ConfigRWState.ReadCollectingXml).nextOffset)
        assertTimeoutScheduled(configEffects, RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT)
        assertEquals(listOf(COMM_GET_CUSTOM_CONFIG_XML), sentCommands(configEffects))
        assertTrue(configEffects.none { it is ConfigRWEffect.EmitReadComplete })
    }

    @Test
    fun `cached schema falls back to a full xml read when info never answered`() {
        val cached = cachedSchemaFromFullRead()

        val (afterStart, _) = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = true, cached))
        val (afterConfig, configEffects) = ConfigRWFsm.apply(
            afterStart,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), capturedAtMs = 777L),
        )

        assertTrue(afterConfig is ConfigRWState.ReadCollectingXml)
        assertEquals(listOf(COMM_GET_CUSTOM_CONFIG_XML), sentCommands(configEffects))
        assertTrue(configEffects.none { it is ConfigRWEffect.EmitReadComplete })
    }

    @Test
    fun `cached schema for another board is ignored`() {
        val cached = cachedSchemaFromFullRead().copy(boardId = "board-2")

        val (afterStart, startEffects) = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = true, cached))

        assertTrue(afterStart is ConfigRWState.ReadCollectingXml)
        assertEquals(listOf(COMM_CUSTOM_APP_DATA, COMM_GET_CUSTOM_CONFIG_XML), sentCommands(startEffects))
    }

    @Test
    fun `read falls back to connection refloat version when info never arrives`() {
        val start = startRead(canId, wasPolling = true).copy(
            refloatBaseVersion = null,
            fallbackRefloatVersion = "Refloat 3.0.7",
        )
        val (afterStart, _) = ConfigRWFsm.apply(ConfigRWState.Idle, start)
        val (afterXml, _) = ConfigRWFsm.apply(
            afterStart,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml)),
        )
        val (afterConfig, effects) = ConfigRWFsm.apply(
            afterXml,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), capturedAtMs = 999L),
        )
        assertSame(ConfigRWState.Idle, afterConfig)
        val complete = effects.filterIsInstance<ConfigRWEffect.EmitReadComplete>().single()
        assertEquals("Refloat 3.0.7", complete.boardConfigValues.refloatVersion)
        assertEquals("3.0.7", complete.boardConfigValues.refloatBaseVersion)
        assertEquals(null, complete.cachedSchema)
    }

    private fun cachedSchemaFromFullRead(): CachedRefloatSchema {
        val (afterStart, _) = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = true))
        val (afterInfo, _) = ConfigRWFsm.apply(afterStart, ConfigRWEvent.InfoPayloadReceived(buildInfoV1Payload(12)))
        val (afterXml, _) = ConfigRWFsm.apply(
            afterInfo,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml)),
        )
        val (_, effects) = ConfigRWFsm.apply(
            afterXml,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), capturedAtMs = 1L),
        )
        val values = effects.filterIsInstance<ConfigRWEffect.EmitReadComplete>().single().boardConfigValues
        return CachedRefloatSchema(
            boardId = values.boardId!!,
            refloatVersion = values.refloatVersion!!,
            packageSignature = values.writeBase!!.packageSignature,
            schema = values.writeBase!!.schema,
        )
    }

    private fun sentCommands(effects: List<ConfigRWEffect>): List<Int> =
        effects.filterIsInstance<ConfigRWEffect.SendFrame>().map { it.payload[2].toInt() and 0xFF }

    @Test
    fun `write happy path runs schema config setAck verify and emits snapshot`() {
        val (afterStart, _) = ConfigRWFsm.apply(
            ConfigRWState.Idle,
            startWrite(canId, wasPolling = false),
        )
        assertTrue(afterStart is ConfigRWState.WriteCollectingXml)

        val (afterSchema, _) = ConfigRWFsm.apply(
            afterStart,
            ConfigRWEvent.XmlPayloadReceived(
                buildXmlChunkPayload(schemaXml.size, 0, schemaXml),
            ),
        )
        assertTrue(afterSchema is ConfigRWState.WriteAwaitingConfig)

        val (afterConfig, configEffects) = ConfigRWFsm.apply(
            afterSchema,
            ConfigRWEvent.ConfigBytesPayloadReceived(
                buildConfigBytesPayload(configBytes),
                capturedAtMs = 1L,
            ),
        )
        assertTrue(afterConfig is ConfigRWState.WriteAwaitingIdle)
        val freshEmit = configEffects.filterIsInstance<ConfigRWEffect.EmitBoardConfigValues>().single()
        assertEquals(BoardConfigOperationOrigin.FreshRead, freshEmit.origin)
        assertEquals(12.5, freshEmit.boardConfigValues.number("kp"))

        val (afterIdle, idleEffects) = ConfigRWFsm.apply(
            afterConfig,
            ConfigRWEvent.RideStateReceived(BoardRideState(state = 0, switchState = 0, receivedAtMs = 10L), nowMs = 10L),
        )
        assertTrue(afterIdle is ConfigRWState.WriteAwaitingSetAck)
        val sentFrame = idleEffects.filterIsInstance<ConfigRWEffect.SendFrame>().single()
        assertTrue(
            "set custom config frame expected",
            sentFrame.payload.size >= 4 &&
                sentFrame.payload[2].toInt() and 0xff == COMM_SET_CUSTOM_CONFIG,
        )
        assertEquals(0x12, sentFrame.payload[4].toInt() and 0xff)
        assertEquals(0x34, sentFrame.payload[5].toInt() and 0xff)
        assertEquals(0x56, sentFrame.payload[6].toInt() and 0xff)
        assertEquals(0x78, sentFrame.payload[7].toInt() and 0xff)
        val patchedConfig = (afterIdle as ConfigRWState.WriteAwaitingSetAck).patchedConfig
        val patchedKp = ByteBuffer.wrap(patchedConfig).order(ByteOrder.BIG_ENDIAN).float
        assertEquals(33.0f, patchedKp, 0.001f)

        val (afterAck, ackEffects) = ConfigRWFsm.apply(
            afterIdle,
            ConfigRWEvent.SetConfigResponseReceived(buildSetAckPayload()),
        )
        assertTrue(afterAck is ConfigRWState.WriteVerifying)
        assertTimeoutScheduled(ackEffects, RefloatConfigErrorCode.CONFIG_READ_TIMEOUT)

        val (afterVerify, verifyEffects) = ConfigRWFsm.apply(
            afterAck,
            ConfigRWEvent.ConfigBytesPayloadReceived(
                buildConfigBytesPayload(patchedConfig),
                capturedAtMs = 999L,
            ),
        )
        assertSame(ConfigRWState.Idle, afterVerify)
        val complete = verifyEffects.filterIsInstance<ConfigRWEffect.EmitWriteComplete>().single()
        assertEquals(999L, complete.boardConfigValues.capturedAtMs)
    }

    @Test
    fun `lost XML chunk can recover and a delayed duplicate is ignored`() {
        var state = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = true)).first
        val first = ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml.copyOfRange(0, 10)))
        state = ConfigRWFsm.apply(state, first).first
        state = ConfigRWFsm.apply(state, ConfigRWEvent.Timeout(RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT)).first
        val (unchanged, effects) = ConfigRWFsm.apply(state, first)
        assertSame(state, unchanged)
        assertTrue(effects.isEmpty())
        val (recovered, _) = ConfigRWFsm.apply(state, ConfigRWEvent.XmlPayloadReceived(
            buildXmlChunkPayload(schemaXml.size, 10, schemaXml.copyOfRange(10, schemaXml.size)),
        ))
        assertTrue(recovered is ConfigRWState.ReadAwaitingConfig)
        assertArrayEquals(schemaXml, (recovered as ConfigRWState.ReadAwaitingConfig).xmlBytes)
    }

    @Test
    fun `schema timeout retries once then returns CONFIG_SCHEMA_TIMEOUT`() {
        val (state, _) = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = true))
        val (retry, retryEffects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.Timeout(RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT),
        )
        assertTrue(retry is ConfigRWState.ReadCollectingXml)
        assertEquals(1, retryEffects.filterIsInstance<ConfigRWEffect.SendFrame>().size)
        val (next, effects) = ConfigRWFsm.apply(
            retry,
            ConfigRWEvent.Timeout(RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT),
        )
        assertSame(ConfigRWState.Idle, next)
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitReadFailure>().single()
        assertEquals(RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT, failure.code)
        assertTrue(failure.resumePolling)
    }

    @Test
    fun `read timeout while waiting for config returns failure`() {
        var state: ConfigRWState = ConfigRWState.Idle
        state = ConfigRWFsm.apply(state, startRead(canId, wasPolling = false)).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml)),
        ).first
        val (next, effects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.Timeout(RefloatConfigErrorCode.CONFIG_READ_TIMEOUT),
        )
        assertSame(ConfigRWState.Idle, next)
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitReadFailure>().single()
        assertEquals(RefloatConfigErrorCode.CONFIG_READ_TIMEOUT, failure.code)
    }

    @Test
    fun `write timeout while awaiting set ack reports SENDING_WRITE phase`() {
        var state: ConfigRWState = ConfigRWState.Idle
        state = ConfigRWFsm.apply(state, startWrite(canId, wasPolling = true)).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml)),
        ).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), 0L),
        ).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.RideStateReceived(BoardRideState(state = 0, switchState = 0, receivedAtMs = 1L), nowMs = 1L),
        ).first
        val (next, effects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.Timeout(RefloatConfigErrorCode.CONFIG_WRITE_TIMEOUT),
        )
        assertSame(ConfigRWState.Idle, next)
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitWriteFailure>().single()
        assertEquals(RefloatConfigErrorCode.CONFIG_WRITE_TIMEOUT, failure.code)
        assertEquals(ConfigWritePhaseTag.SENDING_WRITE, failure.phase)
        assertNotNull(failure.rawConfig)
    }

    @Test
    fun `set config failure surfaces CONFIG_WRITE_FAILED`() {
        var state: ConfigRWState = ConfigRWState.Idle
        state = ConfigRWFsm.apply(state, startWrite(canId, wasPolling = false)).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml)),
        ).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), 0L),
        ).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.RideStateReceived(BoardRideState(state = 0, switchState = 0, receivedAtMs = 1L), nowMs = 1L),
        ).first

        val bogus = byteArrayOf(
            COMM_GET_CUSTOM_CONFIG.toByte(),
            0,
        )
        val (next, effects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.SetConfigResponseReceived(bogus),
        )
        assertSame(ConfigRWState.Idle, next)
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitWriteFailure>().single()
        assertEquals(RefloatConfigErrorCode.CONFIG_WRITE_FAILED, failure.code)
        assertEquals(ConfigWritePhaseTag.SENDING_WRITE, failure.phase)
    }

    @Test
    fun `payload received while idle is ignored without effects`() {
        val (next, effects) = ConfigRWFsm.apply(
            ConfigRWState.Idle,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml)),
        )
        assertSame(ConfigRWState.Idle, next)
        assertTrue(effects.isEmpty())
    }

    @Test
    fun `unexpected confInd surfaces UNEXPECTED_CONFIG_RESPONSE`() {
        var state: ConfigRWState = ConfigRWState.Idle
        state = ConfigRWFsm.apply(state, startRead(canId, wasPolling = false)).first

        val payload = buildXmlChunkPayloadWithConfInd(
            confInd = 9,
            totalLength = schemaXml.size,
            offset = 0,
            chunk = schemaXml,
        )

        val (next, effects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.XmlPayloadReceived(payload),
        )
        assertSame(ConfigRWState.Idle, next)
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitReadFailure>().single()
        assertEquals(RefloatConfigErrorCode.UNEXPECTED_CONFIG_RESPONSE, failure.code)
        assertNull(failure.rawConfig)
    }

    @Test
    fun `session terminated mid-read emits BOARD_NOT_CONNECTED with resumePolling false`() {
        var state: ConfigRWState = ConfigRWState.Idle
        state = ConfigRWFsm.apply(state, startRead(canId, wasPolling = true)).first
        val (next, effects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.SessionTerminated("disconnected"),
        )
        assertSame(ConfigRWState.Idle, next)
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitReadFailure>().single()
        assertEquals(RefloatConfigErrorCode.BOARD_NOT_CONNECTED, failure.code)
        assertEquals(false, failure.resumePolling)
    }

    @Test
    fun `unsupported schema bytes trigger UNSUPPORTED_SCHEMA failure and debug dump`() {
        var state: ConfigRWState = ConfigRWState.Idle
        state = ConfigRWFsm.apply(state, startRead(canId, wasPolling = false)).first
        val brokenXml = "<not-config-xml>".encodeToByteArray()
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(brokenXml.size, 0, brokenXml)),
        ).first
        val (next, effects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), 0L),
        )
        assertSame(ConfigRWState.Idle, next)
        assertTrue(effects.any { it is ConfigRWEffect.DumpDebugBytes })
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitReadFailure>().single()
        assertEquals(RefloatConfigErrorCode.UNSUPPORTED_SCHEMA, failure.code)
    }

    @Test
    fun `set ack response received while idle is ignored`() {
        val (next, effects) = ConfigRWFsm.apply(
            ConfigRWState.Idle,
            ConfigRWEvent.SetConfigResponseReceived(buildSetAckPayload()),
        )
        assertSame(ConfigRWState.Idle, next)
        assertTrue(effects.isEmpty())
    }

    @Test
    fun `start read while non-idle is ignored`() {
        val (state, _) = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = false))
        val (next, effects) = ConfigRWFsm.apply(state, startRead(canId, wasPolling = false))
        assertSame(state, next)
        assertTrue(effects.isEmpty())
    }

    @Test
    fun `verifier mismatch surfaces CONFIG_VERIFY_FAILED`() {
        var state: ConfigRWState = ConfigRWState.Idle
        state = ConfigRWFsm.apply(state, startWrite(canId, wasPolling = false)).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml)),
        ).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(configBytes), 0L),
        ).first
        state = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.RideStateReceived(BoardRideState(state = 0, switchState = 0, receivedAtMs = 1L), nowMs = 1L),
        ).first
        state = ConfigRWFsm.apply(state, ConfigRWEvent.SetConfigResponseReceived(buildSetAckPayload())).first

        val tampered = ByteBuffer.allocate(4)
            .order(ByteOrder.BIG_ENDIAN)
            .putFloat(99.0f)
            .array()
        val (next, effects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.ConfigBytesPayloadReceived(buildConfigBytesPayload(tampered), 0L),
        )
        assertSame(ConfigRWState.Idle, next)
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitWriteFailure>().single()
        assertEquals(RefloatConfigErrorCode.CONFIG_VERIFY_FAILED, failure.code)
        assertEquals(ConfigWritePhaseTag.VERIFYING, failure.phase)
    }

    @Test
    fun `write ignores duplicate and out-of-order XML chunks and retries once on timeout`() {
        var state = ConfigRWFsm.apply(ConfigRWState.Idle, startWrite(canId, wasPolling = true)).first
        val firstChunk = ConfigRWEvent.XmlPayloadReceived(
            buildXmlChunkPayload(schemaXml.size, 0, schemaXml.copyOfRange(0, 10)),
        )
        state = ConfigRWFsm.apply(state, firstChunk).first

        val (afterDup, dupEffects) = ConfigRWFsm.apply(state, firstChunk)
        assertSame(state, afterDup)
        assertTrue(dupEffects.isEmpty())

        val outOfOrder = ConfigRWEvent.XmlPayloadReceived(
            buildXmlChunkPayload(schemaXml.size, 20, schemaXml.copyOfRange(20, schemaXml.size)),
        )
        val (afterOutOfOrder, outOfOrderEffects) = ConfigRWFsm.apply(state, outOfOrder)
        assertSame(state, afterOutOfOrder)
        assertTrue(outOfOrderEffects.isEmpty())

        val (afterRetry, retryEffects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.Timeout(RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT),
        )
        assertTrue(afterRetry is ConfigRWState.WriteCollectingXml)
        assertEquals(1, retryEffects.filterIsInstance<ConfigRWEffect.SendFrame>().size)

        val (recovered, _) = ConfigRWFsm.apply(
            afterRetry,
            ConfigRWEvent.XmlPayloadReceived(
                buildXmlChunkPayload(schemaXml.size, 10, schemaXml.copyOfRange(10, schemaXml.size)),
            ),
        )
        assertTrue(recovered is ConfigRWState.WriteAwaitingConfig)
        assertArrayEquals(schemaXml, (recovered as ConfigRWState.WriteAwaitingConfig).xmlBytes)
    }

    @Test
    fun `write schema timeout retries once then returns CONFIG_SCHEMA_TIMEOUT`() {
        val (state, _) = ConfigRWFsm.apply(ConfigRWState.Idle, startWrite(canId, wasPolling = true))
        val (retry, retryEffects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.Timeout(RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT),
        )
        assertTrue(retry is ConfigRWState.WriteCollectingXml)
        assertEquals(1, retryEffects.filterIsInstance<ConfigRWEffect.SendFrame>().size)

        val (next, effects) = ConfigRWFsm.apply(
            retry,
            ConfigRWEvent.Timeout(RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT),
        )
        assertSame(ConfigRWState.Idle, next)
        val failure = effects.filterIsInstance<ConfigRWEffect.EmitWriteFailure>().single()
        assertEquals(RefloatConfigErrorCode.CONFIG_SCHEMA_TIMEOUT, failure.code)
        assertEquals(ConfigWritePhaseTag.READING_SCHEMA, failure.phase)
        assertTrue(failure.resumePolling)
    }

    @Test
    fun `wrapped reply from another CAN id is ignored while unwrapped reply on CAN succeeds`() {
        val (state, _) = ConfigRWFsm.apply(ConfigRWState.Idle, startRead(canId, wasPolling = false))
        val wrongCanXml = buildXmlChunkPayloadForCan(9, schemaXml.size, 0, schemaXml)
        val (afterWrong, wrongEffects) = ConfigRWFsm.apply(state, ConfigRWEvent.XmlPayloadReceived(wrongCanXml))
        assertSame(state, afterWrong)
        assertTrue(wrongEffects.isEmpty())

        val unwrappedXml = buildUnwrappedXmlChunkPayload(schemaXml.size, 0, schemaXml)
        val (afterUnwrapped, _) = ConfigRWFsm.apply(afterWrong, ConfigRWEvent.XmlPayloadReceived(unwrappedXml))
        assertTrue(afterUnwrapped is ConfigRWState.ReadAwaitingConfig)
    }

    @Test
    fun `wrapped reply on direct transport is ignored`() {
        val directRead = ConfigRWEvent.StartRead(
            opId = opId,
            canId = null,
            transport = BoardTransport.Direct,
            wasPolling = false,
            appBoardId = "board-1",
            fwVersion = "fw-test",
            refloatBaseVersion = "3.0",
        )
        val (state, _) = ConfigRWFsm.apply(ConfigRWState.Idle, directRead)
        val (afterWrapped, effects) = ConfigRWFsm.apply(
            state,
            ConfigRWEvent.XmlPayloadReceived(buildXmlChunkPayload(schemaXml.size, 0, schemaXml)),
        )
        assertSame(state, afterWrapped)
        assertTrue(effects.isEmpty())
    }

    private fun startRead(
        canId: Int?,
        wasPolling: Boolean,
        cachedSchema: CachedRefloatSchema? = null,
    ): ConfigRWEvent.StartRead =
        ConfigRWEvent.StartRead(
            opId = opId,
            canId = canId,
            transport = BoardTransport.Can(canId ?: 0),
            wasPolling = wasPolling,
            appBoardId = "board-1",
            fwVersion = "fw-test",
            refloatBaseVersion = "3.0",
            cachedSchema = cachedSchema,
        )

    private fun startWrite(canId: Int?, wasPolling: Boolean): ConfigRWEvent.StartWrite =
        ConfigRWEvent.StartWrite(
            opId = opId,
            canId = canId,
            transport = BoardTransport.Can(canId ?: 0),
            wasPolling = wasPolling,
            intent = ConfigWriteIntent.Profile("profile-1", profileFields),
            appBoardId = "board-1",
            fwVersion = "fw-test",
            refloatBaseVersion = "3.0",
            refloatVersion = null,
            writeBase = null,
        )

    private fun assertTimeoutScheduled(
        effects: List<ConfigRWEffect>,
        expected: RefloatConfigErrorCode,
    ) {
        val timeout = effects.filterIsInstance<ConfigRWEffect.ScheduleTimeout>().firstOrNull()
            ?: fail("Expected ScheduleTimeout effect for $expected").let { return }
        assertEquals(expected, timeout.code)
    }

    private fun assertSendFrame(effects: List<ConfigRWEffect>) {
        assertTrue(
            "Expected SendFrame effect",
            effects.any { it is ConfigRWEffect.SendFrame },
        )
    }

    private fun buildXmlChunkPayloadForCan(
        replyCanId: Int,
        totalLength: Int,
        offset: Int,
        chunk: ByteArray,
    ): ByteArray = ByteBuffer.allocate(12 + chunk.size)
        .order(ByteOrder.BIG_ENDIAN)
        .put(COMM_FORWARD_CAN.toByte())
        .put(replyCanId.toByte())
        .put(COMM_GET_CUSTOM_CONFIG_XML.toByte())
        .put(0.toByte())
        .putInt(totalLength)
        .putInt(offset)
        .put(chunk)
        .array()

    private fun buildUnwrappedXmlChunkPayload(
        totalLength: Int,
        offset: Int,
        chunk: ByteArray,
    ): ByteArray = ByteBuffer.allocate(10 + chunk.size)
        .order(ByteOrder.BIG_ENDIAN)
        .put(COMM_GET_CUSTOM_CONFIG_XML.toByte())
        .put(0.toByte())
        .putInt(totalLength)
        .putInt(offset)
        .put(chunk)
        .array()

    private fun buildXmlChunkPayload(totalLength: Int, offset: Int, chunk: ByteArray): ByteArray =
        buildXmlChunkPayloadWithConfInd(0, totalLength, offset, chunk)

    private fun buildXmlChunkPayloadWithConfInd(
        confInd: Int,
        totalLength: Int,
        offset: Int,
        chunk: ByteArray,
    ): ByteArray {
        val buf = ByteBuffer.allocate(12 + chunk.size)
            .order(ByteOrder.BIG_ENDIAN)
            .put(COMM_FORWARD_CAN.toByte())
            .put((canId ?: 0).toByte())
            .put(COMM_GET_CUSTOM_CONFIG_XML.toByte())
            .put(confInd.toByte())
            .putInt(totalLength)
            .putInt(offset)
            .put(chunk)
        return buf.array()
    }

    private fun buildConfigBytesPayload(config: ByteArray): ByteArray {
        val buf = ByteBuffer.allocate(8 + config.size)
            .order(ByteOrder.BIG_ENDIAN)
            .put(COMM_FORWARD_CAN.toByte())
            .put((canId ?: 0).toByte())
            .put(COMM_GET_CUSTOM_CONFIG.toByte())
            .put(0.toByte())
            .putInt(0x12345678)
            .put(config)
        return buf.array()
    }

    private fun buildSetAckPayload(): ByteArray = byteArrayOf(
        COMM_FORWARD_CAN.toByte(),
        (canId ?: 0).toByte(),
        COMM_SET_CUSTOM_CONFIG.toByte(),
    )

    private fun buildInfoV1Payload(versionCode: Int): ByteArray = byteArrayOf(
        COMM_FORWARD_CAN.toByte(),
        (canId ?: 0).toByte(),
        COMM_CUSTOM_APP_DATA.toByte(),
        REFLOAT_MAGIC.toByte(),
        REFLOAT_GET_INFO.toByte(),
        versionCode.toByte(),
        1,
        0,
    )
}
