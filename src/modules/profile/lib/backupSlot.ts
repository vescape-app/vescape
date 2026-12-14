import type { SyncPauseReason, SyncStatusSnapshot } from 'vescape-core'

import { fmtCompactCount, formatBytes } from '@/helpers/format'

export type BackupSlot =
  | { kind: 'unavailable' }
  | { kind: 'signedOut' }
  | { kind: 'idle'; lastSyncedAtMs: number | null }
  | { kind: 'pending'; pendingRows: number }
  | { kind: 'syncing'; current: number; total: number; downloaded: number }
  | { kind: 'waitingForWifi'; pendingRows: number; pendingBytes: number }
  | { kind: 'offline'; pendingRows: number; pendingBytes: number }
  | { kind: 'serverUnreachable'; pendingRows: number }
  | { kind: 'paused'; pauseReason: SyncPauseReason | null; pendingRows: number }

export function backupSlotFromSyncStatus(
  signedIn: boolean,
  status: SyncStatusSnapshot | null,
): BackupSlot {
  if (!signedIn) return { kind: 'signedOut' }
  if (!status) return { kind: 'idle', lastSyncedAtMs: null }
  switch (status.activity) {
    case 'signedOut':
      return { kind: 'signedOut' }
    case 'upToDate':
      return { kind: 'idle', lastSyncedAtMs: status.lastSyncedAtMs }
    case 'pending':
      return { kind: 'pending', pendingRows: status.pendingRows }
    case 'syncing': {
      const total = status.totalRows > 0 ? status.totalRows : status.pendingRows
      return {
        kind: 'syncing',
        current: status.uploadedRows,
        total,
        downloaded: status.downloadedRows,
      }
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
    case 'serverUnreachable':
      return { kind: 'serverUnreachable', pendingRows: status.pendingRows }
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

export function syncPauseReasonLabel(reason: SyncPauseReason | null): string {
  switch (reason) {
    case 'authentication':
      return 'Sign in again to resume sync.'
    case 'protocol':
      return 'Update Vescape to resume sync.'
    case 'rowTooLarge':
      return 'A record exceeded the server size limit.'
    case null:
      return 'Sync is paused.'
  }
}

export function syncStatusTitle(signedIn: boolean, status: SyncStatusSnapshot | null): string {
  if (!signedIn || status?.activity === 'signedOut') return 'Signed out'
  if (!status) return 'Checking sync status'
  switch (status.activity) {
    case 'upToDate':
      return 'Synced'
    case 'pending':
      return 'Waiting to sync'
    case 'syncing':
      return 'Syncing'
    case 'waitingForWifi':
      return 'Waiting for Wi-Fi'
    case 'offline':
      return 'Offline'
    case 'serverUnreachable':
      return "Can't reach server"
    case 'paused':
      return 'Sync paused'
  }
}

function pendingItemsLabel(pendingRows: number): string {
  return pendingRows === 1 ? '1 item' : `${fmtCompactCount(pendingRows)} items`
}

export function syncPendingSummaryText(pendingRows: number, pendingBytes: number): string {
  if (pendingRows <= 0) return 'Nothing pending'
  return `${pendingItemsLabel(pendingRows)} · ${formatBytes(pendingBytes)}`
}

export function syncStatusDetail(signedIn: boolean, status: SyncStatusSnapshot | null): string {
  if (!signedIn || status?.activity === 'signedOut') {
    return 'Sign in to sync your boards, settings, and ride history.'
  }
  if (!status) return 'Reading local sync state.'
  switch (status.activity) {
    case 'upToDate':
      return status.ridesSyncEnabled
        ? 'Boards, settings, rides, and favorites are synced.'
        : 'Boards and settings are synced.'
    case 'pending':
      return `${pendingItemsLabel(status.pendingRows)} waiting. Sync starts automatically.`
    case 'syncing': {
      const total = status.totalRows > 0 ? status.totalRows : status.pendingRows
      if (total > 0) {
        return `Uploading ${fmtCompactCount(status.uploadedRows)} of ${fmtCompactCount(total)} items.`
      }
      return status.downloadedRows > 0
        ? `Downloaded ${fmtCompactCount(status.downloadedRows)} items from your other devices.`
        : 'Checking your other devices for changes.'
    }
    case 'waitingForWifi':
      return status.pendingRows > 0
        ? `${syncPendingSummaryText(status.pendingRows, status.pendingBytes)} waiting for Wi-Fi.`
        : 'Rides will sync on Wi-Fi.'
    case 'offline':
      return `${syncPendingSummaryText(status.pendingRows, status.pendingBytes)} waiting for a connection.`
    case 'serverUnreachable':
      return status.pendingRows > 0
        ? `${pendingItemsLabel(status.pendingRows)} waiting. We'll try again automatically.`
        : "We'll try again automatically."
    case 'paused':
      return syncPauseReasonLabel(status.pauseReason)
  }
}
