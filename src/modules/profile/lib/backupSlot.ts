import type { SyncPauseReason, SyncStatusSnapshot } from 'vescape-core'

export type BackupSlot =
  | { kind: 'unavailable' }
  | { kind: 'signedOut' }
  | { kind: 'off' }
  | { kind: 'deleting' }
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
    case 'off':
      return { kind: 'off' }
    case 'deleting':
      return { kind: 'deleting' }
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
