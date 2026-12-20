import { describe, expect, test } from 'bun:test'

import { buildPlaceChipStrip } from '@/modules/map/lib/placeChips'
import type { Place } from '@/modules/map/store/placeStore'

function place(overrides: Partial<Place> & Pick<Place, 'id' | 'preset' | 'name'>): Place {
  return {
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

const cafe = place({ id: 'c1', preset: 'custom', name: 'Corner Cafe' })
const work = place({ id: 'w1', preset: 'work', name: 'Office' })
const home = place({ id: 'h1', preset: 'home', name: 'Home' })

describe('buildPlaceChipStrip', () => {
  test('orders Home, Work, then custom Places regardless of storage order', () => {
    const strip = buildPlaceChipStrip([cafe, work, home], '')
    expect(
      strip.chips.map((chip) => (chip.kind === 'place' ? chip.place.id : chip.preset)),
    ).toEqual(['h1', 'w1', 'c1'])
    expect(strip.showManage).toBe(true)
  })

  test('keeps unset Home and Work as set-up chips', () => {
    const strip = buildPlaceChipStrip([cafe], '')
    expect(strip.chips.slice(0, 2)).toEqual([
      { kind: 'unsetPreset', preset: 'home', label: 'Set Home' },
      { kind: 'unsetPreset', preset: 'work', label: 'Set Work' },
    ])
  })

  test('filters by case-insensitive name substring and hides Manage while typing', () => {
    const strip = buildPlaceChipStrip([home, work, cafe], '  CAF ')
    expect(strip.chips).toEqual([{ kind: 'place', place: cafe }])
    expect(strip.showManage).toBe(false)
  })

  test('matches an unset preset by its preset name', () => {
    const strip = buildPlaceChipStrip([], 'wor')
    expect(strip.chips).toEqual([{ kind: 'unsetPreset', preset: 'work', label: 'Set Work' }])
  })

  test('returns no chips when nothing matches', () => {
    expect(buildPlaceChipStrip([home, cafe], 'zzz').chips).toEqual([])
  })
})
