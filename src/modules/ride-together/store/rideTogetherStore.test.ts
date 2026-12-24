import { beforeEach, expect, mock, test } from 'bun:test'
import type { PublicRideStatus } from 'vescape-core'

type Listener<T> = (event: T) => void

const connectionListeners: Listener<{ state: string }>[] = []
const signalAvailabilityListeners: Listener<unknown>[] = []
const errorListeners: Listener<{ message: string }>[] = []
const locationListeners: Listener<{ latitude: number; longitude: number }>[] = []
const publicRideStatusListeners: Listener<unknown>[] = []
const publicRidersListeners: Listener<{ riders: unknown[]; now: number | null }>[] = []
const publicPinsListeners: Listener<unknown>[] = []
const recentRidersListeners: Listener<{ riders: unknown[] }>[] = []
const setManualPublicRideSharing = mock((_enabled: boolean) => {})
const setPublicRide = mock((_on: boolean, _until: number | null) => {})
const setPublicRideVisibility = mock((_visibility: 'everyone' | 'friends') => {})

const startRideTogetherObserve = mock(() => {})
const stopRideTogetherObserve = mock(() => {})
const watchPublicRiders = mock(() => {})
const stopWatchingPublicRiders = mock(() => {})
function subscribe<T>(listeners: Listener<T>[], listener: Listener<T>) {
  listeners.push(listener)
  return {
    remove() {
      const index = listeners.indexOf(listener)
      if (index !== -1) listeners.splice(index, 1)
    },
  }
}

await import('@/modules/board/store/bleStore')

mock.module('vescape-core', () => ({
  addRideTogetherConnectionListener: (listener: Listener<{ state: string }>) =>
    subscribe(connectionListeners, listener),
  addRideTogetherSignalAvailabilityListener: (listener: Listener<unknown>) =>
    subscribe(signalAvailabilityListeners, listener),
  sendRideTogetherSignal: () => {},
  clearRideTogetherSignal: () => {},
  sendRideTogetherHazard: () => {},
  clearRideTogetherHazard: () => {},
  addRideTogetherErrorListener: (listener: Listener<{ message: string }>) =>
    subscribe(errorListeners, listener),
  addLocationListener: (listener: Listener<{ latitude: number; longitude: number }>) =>
    subscribe(locationListeners, listener),
  addPublicRideStatusListener: (listener: Listener<unknown>) =>
    subscribe(publicRideStatusListeners, listener),
  addPublicRidersListener: (listener: Listener<{ riders: unknown[]; now: number | null }>) =>
    subscribe(publicRidersListeners, listener),
  addPublicPinsListener: (listener: Listener<unknown>) => subscribe(publicPinsListeners, listener),
  addRecentRidersListener: (listener: Listener<{ riders: unknown[] }>) =>
    subscribe(recentRidersListeners, listener),
  setPublicRide,
  setPublicRideVisibility,
  setManualPublicRideSharing,
  startRideTogetherObserve,
  stopRideTogetherObserve,
  watchPublicRiders,
  stopWatchingPublicRiders,
  getCompanionPresenceBoards: async () => [],
  addCompanionPresenceBoard: async () => undefined,
  removeCompanionPresenceBoard: async () => undefined,
  setCompanionPresenceEnabled: async () => undefined,
}))

function resetListeners() {
  connectionListeners.length = 0
  signalAvailabilityListeners.length = 0
  errorListeners.length = 0
  locationListeners.length = 0
  publicRideStatusListeners.length = 0
  publicRidersListeners.length = 0
  publicPinsListeners.length = 0
  recentRidersListeners.length = 0
}

beforeEach(async () => {
  resetListeners()
  startRideTogetherObserve.mockClear()
  stopRideTogetherObserve.mockClear()
  watchPublicRiders.mockClear()
  stopWatchingPublicRiders.mockClear()
  setPublicRide.mockClear()
  setPublicRideVisibility.mockClear()
  setManualPublicRideSharing.mockClear()
  const { useRideTogetherStore } = await import('@/modules/ride-together/store/rideTogetherStore')
  useRideTogetherStore.setState({
    connection: 'idle',
    ownLocation: null,
    rosterRows: [],
    relayClock: null,
    error: null,
    focusRequest: null,
    observing: false,
  })
})

test('the public ride switch mirrors native and sends the end time for hours', async () => {
  const { useRideTogetherStore } = await import('@/modules/ride-together/store/rideTogetherStore')
  useRideTogetherStore.getState().startObserving()

  const before = Date.now()
  useRideTogetherStore.getState().setPublicRide({ mode: 'hours', hours: 2 })
  const [on, until] = setPublicRide.mock.calls[0]
  expect(on).toBe(true)
  expect(until).toBeGreaterThanOrEqual(before + 2 * 3_600_000)

  useRideTogetherStore.getState().setPublicRide({ mode: 'always' })
  expect(setPublicRide.mock.calls[1]).toEqual([true, null])

  const status: PublicRideStatus = {
    activation: 'board',
    until: null,
    visibility: 'everyone',
    live: true,
    supported: true,
    visibilitySupported: true,
    reason: null,
  }
  publicRideStatusListeners.forEach((listener) => listener(status))
  expect(useRideTogetherStore.getState().publicRide).toEqual(status)

  useRideTogetherStore.getState().setPublicRideVisibility('friends')
  expect(setPublicRideVisibility.mock.calls).toEqual([['friends']])
})

