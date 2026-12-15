import { beforeEach, expect, mock, test } from 'bun:test'
import type { ExternalBatteryDeviceEvent } from 'vescape-core'

const actualVescapeCore = await import('@/../modules/vescape-core/src/index')

const setWatchedExternalBatteries = mock((_ids: string[]) => {})
const setExternalBatteryScanning = mock((_scanning: boolean) => {})
let emitDevice: (event: ExternalBatteryDeviceEvent) => void = () => {}

mock.module('vescape-core', () => ({
  ...actualVescapeCore,
  setWatchedExternalBatteries,
  setExternalBatteryScanning,
  addExternalBatteryDeviceListener: (cb: typeof emitDevice) => {
    emitDevice = cb
    return { remove: () => {} }
  },
  addExternalBatteryScanErrorListener: () => ({ remove: () => {} }),
}))

const { startExternalBatteryScan, useExternalBatteryStore, watchExternalBatteries } =
  await import('@/modules/battery/store/externalBatteryStore')

beforeEach(() => {
  setWatchedExternalBatteries.mockClear()
  setExternalBatteryScanning.mockClear()
})

test('a screen that opens before the previous one closes keeps its own batteries watched', () => {
  const closeFirst = watchExternalBatteries(['a', 'b'])
  const closeSecond = watchExternalBatteries(['b'])
  expect(setWatchedExternalBatteries).toHaveBeenLastCalledWith(['a', 'b'])

  closeFirst()
  expect(setWatchedExternalBatteries).toHaveBeenLastCalledWith(['b'])

  closeSecond()
  expect(setWatchedExternalBatteries).toHaveBeenLastCalledWith([])
})

test('a repeated advertisement updates its row, and a new scan starts empty', () => {
  const found = { id: 'AA', name: 'SSBMS', type: 'ssbms', typeLabel: 'SSBMS', rssi: -70 }
  const stop = startExternalBatteryScan()
  emitDevice(found)
  emitDevice({ ...found, id: 'BB' })
  emitDevice({ ...found, rssi: -50 })
  expect(useExternalBatteryStore.getState().devices.map(({ id, rssi }) => [id, rssi])).toEqual([
    ['AA', -50],
    ['BB', -70],
  ])

  stop()
  expect(setExternalBatteryScanning).toHaveBeenLastCalledWith(false)
  startExternalBatteryScan()
  expect(useExternalBatteryStore.getState().devices).toEqual([])
})
