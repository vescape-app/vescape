import type { EventSubscription } from 'expo-modules-core'

import type { DeviceFoundEvent } from './index'

const SMOKE_BOARD_SCAN_RESULT: DeviceFoundEvent = {
  id: 'E2:E2:E2:E2:E2:01',
  name: 'E2E VESC Board',
  rssi: -48,
  serviceUUIDs: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'],
}

let scanActive = false
let scanTimer: ReturnType<typeof setTimeout> | null = null
const deviceListeners = new Set<(event: DeviceFoundEvent) => void>()

function clearScanTimer(): void {
  if (scanTimer) {
    clearTimeout(scanTimer)
    scanTimer = null
  }
}

export const smokeFakeScan = {
  scan(): void {
    scanActive = true
    clearScanTimer()
    scanTimer = setTimeout(() => {
      scanTimer = null
      if (!scanActive) return
      for (const listener of deviceListeners) listener(SMOKE_BOARD_SCAN_RESULT)
    }, 300)
  },

  stopScan(): void {
    scanActive = false
    clearScanTimer()
  },

  addDeviceListener(cb: (event: DeviceFoundEvent) => void): EventSubscription {
    deviceListeners.add(cb)
    return { remove: () => deviceListeners.delete(cb) }
  },
}