test('manual sharing sends a separate native intent and waits for native status', async () => {
  const { useRideTogetherStore } = await import('@/modules/ride-together/store/rideTogetherStore')
  useRideTogetherStore.getState().startObserving()

  const status: PublicRideStatus = {
    activation: 'waiting',
    until: Date.now() + 3_600_000,
    visibility: 'everyone',
    live: false,
    supported: true,
    visibilitySupported: true,
    reason: null,
  }
  publicRideStatusListeners.forEach((listener) => listener(status))
  useRideTogetherStore.getState().setManualPublicRideSharing(true)
  expect(useRideTogetherStore.getState().publicRide).toEqual(status)

  const started: PublicRideStatus = { ...status, activation: 'phone' }
  publicRideStatusListeners.forEach((listener) => listener(started))
  expect(useRideTogetherStore.getState().publicRide).toEqual(started)
  useRideTogetherStore.getState().setManualPublicRideSharing(false)
  expect(useRideTogetherStore.getState().publicRide).toEqual(started)

  const handedOff: PublicRideStatus = { ...started, activation: 'board' }
  publicRideStatusListeners.forEach((listener) => listener(handedOff))
  expect(useRideTogetherStore.getState().publicRide).toEqual(handedOff)

  expect(setManualPublicRideSharing.mock.calls).toEqual([[true], [false]])
  expect(setPublicRide).not.toHaveBeenCalled()
  useRideTogetherStore.getState().stopObserving()
})

test('looks around with the switch off and shows public riders outside a ride', async () => {
  const { useRideTogetherStore } = await import('@/modules/ride-together/store/rideTogetherStore')
  useRideTogetherStore.getState().startObserving()
  expect(watchPublicRiders).toHaveBeenCalledTimes(1)

  const near = {
    accountId: 'a1',
    nick: 'Ana',
    presence: { lat: 1, lng: 2 },
    stale: false,
    away: false,
    lastSeen: 0,
  }
  publicRidersListeners.forEach((listener) => listener({ riders: [near], now: null }))
  expect(useRideTogetherStore.getState().rosterRows.map((row) => row.id)).toEqual(['a1'])

  locationListeners.forEach((listener) => listener({ latitude: 1, longitude: 2 }))
  expect(watchPublicRiders).toHaveBeenCalledTimes(1)

  useRideTogetherStore.getState().stopObserving()
  expect(stopWatchingPublicRiders).toHaveBeenCalledTimes(1)
})

test('public pins pin other riders, a far-away friend included, and keep the own pins apart', async () => {
  const { ownPin, useRideTogetherStore } =
    await import('@/modules/ride-together/store/rideTogetherStore')
  useRideTogetherStore.getState().startObserving()
  const signal = { kind: 'serious', lat: 1, lng: 2, startedAt: 5, expiresAt: 9 }
  const own = { kind: 'wait', lat: 1, lng: 2, startedAt: 6, expiresAt: 10 }
  publicPinsListeners.forEach((listener) =>
    listener({
      pins: [{ accountId: 'friend', nick: 'Ola', signal, hazard: null }],
      own: { signal: own, hazard: null },
      now: 7,
    }),
  )
  const state = useRideTogetherStore.getState()
  expect(state.rosterRows).toMatchObject([{ id: 'friend', name: 'Ola', signal, isSelf: false }])
  expect(state.relayClock?.relayNow).toBe(7)
  expect(ownPin(state, 'signal')).toBe(own)
  useRideTogetherStore.getState().stopObserving()
})

test('distant friends remain in rosterRows even when more than 20 nearby riders are present', async () => {
  const { useRideTogetherStore } = await import('@/modules/ride-together/store/rideTogetherStore')
  useRideTogetherStore.getState().startObserving()
  locationListeners.forEach((listener) => listener({ latitude: 50, longitude: 20 }))
  const nearby = Array.from({ length: 25 }, (_, i) => ({
    accountId: `stranger-${i}`,
    nick: `S${i}`,
    presence: { lat: 50 + (i + 1) * 0.001, lng: 20 },
    stale: false,
    away: false,
    lastSeen: 0,
  }))
  const distantFriend = {
    accountId: 'far-friend',
    nick: 'Ola',
    presence: { lat: 40.7128, lng: -74.006 },
    stale: false,
    away: false,
    lastSeen: 0,
  }
  publicRidersListeners.forEach((listener) =>
    listener({ riders: [...nearby, distantFriend], now: null }),
  )
  expect(useRideTogetherStore.getState().rosterRows.map((row) => row.id)).toContain('far-friend')
  useRideTogetherStore.getState().stopObserving()
})

test('mirrors recent riders from native and drops them when observing stops', async () => {
  const { useRideTogetherStore } = await import('@/modules/ride-together/store/rideTogetherStore')
  useRideTogetherStore.getState().startObserving()
  const recent = {
    accountId: 'a',
    nick: 'Ola',
    nationality: null,
    distanceKm: 2,
    lastSeenDay: '2026-06-30',
  }
  recentRidersListeners.forEach((listener) => listener({ riders: [recent] }))
  expect(useRideTogetherStore.getState().recentRiders).toEqual([recent])
  useRideTogetherStore.getState().stopObserving()
  expect(useRideTogetherStore.getState().recentRiders).toEqual([])
})
