export const FIRMWARE_INPUTS = [
  'speedMs',
  'erpm',
  'pitchRad',
  'rollRad',
  'yawRad',
  'gyroXDegS',
  'gyroYDegS',
  'gyroZDegS',
  'inputVoltageV',
  'tempFetC',
  'tempMotorC',
  'motorCurrentA',
  'inputCurrentA',
  'duty',
  'adc1V',
  'adc2V',
  'odometerM',
  'distanceM',
  'distanceAbsM',
  'ampHours',
  'ampHoursCharged',
  'wattHours',
  'wattHoursCharged',
  'batteryLevel',
  'fault',
] as const

export type FirmwareInput = (typeof FIRMWARE_INPUTS)[number]

export type FirmwareInputs = Partial<Record<FirmwareInput, number>>

export function firmwareInputsHeader(): string {
  const names = FIRMWARE_INPUTS.map(
    (input) =>
      `VFW_IN_${input
        .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
        .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
        .toUpperCase()}`,
  )
  return `#pragma once\nenum {\n${[...names, 'VFW_IN_COUNT'].map((name) => `\t${name},`).join('\n')}\n};\n`
}
