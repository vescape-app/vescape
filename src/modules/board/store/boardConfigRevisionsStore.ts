import { create } from 'zustand'

interface BoardConfigRevisionsState {
  generation: number
  invalidate: () => void
}

export const useBoardConfigRevisionsStore = create<BoardConfigRevisionsState>((set) => ({
  generation: 0,
  invalidate: () => set((state) => ({ generation: state.generation + 1 })),
}))
