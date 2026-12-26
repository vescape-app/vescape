import { expect, test } from 'bun:test'

import {
  telemetry,
  telemetryByControlId,
  telemetryByHistoryKey,
} from '@/modules/board/constants/telemetry'

test('telemetry values use a space before their unit', () => {
  expect(telemetry.footpadAdc1.formatWithUnit(1.23456)).toBe('1.235 V')
})

test('speed formatting uses absolute rounded values', () => {
  expect(telemetry.speed.formatWithUnit(-12.4)).toBe('12 km/h')
})

test('battery telemetry uses configured decimals', () => {
  expect(telemetry.battVoltage.formatWithUnit(81.94)).toBe('81.9 V')
  expect(telemetry.batteryPercent.formatWithUnit(81.94)).toBe('82 %')
})

test('control id lookup resolves alert-enabled metrics', () => {
  expect(telemetryByControlId['motor-current']).toBe(telemetry.motorCurrent)
  expect(telemetryByControlId.battery).toBe(telemetry.battVoltage)
})

test('current metrics cover the full alert threshold range', () => {
  expect(telemetry.motorCurrent.chartRange).toEqual({ min: -300, max: 300 })
  expect(telemetry.battCurrent.chartRange).toEqual({ min: -300, max: 300 })
})

test('persisted and bridge keys map to one metric each', () => {
  expect(Object.keys(telemetryByHistoryKey).sort()).toEqual([
    'battery',
    'batteryCurrent',
    'duty',
    'motorCurrent',
    'speed',
    'tempController',
    'tempMotor',
  ])
  expect(Object.keys(telemetryByControlId).sort()).toEqual([
    'batt-current',
    'battery',
    'controller-temp',
    'duty',
    'motor-current',
    'motor-temp',
    'speed',
  ])
  expect(telemetryByHistoryKey.tempMotor).toBe(telemetry.motorTemp)
  expect(telemetry.battCurrent.liveKey).toBe('batteryCurrent')
  expect(telemetry.battVoltage.liveKey).toBe('batteryVoltage')
})
