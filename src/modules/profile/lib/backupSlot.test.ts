import { describe, expect, test } from 'bun:test'
import type { SyncStatusSnapshot } from 'vescape-core'

import {
  backupProgressFraction,
  backupSlotFromSyncStatus,
  shouldPromptSyncChoice,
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
  lastUploadAtMs: 1_700_000_000_000,
  wifiOnly: false,
  choicePrompted: true,
  syncing: false,
}

describe('backupSlotFromSyncStatus', () => {
  test('returns signedOut when rider is not signed in regardless of snapshot', () => {
    expect(backupSlotFromSyncStatus(false, BASE)).toEqual({ kind: 'signedOut' })
    expect(backupSlotFromSyncStatus(false, null)).toEqual({ kind: 'signedOut' })
  })

  test('returns idle with null timestamp while waiting for first snapshot', () => {
    expect(backupSlotFromSyncStatus(true, null)).toEqual({ kind: 'idle', lastUploadAtMs: null })
  })

  test('maps upToDate to idle with lastUploadAtMs', () => {
    expect(backupSlotFromSyncStatus(true, BASE)).toEqual({
      kind: 'idle',
      lastUploadAtMs: 1_700_000_000_000,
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
    ).toEqual({ kind: 'syncing', current: 4, total: 10 })

    expect(
      backupSlotFromSyncStatus(true, {
        ...BASE,
        activity: 'syncing',
        syncing: false,
        uploadedRows: 0,
        totalRows: 0,
        pendingRows: 8,
      }),
    ).toEqual({ kind: 'syncing', current: 0, total: 8 })
  })

  test('maps waitingForWifi, offline, paused, and signedOut activities cleanly', () => {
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
    expect(backupProgressFraction({ kind: 'syncing', current: 3, total: 12 })).toBeCloseTo(0.25)
    expect(backupProgressFraction({ kind: 'syncing', current: 20, total: 10 })).toBe(1)
    expect(backupProgressFraction({ kind: 'syncing', current: -1, total: 10 })).toBe(0)
    expect(backupProgressFraction({ kind: 'syncing', current: 0, total: 0 })).toBeNull()
    expect(backupProgressFraction({ kind: 'idle', lastUploadAtMs: null })).toBeNull()
    expect(
      backupProgressFraction({ kind: 'waitingForWifi', pendingRows: 4, pendingBytes: 512 }),
    ).toBeNull()
  })
})

describe('shouldPromptSyncChoice', () => {
  test('prompts only when signed in with pending rows and not yet prompted', () => {
    const pending: SyncStatusSnapshot = {
      ...BASE,
      activity: 'syncing',
      pendingRows: 5,
      pendingBytes: 2048,
      choicePrompted: false,
    }
    expect(shouldPromptSyncChoice(true, pending)).toBe(true)
    expect(shouldPromptSyncChoice(false, pending)).toBe(false)
    expect(shouldPromptSyncChoice(true, { ...pending, choicePrompted: true })).toBe(false)
    expect(shouldPromptSyncChoice(true, { ...pending, pendingRows: 0 })).toBe(false)
    expect(shouldPromptSyncChoice(true, { ...pending, activity: 'signedOut' })).toBe(false)
    expect(shouldPromptSyncChoice(true, null)).toBe(false)
  })
})

describe('sync status copy', () => {
  test('formats titles, details, pending summary, and pause reasons', () => {
    expect(syncStatusTitle(false, BASE)).toBe('Signed out')
    expect(syncStatusTitle(true, null)).toBe('Checking backup status')
    expect(syncStatusTitle(true, BASE)).toBe('Backed up')
    expect(syncStatusTitle(true, { ...BASE, activity: 'waitingForWifi' })).toBe('Waiting for Wi-Fi')
    expect(syncStatusTitle(true, { ...BASE, activity: 'offline' })).toBe('Offline')
    expect(syncStatusTitle(true, { ...BASE, activity: 'paused' })).toBe('Backup paused')

    expect(syncPendingSummaryText(0, 0)).toBe('Nothing pending')
    expect(syncPendingSummaryText(1, 512)).toBe('1 item · 512 B')
    expect(syncPendingSummaryText(1200, 2048)).toBe('1.2k items · 2.0 KB')

    expect(syncPauseReasonLabel('authentication')).toContain('Sign in')
    expect(syncPauseReasonLabel('protocol')).toContain('Update Vescape')
    expect(syncPauseReasonLabel('rowTooLarge')).toContain('size limit')
    expect(syncPauseReasonLabel(null)).toBe('Cloud backup is paused.')

    expect(
      syncStatusDetail(true, {
        ...BASE,
        activity: 'syncing',
        uploadedRows: 2,
        totalRows: 5,
      }),
    ).toBe('Uploading 2 of 5 items.')
    expect(
      syncStatusDetail(true, {
        ...BASE,
        activity: 'paused',
        pauseReason: 'protocol',
      }),
    ).toBe('Update Vescape to resume cloud backup.')
  })
})
