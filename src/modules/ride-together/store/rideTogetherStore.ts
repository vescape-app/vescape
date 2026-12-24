import { create } from 'zustand'
import {
  addRideTogetherConnectionListener,
  addRideTogetherErrorListener,
  addRideTogetherSignalAvailabilityListener,
  addLocationListener,
  addPublicPinsListener,
  addPublicRidersListener,
  addPublicRideStatusListener,
  addRecentRidersListener,
  clearRideTogetherHazard,
  clearRideTogetherSignal,
  sendRideTogetherHazard,
  sendRideTogetherSignal,
  setPublicRide,
  setPublicRideVisibility,
  setManualPublicRideSharing,
  startRideTogetherObserve,
  stopRideTogetherObserve,
  stopWatchingPublicRiders,
  watchPublicRiders,
  type RideTogetherConnectionState,
  type RideTogetherSignalAvailability,
  type RideTogetherPin,
  type PublicRider,
  type PublicRiderPins,
  type PublicRideStatus,
  type RecentRider,
  type PublicRideVisibility,
  type RideHazardKind,
  type RiderSignalKind,
} from 'vescape-core'

import { publicRideUntil, type PublicRideChoice } from '@/modules/ride-together/lib/publicRide'
import { monotonicNowMs, type RelayClock } from '@/modules/ride-together/lib/riderSignal'
import {
  publicRiderRoster,
  rosterRowsEqual,
  type RosterRider,
} from '@/modules/ride-together/lib/roster'
import { SERVER_WS_URL } from '@/config/server'

type TimerHandle = ReturnType<typeof setInterval>

interface RideTogetherState {
  connection: RideTogetherConnectionState
  ownLocation: { lat: number; lng: number } | null

  rosterRows: RosterRider[]
  relayClock: RelayClock | null
  signalAvailability: RideTogetherSignalAvailability
  error: string | null
  focusRequest: { riderId: string; nonce: number } | null
  observing: boolean
  publicRide: PublicRideStatus
  publicRideAt: number
  publicRiders: PublicRider[]
  publicPins: PublicRiderPins[]
  recentRiders: RecentRider[]
  publicOwnPins: OwnPins
  startObserving: () => void
  stopObserving: () => void
  setPublicRide: (choice: PublicRideChoice) => void
  setPublicRideVisibility: (visibility: PublicRideVisibility) => void
  setManualPublicRideSharing: (enabled: boolean) => void
  sendSignal: (kind: RiderSignalKind) => void
  clearSignal: () => void
  sendHazard: (kind: RideHazardKind) => void
  clearHazard: () => void
  focusRider: (riderId: string) => void
  clearError: () => void
}

interface OwnPins {
  signal: RideTogetherPin | null
  hazard: RideTogetherPin | null
}

const NO_OWN_PINS: OwnPins = { signal: null, hazard: null }

const NO_SIGNAL_AVAILABILITY: RideTogetherSignalAvailability = {
  supported: false,
  hazardsSupported: false,
  insidePrivacyZone: true,
  hasRecentFix: false,
}

const PUBLIC_RIDE_OFF: PublicRideStatus = {
  activation: 'off',
  until: null,
  visibility: 'everyone',
  live: false,
  supported: false,
  visibilitySupported: false,
  reason: null,
}

let subscriptions: { remove: () => void }[] = []
let rosterFreshnessTimer: TimerHandle | null = null

export const useRideTogetherStore = create<RideTogetherState>((set, get) => ({
  connection: 'idle',

  ownLocation: null,

  rosterRows: [],
  relayClock: null,
  signalAvailability: NO_SIGNAL_AVAILABILITY,
  error: null,
  focusRequest: null,
  observing: false,
  publicRide: PUBLIC_RIDE_OFF,
  publicRideAt: 0,
  publicRiders: [],
  publicPins: [],
  recentRiders: [],
  publicOwnPins: NO_OWN_PINS,

  startObserving() {
    if (get().observing) return
    subscriptions = [
      addRideTogetherConnectionListener(({ state }) => {
        set(
          state === 'blocked'
            ? {
                connection: state,

                rosterRows: [],
                recentRiders: [],
                error: null,
              }
            : { connection: state },
        )
      }),
      addRideTogetherSignalAvailabilityListener((signalAvailability) =>
        set({ signalAvailability }),
      ),
      addRideTogetherErrorListener(({ message }) => set({ error: message })),
      addPublicRideStatusListener((publicRide) => set({ publicRide, publicRideAt: Date.now() })),
      addPublicRidersListener(({ riders }) =>
        set((state) => deriveRoster({}, { ...state, publicRiders: riders })),
      ),
      addPublicPinsListener(({ pins, own, now }) =>
        set((state) => ({
          ...deriveRoster({}, { ...state, publicPins: pins }),
          publicPins: pins,
          publicOwnPins: own,
          relayClock: { relayNow: now, receivedAt: monotonicNowMs() },
        })),
      ),
      addRecentRidersListener(({ riders }) => set({ recentRiders: riders })),
      addLocationListener(({ latitude, longitude }) => {
        set((state) => {
          const next = {
            ...state,
            ownLocation: { lat: latitude, lng: longitude },
          }
          return { ...next, ...deriveRoster({}, next) }
        })
      }),
    ]
    rosterFreshnessTimer = setInterval(() => {
      set((state) => deriveRoster({}, state))
    }, 1_000)
    set({ observing: true })
    startRideTogetherObserve(SERVER_WS_URL)
    watchPublicRiders()
  },

  stopObserving() {
    if (!get().observing) return
    stopWatchingPublicRiders()
    stopRideTogetherObserve()
    subscriptions.forEach((sub) => sub.remove())
    subscriptions = []
    if (rosterFreshnessTimer) {
      clearInterval(rosterFreshnessTimer)
      rosterFreshnessTimer = null
    }
    set({
      observing: false,
      connection: 'idle',

      ownLocation: null,

      rosterRows: [],
      relayClock: null,
      signalAvailability: NO_SIGNAL_AVAILABILITY,
      error: null,
      focusRequest: null,
      publicRide: PUBLIC_RIDE_OFF,
      publicRideAt: 0,
      publicRiders: [],
      publicPins: [],
      recentRiders: [],
      publicOwnPins: NO_OWN_PINS,
    })
  },

  setPublicRide(choice) {
    setPublicRide(choice.mode !== 'off', publicRideUntil(choice, Date.now()))
  },

  setPublicRideVisibility,

  setManualPublicRideSharing,

  sendSignal(kind) {
    sendRideTogetherSignal(kind)
  },

  clearSignal() {
    clearRideTogetherSignal()
  },

  sendHazard(kind) {
    sendRideTogetherHazard(kind)
  },

  clearHazard() {
    clearRideTogetherHazard()
  },

  focusRider(riderId) {
    set((state) => ({ focusRequest: { riderId, nonce: (state.focusRequest?.nonce ?? 0) + 1 } }))
  },

  clearError() {
    set({ error: null })
  },
}))

export function ownPin(state: RideTogetherState, slot: keyof OwnPins): RideTogetherPin | null {
  return state.publicOwnPins[slot]
}

function deriveRoster(
  _patch: Record<string, never>,
  current: RideTogetherState,
): Pick<RideTogetherState, 'rosterRows' | 'publicRiders'> {
  const rows = publicRiderRoster(
    current.publicRiders,
    current.ownLocation,
    current.publicPins,
    Infinity,
  )
  return {
    publicRiders: current.publicRiders,
    rosterRows: rosterRowsEqual(rows, current.rosterRows) ? current.rosterRows : rows,
  }
}
