import { describe, expect, test } from 'bun:test'

import {
  formatTiltDuration,
  reachesNeutralTilt,
  settledTiltValue,
  tiltReadout,
} from '@/modules/board/lib/tiltReadout'

describe('tiltReadout', () => {
  test('has nothing to show without a tilt', () => {
    expect(tiltReadout(null, { limitDeg: 10, deadband: 0 }, 'km')).toBeNull()
    expect(
      tiltReadout({ value: 128, phase: 'locked' }, { limitDeg: 10, deadband: 0 }, 'km'),
    ).toBeNull()
  })

  test('scales a locked tilt by the board angle limit, without a timer', () => {
    expect(
      tiltReadout({ value: 255, phase: 'locked' }, { limitDeg: 12, deadband: 0 }, 'km'),
    ).toEqual({
      value: '+12.0°',
    })
    expect(tiltReadout({ value: 1, phase: 'locked' }, { limitDeg: 12, deadband: 0 }, 'km')).toEqual(
      {
        value: '-12.0°',
      },
    )
  })

  test('rescales past the board deadband', () => {
    expect(
      tiltReadout({ value: 255, phase: 'locked' }, { limitDeg: 10, deadband: 0.1 }, 'km')?.value,
    ).toBe('+10.0°')
    expect(
      tiltReadout({ value: 136, phase: 'locked' }, { limitDeg: 10, deadband: 0.1 }, 'km')?.value,
    ).toBe('0.0°')
  })

  test('falls back to percent while the angle limit is unknown', () => {
    expect(
      tiltReadout({ value: 255, phase: 'locked' }, { limitDeg: null, deadband: 0 }, 'km')?.value,
    ).toBe('+100%')
  })

  test('counts down a timed tilt', () => {
    const state = {
      value: 200,
      phase: 'decaying',
      decay: { delayMs: 0, elapsedMs: 2_500, totalMs: 20_000 },
    } as const
    expect(tiltReadout(state, { limitDeg: 10, deadband: 0 }, 'km')?.caption).toBe('18s')
  })

  test('counts down the metres left of a distance return in rider units', () => {
    const state = {
      value: 200,
      phase: 'decaying',
      distanceDecay: { delayMs: 0, travelledM: 20, totalM: 120 },
    } as const
    expect(tiltReadout(state, { limitDeg: 10, deadband: 0 }, 'km')?.caption).toBe('100 m')
    expect(tiltReadout(state, { limitDeg: 10, deadband: 0 }, 'mi')?.caption).toBe('328 ft')
  })

  test('switches to minutes for long timers', () => {
    expect(formatTiltDuration(59_000)).toBe('59s')
    expect(formatTiltDuration(59_001)).toBe('1:00')
    expect(formatTiltDuration(65_000)).toBe('1:05')
    expect(formatTiltDuration(600_000)).toBe('10:00')
    expect(formatTiltDuration(-5)).toBe('0s')
  })
})

describe('settledTiltValue', () => {
  test('settles anything inside the deadband on center', () => {
    expect(settledTiltValue(8, 0.12)).toBe(128)
    expect(settledTiltValue(-8, 0.12)).toBe(128)
    expect(settledTiltValue(20, 0.12)).toBe(153)
    expect(settledTiltValue(-20, 0.12)).toBe(103)
  })

  test('without a deadband only a tilt too small to send is neutral', () => {
    expect(settledTiltValue(0.3, 0)).toBe(128)
    expect(settledTiltValue(1, 0)).toBe(129)
  })
})

describe('reachesNeutralTilt', () => {
  test('fires once, on entering the deadband from either side', () => {
    expect(reachesNeutralTilt(13, 11, 0.12)).toBe(true)
    expect(reachesNeutralTilt(-13, -11, 0.12)).toBe(true)
    expect(reachesNeutralTilt(11, -11, 0.12)).toBe(false)
    expect(reachesNeutralTilt(11, 13, 0.12)).toBe(false)
  })

  test('fires when a frame jumps across zero without a deadband', () => {
    expect(reachesNeutralTilt(1, -1, 0)).toBe(true)
    expect(reachesNeutralTilt(0, 1, 0)).toBe(false)
  })
})
