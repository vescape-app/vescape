import { describe, expect, test } from 'bun:test'

import { formatSpeedValue } from '@/helpers/units'
import { riderStats } from '@/modules/ride-together/lib/riderStats'

describe('Ride Together speed presentation', () => {
  test('treats presence speed as m/s and leaves the wire values unchanged', () => {
    const presence = { lat: 50, lng: 20, speed: 10, soc: 0.5, motorTemp: 45 }
    expect(riderStats(presence, 'km').speed.value).toBe('36')
    expect(riderStats(presence, 'mi').speed.value).toBe('22')
    expect(riderStats(presence, 'mi').speed.value).toBe(formatSpeedValue(36, 'mi'))
    expect(riderStats(presence, 'km').soc.value).toBe('50%')
    expect(riderStats(presence, 'km', 'celsius').motor.value).toBe('45°')
    expect(riderStats(presence, 'km', 'fahrenheit').motor.value).toBe('113°')
    expect(presence.speed).toBe(10)
  })

  test('preserves missing speed and a real zero in either unit system', () => {
    for (const units of ['km', 'mi'] as const) {
      expect(riderStats(null, units).speed.value).toBeUndefined()
      expect(riderStats({}, units).speed.value).toBeUndefined()
      expect(riderStats({ speed: 0 }, units).speed.value).toBe('0')
    }
  })
})
