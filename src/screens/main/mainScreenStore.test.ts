import { beforeEach, describe, expect, test } from 'bun:test'

import type { MapSelection } from '@/modules/map/lib/mapSelection'
import {
  selectAddPanel,
  selectTargetPanel,
  useMainScreenStore,
} from '@/screens/main/mainScreenStore'

const target: MapSelection = {
  type: 'coordinate',
  id: 'target-1',
  latitude: 54.35,
  longitude: 18.64,
  title: 'Dropped pin',
  subtitle: null,
}
const targetPanel = { kind: 'target', target, editing: false } as const

beforeEach(() => {
  useMainScreenStore.getState().reset()
})

describe('map panel', () => {
  test('opening a panel replaces the one before it', () => {
    const store = useMainScreenStore.getState()

    store.openMapPanel({ kind: 'search', over: null })
    store.openMapPanel({ kind: 'filter' })
    expect(useMainScreenStore.getState().mapPanel).toEqual({ kind: 'filter' })

    store.toggleMapSelector('style')
    expect(useMainScreenStore.getState().mapPanel).toEqual({ kind: 'style', over: null })
  })

  test('a selector opens above the add menu and gives it back', () => {
    const store = useMainScreenStore.getState()

    store.openMapPanel({ kind: 'add', zoomed: true })
    store.toggleMapSelector('style')
    store.toggleMapSelector('navigation')
    expect(selectAddPanel(useMainScreenStore.getState())).toEqual({ kind: 'add', zoomed: true })

    store.toggleMapSelector('navigation')
    expect(useMainScreenStore.getState().mapPanel).toEqual({ kind: 'add', zoomed: true })
  })

  test('dismissTop closes one level at a time and reports it', () => {
    const store = useMainScreenStore.getState()

    store.openMapPanel(targetPanel)
    store.toggleMapSelector('style')
    expect(store.dismissTop()?.kind).toBe('style')
    expect(store.dismissTop()).toEqual(targetPanel)
    expect(store.dismissTop()).toBeNull()
  })

  test('touching the map keeps the add menu and the selected target', () => {
    const store = useMainScreenStore.getState()

    for (const panel of [targetPanel, { kind: 'add', zoomed: false } as const]) {
      store.openMapPanel(panel)
      store.toggleMapSelector('style')
      store.dismissTransientPanel()
      store.dismissTransientPanel()
      expect(useMainScreenStore.getState().mapPanel).toEqual(panel)
    }

    store.openMapPanel({ kind: 'search', over: null })
    store.dismissTransientPanel()
    expect(useMainScreenStore.getState().mapPanel).toBeNull()
  })

  test('only a selected target survives a mode change, until the live screen', () => {
    const store = useMainScreenStore.getState()

    store.enterMode('map')
    store.openMapPanel(targetPanel)
    store.toggleMapSelector('style')
    store.enterMode('weather')
    expect(useMainScreenStore.getState().mapPanel).toEqual(targetPanel)

    store.enterMode('telemetry')
    expect(selectTargetPanel(useMainScreenStore.getState())).toBeNull()

    store.enterMode('map')
    store.openMapPanel({ kind: 'add', zoomed: true })
    store.enterMode('weather')
    expect(useMainScreenStore.getState().mapPanel).toBeNull()
  })
})

describe('history session', () => {
  test('returning to the live screen closes the ride review', () => {
    const store = useMainScreenStore.getState()

    store.enterMode('history')
    store.setHistoryTab('favorites')
    store.openFavorite('favorite-1')
    store.setHistorySheetVisible(true)
    store.beginTrim({ startMs: 1_000, endMs: 2_000 }, 'favorite-1')
    store.enterMode('telemetry')

    expect(useMainScreenStore.getState()).toMatchObject({
      mode: 'telemetry',
      historyTab: 'history',
      openFavoriteId: null,
      historySheetVisible: false,
      trimRange: null,
      trimFavoriteId: null,
    })
  })

  test('ends Favorite trimming when the ride context changes', () => {
    const store = useMainScreenStore.getState()

    store.beginTrim({ startMs: 1_000, endMs: 2_000 })
    store.setHistoryTab('favorites')
    expect(useMainScreenStore.getState().trimRange).toBe(null)

    store.beginTrim({ startMs: 3_000, endMs: 4_000 })
    store.openFavorite('favorite-1')
    expect(useMainScreenStore.getState().trimRange).toBe(null)
  })
})
