import { expect, test } from 'bun:test'

import { externalBatteryStatus, savedBoardId } from '@/modules/battery/lib/externalBattery'

const linked = { typeLabel: 'SSBMS', linked: true, phase: 'idle', error: null } as const

test('an unsupported type outranks the missing link, since linking could not help', () => {
  expect(externalBatteryStatus({ ...linked, typeLabel: null, linked: false }).label).toBe(
    'Not supported',
  )
  expect(externalBatteryStatus({ ...linked, linked: false }).label).toBe('Not set up on this phone')
})

test('a retrying battery reads as not connected and says why', () => {
  expect(externalBatteryStatus({ ...linked, phase: 'connecting' }).label).toBe('Connecting…')
  const failed = externalBatteryStatus({ ...linked, phase: 'connecting', error: 'timeout' })
  expect(failed.label).toBe('Not connected')
  expect(failed.detail).toContain('did not answer')
})

test('a battery whose Board was deleted is standalone', () => {
  expect(savedBoardId({ boardId: 'gone' }, [{ id: 'kept' }])).toBeNull()
  expect(savedBoardId({ boardId: 'kept' }, [{ id: 'kept' }])).toBe('kept')
})
