import { describe, expect, test } from 'bun:test'
import type { SyncStatusSnapshot } from 'vescape-core'

import {
  backupProgressFraction,
  backupSlotFromSyncStatus,
  syncPauseReasonLabel,
  syncPendingSummaryText,
  syncStatusDetail,
  syncStatusTitle,
} from './backupSlot'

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
  ridesSyncEnabled: true,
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

describe('sync status copy', () => {
  test('formats titles, details, pending summary, and pause reasons', () => {
    expect(syncStatusTitle(false, BASE)).toBe('Signed out')
    expect(syncStatusTitle(true, null)).toBe('Checking sync status')
    expect(syncStatusTitle(true, BASE)).toBe('Synced')
    expect(syncStatusTitle(true, { ...BASE, activity: 'waitingForWifi' })).toBe('Waiting for Wi-Fi')
    expect(syncStatusTitle(true, { ...BASE, activity: 'offline' })).toBe('Offline')
    expect(syncStatusTitle(true, { ...BASE, activity: 'paused' })).toBe('Sync paused')

    expect(syncPendingSummaryText(0, 0)).toBe('Nothing pending')
    expect(syncPendingSummaryText(1, 512)).toBe('1 item · 512 B')
    expect(syncPendingSummaryText(1200, 2048)).toBe('1.2k items · 2.0 KB')

    expect(syncPauseReasonLabel('authentication')).toContain('Sign in')
    expect(syncPauseReasonLabel('protocol')).toContain('Update Vescape')
    expect(syncPauseReasonLabel('rowTooLarge')).toContain('size limit')
    expect(syncPauseReasonLabel(null)).toBe('Sync is paused.')

    expect(
      syncStatusDetail(true, {
        ...BASE,
        activity: 'syncing',
        uploadedRows: 2,
        totalRows: 5,
      }),
    ).toBe('Uploading 2 of 5 items.')
    expect(syncStatusDetail(true, { ...BASE, activity: 'syncing' })).toBe(
      'Checking your other devices for changes.',
    )
    expect(syncStatusDetail(true, { ...BASE, activity: 'syncing', downloadedRows: 1200 })).toBe(
      'Downloaded 1.2k items from your other devices.',
    )
    expect(syncStatusDetail(true, BASE)).toBe('Boards, settings, rides, and favorites are synced.')
    expect(syncStatusDetail(true, { ...BASE, ridesSyncEnabled: false })).toBe(
      'Boards and settings are synced.',
    )
    expect(syncStatusDetail(true, { ...BASE, activity: 'waitingForWifi', pendingRows: 0 })).toBe(
      'Rides will sync on Wi-Fi.',
    )
    expect(
      syncStatusDetail(true, {
        ...BASE,
        activity: 'waitingForWifi',
        pendingRows: 2,
        pendingBytes: 1024,
      }),
    ).toBe('2 items · 1.0 KB waiting for Wi-Fi.')
    expect(
      syncStatusDetail(true, {
        ...BASE,
        activity: 'paused',
        pauseReason: 'protocol',
      }),
    ).toBe('Update Vescape to resume sync.')
  })

  test('says waiting changes sync by themselves without claiming a sync is running', () => {
    const status = { ...BASE, activity: 'pending', pendingRows: 3 } as const
    expect(syncStatusTitle(true, status)).toBe('Waiting to sync')
    expect(syncStatusDetail(true, status)).toBe('3 items waiting. Sync starts automatically.')
  })

  test('says the server is unreachable and that sync retries by itself', () => {
    const status = { ...BASE, activity: 'serverUnreachable' } as const
    expect(syncStatusTitle(true, status)).toBe("Can't reach server")
    expect(syncStatusDetail(true, { ...status, pendingRows: 2 })).toBe(
      "2 items waiting. We'll try again automatically.",
    )
    expect(syncStatusDetail(true, { ...status, pendingRows: 1 })).toBe(
      "1 item waiting. We'll try again automatically.",
    )
    expect(syncStatusDetail(true, status)).toBe("We'll try again automatically.")
  })
})
