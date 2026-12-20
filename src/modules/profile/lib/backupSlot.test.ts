import { describe, expect, test } from 'bun:test'
import type { SyncStatusSnapshot } from 'vescape-core'

import { backupProgressFraction, backupSlotFromSyncStatus } from './backupSlot'

const BASE: SyncStatusSnapshot = {
  activity: 'upToDate',
  pauseReason: null,
  pendingRows: 0,
  pendingBytes: 0,
  uploadedRows: 0,
  totalRows: 0,
  downloadedRows: 0,
  lastSyncedAtMs: 1_700_000_000_000,
  wifiOnly: false,
  syncEnabled: true,
  ridesSyncEnabled: true,
  placesSyncEnabled: true,
  syncing: false,
}

describe('backupSlotFromSyncStatus', () => {
  test('returns signedOut when rider is not signed in regardless of snapshot', () => {
    expect(backupSlotFromSyncStatus(false, BASE)).toEqual({ kind: 'signedOut' })
    expect(backupSlotFromSyncStatus(false, null)).toEqual({ kind: 'signedOut' })
  })

  test('returns idle with null timestamp while waiting for first snapshot', () => {
    expect(backupSlotFromSyncStatus(true, null)).toEqual({ kind: 'idle', lastSyncedAtMs: null })
  })

  test('maps upToDate to idle with lastSyncedAtMs', () => {
    expect(backupSlotFromSyncStatus(true, BASE)).toEqual({
      kind: 'idle',
      lastSyncedAtMs: 1_700_000_000_000,
    })
  })

  test('maps syncing using totalRows and falls back to pendingRows when totalRows is 0', () => {
    expect(
      backupSlotFromSyncStatus(true, {
        ...BASE,
        activity: 'syncing',
        syncing: true,
        uploadedRows: 4,
        totalRows: 10,
        pendingRows: 6,
      }),
    ).toEqual({ kind: 'syncing', current: 4, total: 10, downloaded: 0 })

    expect(
      backupSlotFromSyncStatus(true, {
        ...BASE,
        activity: 'syncing',
        syncing: false,
        uploadedRows: 0,
        totalRows: 0,
        pendingRows: 8,
        downloadedRows: 3,
      }),
    ).toEqual({ kind: 'syncing', current: 0, total: 8, downloaded: 3 })
  })

  test('maps pending, waitingForWifi, offline, serverUnreachable, paused, and signedOut activities cleanly', () => {
    expect(
      backupSlotFromSyncStatus(true, { ...BASE, activity: 'pending', pendingRows: 3 }),
    ).toEqual({ kind: 'pending', pendingRows: 3 })

    expect(
      backupSlotFromSyncStatus(true, {
        ...BASE,
        activity: 'waitingForWifi',
        pendingRows: 12,
        pendingBytes: 4096,
      }),
    ).toEqual({ kind: 'waitingForWifi', pendingRows: 12, pendingBytes: 4096 })

    expect(
      backupSlotFromSyncStatus(true, {
        ...BASE,
        activity: 'offline',
        pendingRows: 3,
        pendingBytes: 1024,
      }),
    ).toEqual({ kind: 'offline', pendingRows: 3, pendingBytes: 1024 })

    expect(
      backupSlotFromSyncStatus(true, { ...BASE, activity: 'serverUnreachable', pendingRows: 2 }),
    ).toEqual({ kind: 'serverUnreachable', pendingRows: 2 })

    expect(
      backupSlotFromSyncStatus(true, {
        ...BASE,
        activity: 'paused',
        pauseReason: 'protocol',
        pendingRows: 5,
      }),
    ).toEqual({ kind: 'paused', pauseReason: 'protocol', pendingRows: 5 })

    expect(backupSlotFromSyncStatus(true, { ...BASE, activity: 'deleting' })).toEqual({
      kind: 'deleting',
    })

    expect(backupSlotFromSyncStatus(true, { ...BASE, activity: 'signedOut' })).toEqual({
      kind: 'signedOut',
    })
  })
})

describe('backupProgressFraction', () => {
  test('clamps syncing progress to [0, 1] and returns null for non-syncing or empty totals', () => {
    expect(
      backupProgressFraction({ kind: 'syncing', current: 3, total: 12, downloaded: 0 }),
    ).toBeCloseTo(0.25)
    expect(backupProgressFraction({ kind: 'syncing', current: 20, total: 10, downloaded: 0 })).toBe(
      1,
    )
    expect(backupProgressFraction({ kind: 'syncing', current: -1, total: 10, downloaded: 0 })).toBe(
      0,
    )
    expect(
      backupProgressFraction({ kind: 'syncing', current: 0, total: 0, downloaded: 4 }),
    ).toBeNull()
    expect(backupProgressFraction({ kind: 'idle', lastSyncedAtMs: null })).toBeNull()
    expect(
      backupProgressFraction({ kind: 'waitingForWifi', pendingRows: 4, pendingBytes: 512 }),
    ).toBeNull()
  })
})
