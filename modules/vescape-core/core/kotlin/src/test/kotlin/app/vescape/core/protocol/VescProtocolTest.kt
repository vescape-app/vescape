package app.vescape.core.protocol


import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VescProtocolTest {
  @Test
  fun buildsRemoteTiltChuckCommand() {
    assertArrayEquals(
      byteArrayOf(COMM_SET_CHUCK_DATA.toByte(), 0, 127),
      buildRemoteTiltCommand(BoardTransport.Direct, value = 128),
    )
  }

  @Test
  fun framesRemoteTiltChuckForCan() {
    assertArrayEquals(
      byteArrayOf(COMM_FORWARD_CAN.toByte(), 7, COMM_SET_CHUCK_DATA.toByte(), 0, 0),
      buildRemoteTiltCommand(BoardTransport.Can(7), value = 255),
    )
  }

  @Test
  fun buildsLightsControlCommandForBothSwitches() {
    assertArrayEquals(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 20, 0, 0, 0, 3, 3),
      buildLightsControlCommand(
        BoardTransport.Direct,
        BoardLightsGeneration.Current,
        enabled = true,
        headlightsEnabled = true,
      ),
    )
    assertArrayEquals(
      byteArrayOf(COMM_FORWARD_CAN.toByte(), 7, COMM_CUSTOM_APP_DATA.toByte(), 101, 20, 0, 0, 0, 3, 0),
      buildLightsControlCommand(
        BoardTransport.Can(7),
        BoardLightsGeneration.Current,
        enabled = false,
        headlightsEnabled = false,
      ),
    )
    assertArrayEquals(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 20, 0, 0, 0, 3, 1),
      buildLightsControlCommand(
        BoardTransport.Direct,
        BoardLightsGeneration.Current,
        enabled = true,
        headlightsEnabled = false,
      ),
    )
    assertArrayEquals(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 20, 0, 0, 0, 3, 2),
      buildLightsControlCommand(
        BoardTransport.Direct,
        BoardLightsGeneration.Current,
        enabled = false,
        headlightsEnabled = true,
      ),
    )
  }

  @Test
  fun buildsLegacyLightsControlCommandForRefloat11() {
    assertArrayEquals(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 202.toByte(), 3, 3),
      buildLightsControlCommand(
        BoardTransport.Direct,
        BoardLightsGeneration.Legacy,
        enabled = true,
        headlightsEnabled = true,
      ),
    )
    assertArrayEquals(
      byteArrayOf(COMM_FORWARD_CAN.toByte(), 7, COMM_CUSTOM_APP_DATA.toByte(), 101, 202.toByte(), 3, 0),
      buildLightsControlCommand(
        BoardTransport.Can(7),
        BoardLightsGeneration.Legacy,
        enabled = false,
        headlightsEnabled = false,
      ),
    )
  }

  @Test
  fun readsLightsStateWithAnEmptyMaskSoNoSwitchChanges() {
    assertArrayEquals(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 20, 0, 0, 0, 0, 0),
      buildLightsStateQuery(BoardTransport.Direct, BoardLightsGeneration.Current),
    )
    assertArrayEquals(
      byteArrayOf(COMM_FORWARD_CAN.toByte(), 7, COMM_CUSTOM_APP_DATA.toByte(), 101, 202.toByte(), 0, 0),
      buildLightsStateQuery(BoardTransport.Can(7), BoardLightsGeneration.Legacy),
    )
  }

  @Test
  fun resolvesLightsGenerationAtTheRefloat12Boundary() {
    assertEquals(BoardLightsGeneration.Legacy, BoardLightsGeneration.forBaseVersion("1.1.2"))
    assertEquals(BoardLightsGeneration.Current, BoardLightsGeneration.forBaseVersion("1.2.0"))
    assertEquals(BoardLightsGeneration.Current, BoardLightsGeneration.forBaseVersion("2.0.0"))
    assertEquals(BoardLightsGeneration.Current, BoardLightsGeneration.forBaseVersion(null))
  }

  @Test
  fun lightsCommandChangesBoardConfigUpToRefloat121() {
    for (version in listOf("1.1.2", "1.2.0", "1.2.1")) assertTrue(version, lightsCommandChangesBoardConfig(version))
    for (version in listOf("1.2.2", "1.2.3", "1.3.0", "2.0", null)) assertFalse("$version", lightsCommandChangesBoardConfig(version))
  }

  @Test
  fun parsesLightsControlEcho() {
    assertEquals(
      BoardLightsState(enabled = true, headlightsEnabled = true),
      parseLightsControlResponse(byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 20, 3)),
    )
    assertEquals(
      BoardLightsState(enabled = true, headlightsEnabled = false),
      parseLightsControlResponse(
        byteArrayOf(COMM_FORWARD_CAN.toByte(), 7, COMM_CUSTOM_APP_DATA.toByte(), 101, 20, 1),
      ),
    )
    assertEquals(
      BoardLightsState(enabled = false, headlightsEnabled = true),
      parseLightsControlResponse(byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 20, 2)),
    )
    assertNull(parseLightsControlResponse(byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 10, 2)))
    assertNull(
      parseLightsControlResponse(
        byteArrayOf(COMM_FORWARD_CAN.toByte(), 7, COMM_CUSTOM_APP_DATA.toByte(), 101, 10, 2),
      ),
    )
    assertEquals(
      BoardLightsState(enabled = true, headlightsEnabled = true),
      parseLightsControlResponse(byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 202.toByte(), 3)),
    )
    assertNull(parseLightsControlResponse(byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 20)))
  }

  @Test
  fun buildsBoardMoveRemoteCommandForRefloat13() {
    assertArrayEquals(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 15, -25),
      buildBoardMoveCommand(BoardTransport.Direct, BoardMoveGeneration.Remote, input = -25),
    )
  }

  @Test
  fun framesBoardMoveForCan() {
    assertArrayEquals(
      byteArrayOf(COMM_FORWARD_CAN.toByte(), 7, COMM_CUSTOM_APP_DATA.toByte(), 101, 15, 0),
      buildBoardMoveCommand(BoardTransport.Can(7), BoardMoveGeneration.Remote, input = 0),
    )
  }

  @Test
  fun buildsBoardMoveRcMoveCommandForOlderRefloat() {
    assertArrayEquals(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 7, 1, 60, 8, 68),
      buildBoardMoveCommand(BoardTransport.Direct, BoardMoveGeneration.RcMove, input = 127),
    )
    assertArrayEquals(
      byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 101, 7, 1, 0, 1, 1),
      buildBoardMoveCommand(BoardTransport.Direct, BoardMoveGeneration.RcMove, input = 0),
    )
  }

  @Test
  fun boardMoveGenerationFollowsTheRefloatBaseVersion() {
    assertEquals(BoardMoveGeneration.RcMove, BoardMoveGeneration.forBaseVersion("1.2.0"))
    assertEquals(BoardMoveGeneration.RcMove, BoardMoveGeneration.forBaseVersion("1.0.0"))
    assertEquals(BoardMoveGeneration.Remote, BoardMoveGeneration.forBaseVersion("1.3.0"))
    assertEquals(BoardMoveGeneration.Remote, BoardMoveGeneration.forBaseVersion("2.0.0"))
    assertEquals(BoardMoveGeneration.Remote, BoardMoveGeneration.forBaseVersion(null))
    assertEquals(BoardMoveGeneration.Remote, BoardMoveGeneration.forBaseVersion("nonsense"))
  }

  @Test
  fun parsesFirmwareVersionPayloads() {
    assertNull(parseFwVersion(byteArrayOf(COMM_FW_VERSION.toByte(), 6)))
    assertEquals("FW 6.05", parseFwVersion(byteArrayOf(COMM_FW_VERSION.toByte(), 6, 5)))
    assertEquals(
      "FW 6.05 · VESC Express · Refloat, Float Package",
      parseFwVersion(fwVersionPayload("VESC Express", "Refloat", "Float Package")),
    )
  }

  @Test
  fun toleratesTruncatedFirmwareCustomConfigTail() {
    val payload = fwVersionPayload("VESC", "Refloat").copyOfRange(0, 3 + 4 + 1 + 15 + 1 + 4)

    assertEquals("FW 6.05 · VESC · Refl", parseFwVersion(payload))
  }

  @Test
  fun parsesControllerUuidFromDirectAndCanFwVersionWithoutChangingFwString() {
    val stm32Uuid = byteArrayOf(
      0x01, 0x23, 0x45, 0x67,
      0x89.toByte(), 0xab.toByte(), 0xcd.toByte(), 0xef.toByte(),
      0x10, 0x20, 0x30, 0x40,
    )
    val direct = fwVersionPayloadWithUuid("Thor301", stm32Uuid, "Refloat")
    assertEquals("0123456789abcdef10203040", parseFwControllerId(direct))
    assertEquals("FW 6.05 · Thor301 · Refloat", parseFwVersion(direct))

    val canForwarded = byteArrayOf(COMM_FORWARD_CAN.toByte(), 84) + direct
    assertEquals("0123456789abcdef10203040", parseFwControllerId(canForwarded))

    val expressMacUuid = byteArrayOf(
      0xaa.toByte(), 0xbb.toByte(), 0xcc.toByte(), 0xdd.toByte(), 0xee.toByte(), 0xff.toByte(),
      0, 0, 0, 0, 0, 0,
    )
    assertEquals(
      "aabbccddeeff000000000000",
      parseFwControllerId(fwVersionPayloadWithUuid("VESC Express", expressMacUuid)),
    )

    val emptyHwName = fwVersionPayloadWithUuid("", stm32Uuid)
    assertEquals("0123456789abcdef10203040", parseFwControllerId(emptyHwName))
    assertEquals("FW 6.05", parseFwVersion(emptyHwName))
  }

  @Test
  fun rejectsAllZeroTruncatedOrNonFirmwareControllerUuids() {
    assertNull(parseFwControllerId(fwVersionPayload("VESC Express", "Refloat")))
    val stm32Uuid = byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12)
    val full = fwVersionPayloadWithUuid("VESC", stm32Uuid)
    val truncatedUuid = full.copyOfRange(0, 3 + 4 + 1 + 11)
    assertNull(parseFwControllerId(truncatedUuid))
    val missingTerminator = byteArrayOf(COMM_FW_VERSION.toByte(), 6, 5, 'V'.code.toByte(), 'E'.code.toByte())
    assertNull(parseFwControllerId(missingTerminator))
    assertNull(parseFwControllerId(byteArrayOf(COMM_FW_VERSION.toByte(), 6, 5)))
    assertNull(parseFwControllerId(byteArrayOf(COMM_BMS_GET_VALUES.toByte(), 6, 5, 0) + stm32Uuid))
    val badCan = byteArrayOf(COMM_FORWARD_CAN.toByte(), 7, COMM_BMS_GET_VALUES.toByte(), 6, 5, 0) + stm32Uuid
    assertNull(parseFwControllerId(badCan))
  }

  @Test
  fun codecRoundTripsSplitFrameThroughReassembler() {
    val payload = byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), REFLOAT_MAGIC.toByte(), REFLOAT_GET_ALLDATA.toByte(), 2)
    val frame = VescPacketCodec.encode(payload)
    val reassembler = VescPacketReassembler()

    assertTrue(reassembler.feed(frame.copyOfRange(0, 3)).isEmpty())
    val packets = reassembler.feed(frame.copyOfRange(3, frame.size))

    assertEquals(1, packets.size)
    assertArrayEquals(payload, packets.single())
  }

  @Test
  fun reassemblerResyncsWhenCorruptFrameHidesOversizedHeader() {
    val payload = byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), REFLOAT_MAGIC.toByte(), REFLOAT_GET_ALLDATA.toByte(), 2)
    val corrupt = VescPacketCodec.encode(byteArrayOf(COMM_CUSTOM_APP_DATA.toByte(), 0x03, 0x7f.toByte(), 0x00))
    corrupt[corrupt.size - 3] = (corrupt[corrupt.size - 3].toInt() xor 0xff).toByte()
    val reassembler = VescPacketReassembler()

    val packets = reassembler.feed(corrupt + VescPacketCodec.encode(payload))

    assertEquals(1, packets.size)
    assertArrayEquals(payload, packets.single())
  }

  @Test
  fun parsesNormalRefloatTelemetryPayload() {
    val payload = ByteArray(42)
    payload[0] = COMM_CUSTOM_APP_DATA.toByte()
    payload[1] = REFLOAT_MAGIC.toByte()
    payload[2] = REFLOAT_GET_ALLDATA.toByte()
    payload[3] = 2
    putInt16(payload, 4, 123)
    putInt16(payload, 6, 45)
    putInt16(payload, 8, -67)
    payload[10] = 1
    payload[11] = 2
    payload[12] = 100.toByte()
    payload[13] = 75
    putInt16(payload, 20, 91)
    putInt16(payload, 23, 776)
    putInt16(payload, 25, 3210)
    putInt16(payload, 27, -123)
    putInt16(payload, 29, 456)
    putInt16(payload, 31, -78)
    payload[33] = 178.toByte()
    putInt32(payload, 35, 0x3f800000)
    payload[39] = 80
    payload[40] = 100

    val telemetry = parseRefloatGetAllData(payload, avgLatency = 42, packetAt = 1234L, location = null)!!

    assertFalse(telemetry.hasFault)
    assertEquals(12.3, telemetry.balanceCurrent, 0.001)
    assertEquals(4.5, telemetry.balancePitch, 0.001)
    assertEquals(-6.7, telemetry.roll, 0.001)
    assertEquals(9.1, telemetry.pitch, 0.001)
    assertEquals(77.6, telemetry.batteryVoltage, 0.001)
    assertEquals(-44.28, telemetry.speed, 0.001)
    assertEquals(0.5, telemetry.dutyCycle, 0.001)
    assertEquals(1.0, telemetry.odometer!!, 0.001)
    assertNull(telemetry.totalOdometer)
    assertEquals(40.0, telemetry.tempMosfet!!, 0.001)
    assertEquals(50.0, telemetry.tempMotor!!, 0.001)
    assertEquals(42, telemetry.avgLatency)
    assertEquals(1234L, telemetry.lastPacketAt)
    assertNull(telemetry.location)
  }

  @Test
  fun parsesMode3PersistentTotalOdometerAndKeepsTripDistance() {
    val payload = ByteArray(55)
    payload[0] = COMM_CUSTOM_APP_DATA.toByte()
    payload[1] = REFLOAT_MAGIC.toByte()
    payload[2] = REFLOAT_GET_ALLDATA.toByte()
    payload[3] = 3
    putInt32(payload, 35, 0x3f800000)
    putInt32(payload, 42, 3_124_500)

    val telemetry = parseRefloatGetAllData(payload, avgLatency = 10, packetAt = 5678L, location = null)!!

    assertEquals(1.0, telemetry.odometer!!, 0.001)
    assertEquals(3_124_500.0, telemetry.totalOdometer!!, 0.001)
  }

  @Test
  fun buildsAndParsesSetupSelectiveOdometerDirectAndCan() {
    assertArrayEquals(
      byteArrayOf(51, 0x00, 0x10, 0x00, 0x00),
      buildOdometerSetupSelectiveCommand(BoardTransport.Direct),
    )
    assertArrayEquals(
      byteArrayOf(COMM_FORWARD_CAN.toByte(), 25, 51, 0x00, 0x10, 0x00, 0x00),
      buildOdometerSetupSelectiveCommand(BoardTransport.Can(25)),
    )

    val direct = ByteArray(9)
    direct[0] = COMM_GET_VALUES_SETUP_SELECTIVE.toByte()
    putInt32(direct, 1, 1 shl 20)
    putInt32(direct, 5, 3_210_987)
    assertEquals(3_210_987.0, parseSetupSelectiveOdometer(direct)!!, 0.001)

    val canWrapped = ByteArray(11)
    canWrapped[0] = COMM_FORWARD_CAN.toByte()
    canWrapped[1] = 25
    canWrapped[2] = COMM_GET_VALUES_SETUP_SELECTIVE.toByte()
    putInt32(canWrapped, 3, 1 shl 20)
    putInt32(canWrapped, 7, 3_210_987)
    assertEquals(3_210_987.0, parseSetupSelectiveOdometer(canWrapped)!!, 0.001)

    val wrongMask = ByteArray(9)
    wrongMask[0] = COMM_GET_VALUES_SETUP_SELECTIVE.toByte()
    putInt32(wrongMask, 1, 1 shl 19)
    putInt32(wrongMask, 5, 3_210_987)
    assertNull(parseSetupSelectiveOdometer(wrongMask))
  }

  @Test
  fun clampsIdleDutyQuantization() {
    val payload = ByteArray(42)
    payload[0] = COMM_CUSTOM_APP_DATA.toByte()
    payload[1] = REFLOAT_MAGIC.toByte()
    payload[2] = REFLOAT_GET_ALLDATA.toByte()
    payload[3] = 2

    payload[33] = 129.toByte()
    assertEquals(0.0, parseRefloatGetAllData(payload, null, 1L, null)!!.dutyCycle, 0.001)

    payload[33] = 127.toByte()
    assertEquals(0.0, parseRefloatGetAllData(payload, null, 1L, null)!!.dutyCycle, 0.001)

    payload[33] = 130.toByte()
    assertEquals(0.02, parseRefloatGetAllData(payload, null, 1L, null)!!.dutyCycle, 0.001)
  }

  @Test
  fun parsesFaultPayload() {
    val payload = byteArrayOf(
      COMM_CUSTOM_APP_DATA.toByte(),
      REFLOAT_MAGIC.toByte(),
      REFLOAT_GET_ALLDATA.toByte(),
      69,
      7,
    )

    val telemetry = parseRefloatGetAllData(payload, avgLatency = null, packetAt = 200L, location = null)!!

    assertTrue(telemetry.hasFault)
    assertEquals(7, telemetry.faultCode)
    assertEquals(200L, telemetry.lastPacketAt)
  }

  @Test
  fun parsesBmsCellVoltagesBalancingAndSoc() {
    val payload = ByteArray(45)
    payload[0] = COMM_BMS_GET_VALUES.toByte()
    putInt32(payload, 1, 60_000_000)
    putInt32(payload, 5, 54_000_000)
    putInt32(payload, 9, 5_000_000)
    putInt32(payload, 13, -2_000_000)
    payload[25] = 3
    putInt16(payload, 26, 3650)
    putInt16(payload, 28, 3700)
    putInt16(payload, 30, 3680)
    payload[32] = 0
    payload[33] = 1
    payload[34] = 0
    payload[35] = 0
    payload[44] = 216.toByte()

    val bms = parseBmsValues(payload, packetAt = 555L)!!

    assertEquals(555L, bms.capturedAt)
    assertEquals(60.0, bms.voltageTotal, 0.001)
    assertEquals(54.0, bms.vCharge, 0.001)
    assertEquals(5.0, bms.current, 0.001)
    assertEquals(-2.0, bms.currentIc, 0.001)
    assertEquals(listOf(3.65, 3.70, 3.68), bms.cellVoltages.map { (it * 1000).toInt() / 1000.0 })
    assertEquals(listOf(false, true, false), bms.balancing)
    assertEquals(216.0 / 255.0, bms.soc!!, 0.001)
  }

  @Test
  fun parsesBmsTemperaturesSohAndCanId() {
    val payload = ByteArray(48)
    payload[0] = COMM_BMS_GET_VALUES.toByte()
    payload[25] = 2
    putInt16(payload, 26, 4100)
    putInt16(payload, 28, 4050)
    payload[30] = 0
    payload[31] = 0
    payload[32] = 2
    putInt16(payload, 33, 2530)
    putInt16(payload, 35, -500)
    putInt16(payload, 37, 4200)
    putInt16(payload, 39, 2600)
    putInt16(payload, 41, 5500)
    putInt16(payload, 43, 4300)
    payload[45] = 216.toByte()
    payload[46] = 240.toByte()
    payload[47] = 10

    val bms = parseBmsValues(payload, packetAt = 7L)!!

    assertEquals(listOf(25.30, -5.00), bms.temps.map { (it * 100).toInt() / 100.0 })
    assertEquals(42.0, bms.tempIc!!, 0.001)
    assertEquals(26.0, bms.tempHum!!, 0.001)
    assertEquals(55.0, bms.humidity!!, 0.001)
    assertEquals(43.0, bms.tempMaxCell!!, 0.001)
    assertEquals(216.0 / 255.0, bms.soc!!, 0.001)
    assertEquals(240.0 / 255.0, bms.soh!!, 0.001)
    assertEquals(10, bms.canId)
  }

  @Test
  fun parsesBmsWithoutTrailingFields() {
    val payload = ByteArray(30)
    payload[0] = COMM_BMS_GET_VALUES.toByte()
    payload[25] = 2
    putInt16(payload, 26, 4100)
    putInt16(payload, 28, 4050)

    val bms = parseBmsValues(payload, packetAt = 1L)!!

    assertEquals(2, bms.cellVoltages.size)
    assertEquals(4.1, bms.cellVoltages[0], 0.001)
    assertEquals(listOf(false, false), bms.balancing)
    assertNull(bms.soc)
  }

  @Test
  fun lightsEchoFilteredByExpectedTransportAndCanId() {
    val unwrapped = byteArrayOf(
      COMM_CUSTOM_APP_DATA.toByte(),
      REFLOAT_MAGIC.toByte(),
      REFLOAT_LIGHTS_CONTROL.toByte(),
      3,
    )
    val wrappedCan7 = byteArrayOf(COMM_FORWARD_CAN.toByte(), 7) + unwrapped
    val wrappedCan9 = byteArrayOf(COMM_FORWARD_CAN.toByte(), 9) + unwrapped

    assertEquals(
      BoardLightsState(enabled = true, headlightsEnabled = true),
      parseLightsControlResponse(unwrapped, transport = BoardTransport.Direct),
    )
    assertNull(parseLightsControlResponse(wrappedCan7, transport = BoardTransport.Direct))
    assertEquals(
      BoardLightsState(enabled = true, headlightsEnabled = true),
      parseLightsControlResponse(wrappedCan7, transport = BoardTransport.Can(7)),
    )
    assertNull(parseLightsControlResponse(wrappedCan9, transport = BoardTransport.Can(7)))
    assertEquals(
      BoardLightsState(enabled = true, headlightsEnabled = true),
      parseLightsControlResponse(unwrapped, transport = BoardTransport.Can(7)),
    )
  }

  @Test
  fun rejectsNonBmsOrTruncatedPayloads() {
    assertNull(parseBmsValues(byteArrayOf(COMM_FW_VERSION.toByte()), 1L))
    val tooShort = ByteArray(26)
    tooShort[0] = COMM_BMS_GET_VALUES.toByte()
    tooShort[25] = 5
    assertNull(parseBmsValues(tooShort, 1L))
  }

  private fun putInt16(bytes: ByteArray, offset: Int, value: Int) {
    bytes[offset] = ((value shr 8) and 0xff).toByte()
    bytes[offset + 1] = (value and 0xff).toByte()
  }

  private fun fwVersionPayload(hardwareName: String, vararg customConfigs: String): ByteArray =
    fwVersionPayloadWithUuid(hardwareName, ByteArray(12), *customConfigs)

  private fun fwVersionPayloadWithUuid(
    hardwareName: String,
    uuid: ByteArray,
    vararg customConfigs: String,
  ): ByteArray {
    val bytes = ArrayList<Byte>()
    bytes += COMM_FW_VERSION.toByte()
    bytes += 6
    bytes += 5
    hardwareName.encodeToByteArray().forEach { bytes += it }
    bytes += 0
    uuid.forEach { bytes += it }
    repeat(3) { bytes += 0 }
    bytes += customConfigs.size.toByte()
    for (config in customConfigs) {
      config.encodeToByteArray().forEach { bytes += it }
      bytes += 0
    }
    return bytes.toByteArray()
  }

  private fun putInt32(bytes: ByteArray, offset: Int, value: Int) {
    bytes[offset] = ((value shr 24) and 0xff).toByte()
    bytes[offset + 1] = ((value shr 16) and 0xff).toByte()
    bytes[offset + 2] = ((value shr 8) and 0xff).toByte()
    bytes[offset + 3] = (value and 0xff).toByte()
  }
}
