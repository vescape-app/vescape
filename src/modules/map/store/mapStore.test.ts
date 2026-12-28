import { beforeEach, expect, mock, test } from 'bun:test'

const actualVescapeCore = await import('@/../modules/vescape-core/src/index')

let settings = {
  directionPointLatitude: null as number | null,
  directionPointLongitude: null as number | null,
}
let writeError: Error | null = null

const setDirectionPoint = mock(async (latitude: number | null, longitude: number | null) => {
  if (writeError) throw writeError
  settings = { directionPointLatitude: latitude, directionPointLongitude: longitude }
})
const getSettings = mock(async () => settings)

mock.module('vescape-core', () => ({
  ...actualVescapeCore,
  setDirectionPoint,
  getSettings,
}))

const { useMapStore } = await import('@/modules/map/store/mapStore')

beforeEach(() => {
  settings = { directionPointLatitude: null, directionPointLongitude: null }
  writeError = null
  useMapStore.setState({
    directionPoint: null,
    navigation: null,
    acceptedNavigationRevision: null,
    error: null,
  })
  setDirectionPoint.mockClear()
  getSettings.mockClear()
})

test('the direction point round-trips through native settings', async () => {
  await useMapStore.getState().setDirectionPoint(52.5, 21.5)
  expect(setDirectionPoint).toHaveBeenCalledWith(52.5, 21.5)

  useMapStore.setState({ directionPoint: null })
  await useMapStore.getState().loadDirectionPoint()
  expect(useMapStore.getState().directionPoint).toEqual({ latitude: 52.5, longitude: 21.5 })

  await useMapStore.getState().clearDirectionPoint()
  expect(setDirectionPoint).toHaveBeenLastCalledWith(null, null)
  expect(useMapStore.getState().directionPoint).toBeNull()
})

test('a refused write puts the previous direction point back', async () => {
  await useMapStore.getState().setDirectionPoint(52.5, 21.5)

  writeError = new Error('nope')
  await useMapStore.getState().setDirectionPoint(10, 10)

  const state = useMapStore.getState()
  expect(state.directionPoint).toEqual({ latitude: 52.5, longitude: 21.5 })
  expect(state.error).toBe('Could not save the direction point.')
})

test('clearing an already empty direction point does not write', async () => {
  await useMapStore.getState().clearDirectionPoint()
  expect(setDirectionPoint).not.toHaveBeenCalled()
})

test('accepted navigation follows automatic replacements but not rider intents', () => {
  const navigation = {
    target: { latitude: 52.5, longitude: 21.5 },
    profile: 'walking' as const,
    computedAtMs: 1_000,
    revision: 1,
    automatic: false,
    status: 'ready' as const,
    distanceMeters: 2_000,
    durationSeconds: 600,
    coordinates: [
      [21.4, 52.4],
      [21.5, 52.5],
    ] as [number, number][],
  }
  const accepted = () => useMapStore.getState().acceptedNavigationRevision

  useMapStore.getState().replaceNavigation(navigation, false)
  useMapStore.getState().acceptNavigation()
  useMapStore.getState().replaceNavigation(navigation, true)
  expect(accepted()).toBe(1)

  useMapStore.getState().replaceNavigation({ ...navigation, revision: 2, automatic: true }, false)
  expect(accepted()).toBe(2)

  useMapStore.getState().replaceNavigation({ ...navigation, revision: 3 }, false)
  expect(accepted()).toBeNull()
})

test('near-target proximity updates from navigation events and resets when target moves or clears', async () => {
  useMapStore.getState().replaceNavigation(null, false, true)
  expect(useMapStore.getState().navigationNearTarget).toBe(true)

  await useMapStore.getState().setDirectionPoint(52.5, 21.5)
  expect(useMapStore.getState().navigationNearTarget).toBe(false)

  useMapStore.getState().replaceNavigation(null, false, true)
  await useMapStore.getState().clearDirectionPoint()
  expect(useMapStore.getState().navigationNearTarget).toBe(false)
})
