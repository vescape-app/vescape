import { AppState } from 'react-native'
import { create } from 'zustand'

import {
  addBreakersListener,
  getBreakers,
  setBreakerOverride,
  type BreakersSnapshot,
} from 'vescape-core'

import type { BreakerKey } from '../constants/breakers'

const EMPTY_SNAPSHOT: BreakersSnapshot = {
  breakers: [],
  remote: [],
  overrides: {},
}

interface BreakersState {
  breakers: string[]
  remote: string[]
  overrides: Record<string, boolean>
  replace: (snapshot: BreakersSnapshot) => void
}

export const useBreakersStore = create<BreakersState>((set) => ({
  ...EMPTY_SNAPSHOT,
  replace: (snapshot) =>
    set({
      breakers: snapshot.breakers,
      remote: snapshot.remote,
      overrides: snapshot.overrides,
    }),
}))

export function startBreakersSync(): () => void {
  const project = () => useBreakersStore.getState().replace(getBreakers())
  const sub = addBreakersListener((snapshot) => useBreakersStore.getState().replace(snapshot))
  project()
  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') project()
  })
  return () => {
    sub.remove()
    appStateSub.remove()
  }
}

export function useBreaker(key: BreakerKey): boolean {
  return useBreakersStore((state) => state.breakers.includes(key))
}

export function setDevBreakerOverride(key: string, enabled: boolean | null): void {
  setBreakerOverride(key, enabled)
}
