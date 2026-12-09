import type { SyncPauseReason, SyncStatusSnapshot } from 'vescape-core'

import { fmtCompactCount, formatBytes } from '@/helpers/format'

export type BackupSlot =
  | { kind: 'unavailable' }
  | { kind: 'signedOut' }
  | { kind: 'idle'; lastUploadAtMs: number | null }
  | { kind: 'syncing'; current: number; total: number }
  | { kind: 'waitingForWifi'; pendingRows: number; pendingBytes: number }
  | { kind: 'offline'; pendingRows: number; pendingBytes: number }
  | { kind: 'paused'; pauseReason: SyncPauseReason | null; pendingRows: number }

export function backupSlotFromSyncStatus(
  signedIn: boolean,
  status: SyncStatusSnapshot | null,
): BackupSlot {
  if (!signedIn) return { kind: 'signedOut' }
  if (!status) return { kind: 'idle', lastUploadAtMs: null }
  switch (status.activity) {
    case 'signedOut':
      return { kind: 'signedOut' }
    case 'upToDate':
      return { kind: 'idle', lastUploadAtMs: status.lastUploadAtMs }
    case 'syncing': {
      const total = status.totalRows > 0 ? status.totalRows : status.pendingRows
      return { kind: 'syncing', current: status.uploadedRows, total }
    }
    case 'waitingForWifi':
      return {
        kind: 'waitingForWifi',
        pendingRows: status.pendingRows,
        pendingBytes: status.pendingBytes,
      }
    case 'offline':
      return {
        kind: 'offline',
        pendingRows: status.pendingRows,
        pendingBytes: status.pendingBytes,
      }
    case 'paused':
      return {
        kind: 'paused',
        pauseReason: status.pauseReason,
        pendingRows: status.pendingRows,
      }
  }
}

export function backupProgressFraction(slot: BackupSlot): number | null {
  if (slot.kind !== 'syncing' || slot.total <= 0) return null
  return Math.min(1, Math.max(0, slot.current / slot.total))
}

export function shouldPromptSyncChoice(
  signedIn: boolean,
  status: SyncStatusSnapshot | null,
): boolean {
  if (!signedIn || !status) return false
  if (status.activity === 'signedOut') return false
  return status.pendingRows > 0 && !status.choicePrompted
}

export function syncPauseReasonLabel(reason: SyncPauseReason | null): string {
  switch (reason) {
    case 'authentication':
      return 'Sign in again to resume cloud backup.'
    case 'protocol':
      return 'Update Vescape to resume cloud backup.'
    case 'rowTooLarge':
      return 'A record exceeded the server size limit.'
    case null:
      return 'Cloud backup is paused.'
  }
}

export function syncStatusTitle(signedIn: boolean, status: SyncStatusSnapshot | null): string {
  if (!signedIn || status?.activity === 'signedOut') return 'Signed out'
  if (!status) return 'Checking backup status'
  switch (status.activity) {
    case 'upToDate':
      return 'Backed up'
    case 'syncing':
      return 'Backing up'
    case 'waitingForWifi':
      return 'Waiting for Wi-Fi'
    case 'offline':
      return 'Offline'
    case 'paused':
      return 'Backup paused'
  }
}

export function syncPendingSummaryText(pendingRows: number, pendingBytes: number): string {
  if (pendingRows <= 0) return 'Nothing pending'
  const itemLabel = pendingRows === 1 ? '1 item' : `${fmtCompactCount(pendingRows)} items`
  return `${itemLabel} · ${formatBytes(pendingBytes)}`
}

export function syncStatusDetail(signedIn: boolean, status: SyncStatusSnapshot | null): string {
  if (!signedIn || status?.activity === 'signedOut') {
    return 'Sign in to back up your ride history, boards, and settings.'
  }
  if (!status) return 'Reading local backup state.'
  switch (status.activity) {
    case 'upToDate':
      return 'All rides, boards, and settings are backed up.'
    case 'syncing': {
      const total = status.totalRows > 0 ? status.totalRows : status.pendingRows
      if (total > 0) {
        return `Uploading ${fmtCompactCount(status.uploadedRows)} of ${fmtCompactCount(total)} items.`
      }
      return 'Uploading pending changes.'
    }
    case 'waitingForWifi':
      return `${syncPendingSummaryText(status.pendingRows, status.pendingBytes)} waiting for Wi-Fi.`
    case 'offline':
      return `${syncPendingSummaryText(status.pendingRows, status.pendingBytes)} waiting for a connection.`
    case 'paused':
      return syncPauseReasonLabel(status.pauseReason)
  }
}
