package app.vescape.core.warnings

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * @parity /modules/vescape-core/core/swift/warnings/BoardWarningPayloadTests.swift
 */
class BoardWarningKindTest {
  @Test
  fun round4RoundsTiesAwayFromZero() {
    assertEquals(0.1235, boardWarningRound4(0.12345), 0.0)
    assertEquals(-0.1235, boardWarningRound4(-0.12345), 0.0)
  }

  @Test
  fun round4StripsFloatNoise() {
    assertEquals(0.12, boardWarningRound4(3.92 - 3.80), 0.0)
    assertEquals(-0.12, boardWarningRound4(3.80 - 3.92), 0.0)
  }

  @Test
  fun payloadSortsKeysAndWritesIntegralNumbersWithoutFraction() {
    assertEquals(
      """{"bound":45,"charging":false,"param":"fault_adc1\/\"x\"","value":0.12,"worstGroup":3}""",
      boardWarningPayload(
        "worstGroup" to 3,
        "value" to 0.12,
        "param" to "fault_adc1/\"x\"",
        "charging" to false,
        "bound" to 45.0,
      ),
    )
  }

  @Test(expected = IllegalArgumentException::class)
  fun payloadRejectsNonFiniteNumbers() {
    boardWarningPayload("value" to Double.NaN)
  }
}
