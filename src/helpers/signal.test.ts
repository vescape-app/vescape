import { describe, expect, it } from 'bun:test'

import { signalBand } from '@/helpers/signal'

describe('signalBand', () => {
  it('splits the range into three bands', () => {
    expect([-45, -60, -74, -75, -99].map((rssi) => signalBand(rssi))).toEqual([
      'strong',
      'good',
      'good',
      'weak',
      'weak',
    ])
  })

  it('keeps the previous band while the signal wobbles around a limit', () => {
    expect(signalBand(-62, 'strong')).toBe('strong')
    expect(signalBand(-58, 'good')).toBe('good')
    expect(signalBand(-77, 'good')).toBe('good')
    expect(signalBand(-73, 'weak')).toBe('weak')
  })

  it('leaves the band once the change is clear', () => {
    expect(signalBand(-65, 'strong')).toBe('good')
    expect(signalBand(-50, 'good')).toBe('strong')
    expect(signalBand(-85, 'strong')).toBe('weak')
    expect(signalBand(-50, 'weak')).toBe('strong')
  })
})
