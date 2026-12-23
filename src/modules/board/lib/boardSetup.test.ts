import { expect, test } from 'bun:test'

import { manualBatteryConfig, parseVoltage } from '@/modules/board/lib/boardSetup'

test('parseVoltage reads a decimal comma and rejects half-numbers', () => {
  expect(parseVoltage('75,6')).toBe(75.6)
  expect(parseVoltage(' 84 ')).toBe(84)
  expect(parseVoltage('')).toBeNull()
  expect(parseVoltage('84V')).toBeNull()
})

test('manualBatteryConfig needs the full voltage above the empty one', () => {
  expect(manualBatteryConfig('60', '84')).toEqual({
    mode: 'manual',
    minVoltage: 60,
    maxVoltage: 84,
  })
  expect(manualBatteryConfig('70', '65')).toBeNull()
  expect(manualBatteryConfig('70', '')).toBeNull()
})
