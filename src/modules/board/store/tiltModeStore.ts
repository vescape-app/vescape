import { create } from 'zustand'

export type TiltMode = 'joystick' | 'distance' | 'time'

interface TiltModeState {
  mode: TiltMode
  setMode: (mode: TiltMode) => void
}

export const useTiltModeStore = create<TiltModeState>((set) => ({
  mode: 'joystick',
  setMode: (mode) => set({ mode }),
}))
