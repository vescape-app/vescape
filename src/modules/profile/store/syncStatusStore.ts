import { create } from 'zustand'
import type { SyncStatusSnapshot } from 'vescape-core'

interface SyncStatusStore {
  status: SyncStatusSnapshot | null
  loaded: boolean
  setStatus: (status: SyncStatusSnapshot) => void
}

export const useSyncStatusStore = create<SyncStatusStore>((set) => ({
  status: null,
  loaded: false,
  setStatus: (status) => set({ status, loaded: true }),
}))
