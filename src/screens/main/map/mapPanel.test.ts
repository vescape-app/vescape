import { beforeEach, expect, mock, test } from 'bun:test'

import { coordinateSelection } from '@/modules/map/lib/mapSelection'
import type { MapRef } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import {
  aimAddMenu,
  closeMapPanel,
  dismissTopMapPanel,
  openAddMenuAt,
  openMapPanel,
  openSearch,
} from '@/screens/main/map/mapPanel'
import { selectMapTarget } from '@/screens/main/map/mapTargets'

const zoomBy = mock((_delta: number) => {})
const centerCoordinatePreservingCamera = mock((_coordinate: [number, number]) => {})
const mapRef = { current: { zoomBy, centerCoordinatePreservingCamera } } as unknown as MapRef
const target = { latitude: 54.35, longitude: 18.64 }
const selection = coordinateSelection(18.64, 54.35, 'coordinate')

beforeEach(() => {
  useMainScreenStore.getState().reset()
  zoomBy.mockClear()
  centerCoordinatePreservingCamera.mockClear()
})

test('every way out of the add menu gives back the zoom it took', () => {
  const exits = [
    dismissTopMapPanel,
    closeMapPanel,
    openSearch,
    (ref: MapRef) => openMapPanel('filter', ref),
    (ref: MapRef) => selectMapTarget(selection, ref),
  ]
  for (const leave of exits) {
    zoomBy.mockClear()
    openMapPanel('add', mapRef)
    leave(mapRef)
    expect(zoomBy.mock.calls.map(([delta]) => delta)).toEqual([0.45, -0.45])
  }
})

test('re-aiming an open add menu still gives back its zoom', () => {
  openMapPanel('add', mapRef)
  openAddMenuAt(target, mapRef)
  closeMapPanel(mapRef)
  expect(zoomBy.mock.calls.map(([delta]) => delta)).toEqual([0.45, -0.45])
})

test('closing search returns to the target that was selected', () => {
  selectMapTarget(selection, mapRef)
  openSearch(mapRef)
  expect(useMainScreenStore.getState().mapPanel?.kind).toBe('search')
  dismissTopMapPanel(mapRef)
  expect(useMainScreenStore.getState().mapPanel).toMatchObject({
    kind: 'target',
    target: selection,
  })
})

test('Back closes a selector above the add menu before the menu itself', () => {
  openMapPanel('add', mapRef)
  useMainScreenStore.getState().toggleMapSelector('style')
  zoomBy.mockClear()

  dismissTopMapPanel(mapRef)
  expect(zoomBy).not.toHaveBeenCalled()
  expect(useMainScreenStore.getState().mapPanel?.kind).toBe('add')

  dismissTopMapPanel(mapRef)
  expect(zoomBy).toHaveBeenCalledWith(-0.45)
})

test('an add menu opened on a point centers it and leaves the zoom alone', () => {
  openAddMenuAt(target, mapRef)
  expect(centerCoordinatePreservingCamera).toHaveBeenCalledWith([18.64, 54.35])
  closeMapPanel(mapRef)
  expect(zoomBy).not.toHaveBeenCalled()
})

test('a map press moves the aim only while the add menu is open', () => {
  expect(aimAddMenu(target, mapRef)).toBe(false)
  openMapPanel('add', mapRef)
  expect(aimAddMenu(target, mapRef)).toBe(true)
  expect(centerCoordinatePreservingCamera).toHaveBeenCalledTimes(1)
})
