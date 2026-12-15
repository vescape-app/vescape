import { create } from 'zustand'
import type { SyncStatusSnapshot } from 'vescape-core'

interface SyncStatusStore {
  status: SyncStatusSnapshot | null
  setStatus: (status: SyncStatusSnapshot) => void
}

export const useSyncStatusStore = create<SyncStatusStore>((set) => ({
  status: null,
  setStatus: (status) => set({ status }),
}))
