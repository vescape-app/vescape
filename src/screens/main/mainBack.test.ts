import { expect, test } from 'bun:test'

import { decideBack } from '@/screens/main/mainBack'

const idle = { panelOpen: false, trimming: false, exitArmed: false }

test('Back closes the open map panel before it leaves map mode', () => {
  expect(decideBack({ ...idle, mode: 'map', panelOpen: true })).toBe('closePanel')
  expect(decideBack({ ...idle, mode: 'map' })).toBe('exitMap')
})

test('a target kept under weather or legal limits does not hold Back', () => {
  expect(decideBack({ ...idle, mode: 'weather', panelOpen: true })).toBe('returnToLive')
  expect(decideBack({ ...idle, mode: 'legalLimits', panelOpen: true })).toBe('returnToLive')
})

test('Back cancels a Favorite trim before it leaves history', () => {
  expect(decideBack({ ...idle, mode: 'history', trimming: true })).toBe('cancelTrim')
  expect(decideBack({ ...idle, mode: 'history', panelOpen: true })).toBe('exitHistory')
})

test('the live screen exits only on the second Back', () => {
  expect(decideBack({ ...idle, mode: 'telemetry', panelOpen: true })).toBe('warnExit')
  expect(decideBack({ ...idle, mode: 'telemetry', exitArmed: true })).toBe('exitApp')
})
