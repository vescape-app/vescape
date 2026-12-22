import { create } from 'zustand'
import {
  addExternalBatteryDeviceListener,
  addExternalBatteryScanErrorListener,
  addExternalBatteryStateListener,
  setExternalBatteryScanning,
  setWatchedExternalBatteries,
  type ExternalBattery,
  type ExternalBatteryCandidate,
  type ExternalBatteryDeviceEvent,
  type ExternalBatteryScanErrorEvent,
} from 'vescape-core'

interface ExternalBatteryState {
  batteries: ExternalBattery[]
  candidate: ExternalBatteryCandidate | null
  devices: ExternalBatteryDeviceEvent[]
  scanError: ExternalBatteryScanErrorEvent['error'] | null
}

export const useExternalBatteryStore = create<ExternalBatteryState>(() => ({
  batteries: [],
  candidate: null,
  devices: [],
  scanError: null,
}))

export function startExternalBatteryMirror(): () => void {
  const subscription = addExternalBatteryStateListener(({ batteries, candidate }) => {
    useExternalBatteryStore.setState({ batteries, candidate })
  })
  return () => subscription.remove()
}

export function startExternalBatteryScan(): () => void {
  const { setState } = useExternalBatteryStore
  const devices = addExternalBatteryDeviceListener((found) => {
    setState((state) => ({
      scanError: null,
      devices: state.devices.some((device) => device.id === found.id)
        ? state.devices.map((device) => (device.id === found.id ? found : device))
        : [...state.devices, found],
    }))
  })
  const errors = addExternalBatteryScanErrorListener(({ error }) => setState({ scanError: error }))
  setState({ devices: [], scanError: null })
  setExternalBatteryScanning(true)
  return () => {
    devices.remove()
    errors.remove()
    setExternalBatteryScanning(false)
  }
}

const watchers = new Map<symbol, readonly string[]>()

function publishWatched() {
  setWatchedExternalBatteries([...new Set([...watchers.values()].flat())])
}

export function watchExternalBatteries(batteryIds: readonly string[]): () => void {
  const watcher = Symbol()
  watchers.set(watcher, batteryIds)
  publishWatched()
  return () => {
    watchers.delete(watcher)
    publishWatched()
  }
}
