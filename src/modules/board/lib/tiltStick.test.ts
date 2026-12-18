import { describe, expect, test } from 'bun:test'

import {
  formatTilt,
  integrateTilt,
  stickRatePercentPerSecond,
  tiltNotch,
  tiltPercent,
  tiltValue,
} from '@/modules/board/lib/tiltStick'

describe('tiltStick', () => {
  test('converts between raw remote tilt values and percents', () => {
    expect(tiltPercent(128)).toBe(0)
    expect(tiltPercent(255)).toBeCloseTo(100, 4)
    expect(tiltPercent(1)).toBeCloseTo(-100, 4)

    expect(tiltValue(0)).toBe(128)
    expect(tiltValue(100)).toBe(255)
    expect(tiltValue(-100)).toBe(1)
    expect(tiltValue(250)).toBe(255)
    expect(tiltValue(-250)).toBe(1)
  })

  test('applies deadzone and quadratic response curve', () => {
    expect(stickRatePercentPerSecond(0, 6, 38, 20)).toBe(0)
    expect(stickRatePercentPerSecond(6, 6, 38, 20)).toBe(0)
    expect(stickRatePercentPerSecond(-6, 6, 38, 20)).toBe(0)
    expect(stickRatePercentPerSecond(22, 6, 38, 20)).toBeCloseTo(5, 4)
    expect(stickRatePercentPerSecond(-22, 6, 38, 20)).toBeCloseTo(-5, 4)
    expect(stickRatePercentPerSecond(38, 6, 38, 20)).toBeCloseTo(20, 4)
    expect(stickRatePercentPerSecond(80, 6, 38, 20)).toBeCloseTo(20, 4)
    expect(stickRatePercentPerSecond(-80, 6, 38, 20)).toBeCloseTo(-20, 4)
  })

  test('integrates tilt with step cap and bounds', () => {
    expect(integrateTilt(0, 20, 50)).toBeCloseTo(1, 4)
    expect(integrateTilt(0, 20, 500)).toBeCloseTo(1, 4)
    expect(integrateTilt(99.5, 20, 50)).toBe(100)
    expect(integrateTilt(-99.5, -20, 50)).toBe(-100)
    expect(integrateTilt(10, 20, -10)).toBe(10)
  })

  test('formats tilt with sign and avoids negative zero', () => {
    expect(formatTilt(0)).toBe('0%')
    expect(formatTilt(-0.2)).toBe('0%')
    expect(formatTilt(12.4)).toBe('+12%')
    expect(formatTilt(-12.6)).toBe('-13%')
  })

  test('computes haptic notch index per 5 percent band', () => {
    expect(tiltNotch(0)).toBe(0)
    expect(tiltNotch(4.9)).toBe(0)
    expect(tiltNotch(5)).toBe(1)
    expect(tiltNotch(-0.1)).toBe(-1)
    expect(tiltNotch(-5.1)).toBe(-2)
  })
})
