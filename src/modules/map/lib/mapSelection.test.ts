import { describe, expect, test } from 'bun:test'

import {
  coordinateSelection,
  reconcileSavedPlaceTarget,
  savedPlaceSelection,
} from '@/modules/map/lib/mapSelection'
import type { Place } from '@/modules/map/store/placeStore'

const cafe: Place = {
  id: 'c1',
  preset: 'custom',
  name: 'Corner Cafe',
  icon: 'coffee',
  centerLatitude: 50,
  centerLongitude: 19,
  privacyZoneEnabled: false,
  privacyRadiusMeters: 200,
  createdAt: 0,
  updatedAt: 0,
}

describe('reconcileSavedPlaceTarget', () => {
  test('keeps the same target object while the Place is unchanged', () => {
    const target = { ...savedPlaceSelection(cafe), id: 'direction-saved-place-c1' }
    expect(reconcileSavedPlaceTarget(target, [cafe])).toBe(target)
  })

  test('drops the target when its Place is deleted', () => {
    expect(reconcileSavedPlaceTarget(savedPlaceSelection(cafe), [])).toBeNull()
  })

  test('refreshes an edited Place and keeps the target id', () => {
    const target = { ...savedPlaceSelection(cafe), id: 'direction-saved-place-c1' }
    const edited: Place = {
      ...cafe,
      name: 'Workshop',
      icon: 'workshop',
      centerLatitude: 50.01,
      privacyZoneEnabled: true,
    }
    expect(reconcileSavedPlaceTarget(target, [edited])).toEqual({
      ...savedPlaceSelection(edited),
      id: 'direction-saved-place-c1',
    })
  })

  test('leaves targets that are not saved Places alone', () => {
    const target = coordinateSelection(19, 50, 'coordinate')
    expect(reconcileSavedPlaceTarget(target, [])).toBe(target)
  })
})
