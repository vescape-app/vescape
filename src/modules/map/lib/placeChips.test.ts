import { describe, expect, test } from 'bun:test'

import { buildPlaceChipStrip } from '@/modules/map/lib/placeChips'
import type { Place } from '@/modules/map/store/placeStore'

function place(overrides: Partial<Place> & Pick<Place, 'id' | 'name'>): Place {
  return {
    preset: 'custom',
    icon: 'pin',
    centerLatitude: 50,
    centerLongitude: 19,
    privacyZoneEnabled: false,
    privacyRadiusMeters: 200,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

const cafe = place({ id: 'c1', name: 'Corner Cafe' })
const work = place({ id: 'w1', preset: 'work', name: 'Office' })
const home = place({ id: 'h1', preset: 'home', name: 'Home' })

describe('buildPlaceChipStrip', () => {
  test('lists every Place in storage order with Manage when the query is empty', () => {
    const strip = buildPlaceChipStrip([cafe, work, home], '')
    expect(strip.places.map((p) => p.id)).toEqual(['c1', 'w1', 'h1'])
    expect(strip.showManage).toBe(true)
  })

  test('filters by case-insensitive name substring and hides Manage while typing', () => {
    const strip = buildPlaceChipStrip([home, work, cafe], '  CAF ')
    expect(strip.places).toEqual([cafe])
    expect(strip.showManage).toBe(false)
  })

  test('returns no Places when nothing matches', () => {
    expect(buildPlaceChipStrip([home, cafe], 'zzz').places).toEqual([])
  })
})
