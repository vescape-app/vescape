import { describe, expect, test } from 'bun:test'

import { tiltReadout } from '@/modules/board/lib/tiltReadout'

describe('tiltReadout', () => {
  test('has nothing to show without a tilt', () => {
    expect(tiltReadout(null, 10, 0)).toBeNull()
    expect(tiltReadout({ value: 128, phase: 'locked' }, 10, 0)).toBeNull()
  })

  test('scales a locked tilt by the board angle limit, without a timer', () => {
    expect(tiltReadout({ value: 255, phase: 'locked' }, 12, 0)).toEqual({ value: '+12.0°' })
    expect(tiltReadout({ value: 1, phase: 'locked' }, 12, 0)).toEqual({ value: '-12.0°' })
  })

  test('rescales past the board deadband', () => {
    expect(tiltReadout({ value: 255, phase: 'locked' }, 10, 0.1)?.value).toBe('+10.0°')
    expect(tiltReadout({ value: 136, phase: 'locked' }, 10, 0.1)?.value).toBe('0.0°')
  })

  test('falls back to percent while the angle limit is unknown', () => {
    expect(tiltReadout({ value: 255, phase: 'locked' }, null, 0)?.value).toBe('+100%')
  })

  test('counts down a timed tilt', () => {
    const state = {
      value: 200,
      phase: 'decaying',
      decay: { elapsedMs: 2_500, totalMs: 20_000 },
    } as const
    expect(tiltReadout(state, 10, 0)?.caption).toBe('18s')
  })
})
