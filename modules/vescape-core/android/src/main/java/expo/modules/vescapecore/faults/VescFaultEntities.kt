package expo.modules.vescapecore.faults

import app.vescape.core.faults.VescFaultCapture
import app.vescape.core.faults.VescFaultCaptureSample
import app.vescape.core.faults.VescFaultOccurrence
import expo.modules.vescapecore.database.VescFaultCaptureEntity
import expo.modules.vescapecore.database.VescFaultCaptureSampleEntity
import expo.modules.vescapecore.database.VescFaultOccurrenceEntity

internal fun VescFaultOccurrence.toEntity(): VescFaultOccurrenceEntity = VescFaultOccurrenceEntity(
  id = id,
  boardId = boardId,
  code = code,
  occurredAtMs = occurredAtMs,
  lastObservedAtMs = lastObservedAtMs,
  clearedAtMs = clearedAtMs,
  dismissed = dismissed,
)

internal fun VescFaultCapture.toEntity(): VescFaultCaptureEntity = VescFaultCaptureEntity(
  occurrenceId = occurrenceId,
  boardId = boardId,
  startedAtMs = startedAtMs,
  openedAtMs = openedAtMs,
  sampleCount = sampleCount,
)

internal fun VescFaultCaptureSample.toEntity(occurrenceId: String): VescFaultCaptureSampleEntity = VescFaultCaptureSampleEntity(
  occurrenceId = occurrenceId,
  capturedAtMs = capturedAtMs,
  speed = speed,
  dutyCycle = dutyCycle,
  erpm = erpm,
  batteryVoltage = batteryVoltage,
  batteryCurrent = batteryCurrent,
  motorCurrent = motorCurrent,
  tempMosfet = tempMosfet,
  tempMotor = tempMotor,
  pitch = pitch,
  roll = roll,
  balancePitch = balancePitch,
  adc1 = adc1,
  adc2 = adc2,
  state = state,
)
