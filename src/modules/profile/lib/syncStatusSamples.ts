import type { SyncActivity, SyncPauseReason, SyncStatusSnapshot } from 'vescape-core'

export interface SyncStatusSample {
  name: string
  signedIn: boolean
  status: SyncStatusSnapshot | null
}

const MINUTE_MS = 60_000

export function syncStatusSample(
  nowMs: number,
  patch: Partial<SyncStatusSnapshot> = {},
): SyncStatusSnapshot {
  return {
    activity: 'upToDate',
    pauseReason: null,
    pendingRows: 0,
    pendingBytes: 0,
    uploadedRows: 0,
    totalRows: 0,
    downloadedRows: 0,
    lastSyncedAtMs: nowMs - 2 * MINUTE_MS,
    wifiOnly: true,
    syncEnabled: true,
    ridesSyncEnabled: true,
    placesSyncEnabled: true,
    syncing: false,
    ...patch,
  }
}

const WAITING = { pendingRows: 3, pendingBytes: 4_200 }

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncPauseReason`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncPauseReason`
 */
const PAUSE_SAMPLES: Record<SyncPauseReason | 'none', string> = {
  authentication: 'Paused: login expired',
  protocol: 'Paused: app too old',
  rowTooLarge: 'Paused: item too big',
  none: 'Paused: no reason',
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncPolicy.swift `SyncActivity`
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/sync/SyncPolicy.kt `SyncActivity`
 */
const ACTIVITY_SAMPLES: Record<
  SyncActivity,
  (nowMs: number) => readonly Omit<SyncStatusSample, 'signedIn'>[]
> = {
  signedOut: (now) => [
    { name: 'Signed out', status: syncStatusSample(now, { activity: 'signedOut' }) },
  ],
  off: (now) => [
    {
      name: 'Sync off',
      status: syncStatusSample(now, { activity: 'off', syncEnabled: false, ...WAITING }),
    },
  ],
  deleting: (now) => [
    {
      name: 'Deleting the server copy',
      status: syncStatusSample(now, {
        activity: 'deleting',
        syncEnabled: false,
        ridesSyncEnabled: false,
        placesSyncEnabled: false,
      }),
    },
  ],
  upToDate: (now) => [
    { name: 'Synced', status: syncStatusSample(now) },
    { name: 'Synced, rides off', status: syncStatusSample(now, { ridesSyncEnabled: false }) },
  ],
  pending: (now) => [
    { name: 'Changes waiting', status: syncStatusSample(now, { activity: 'pending', ...WAITING }) },
  ],
  syncing: (now) => [
    {
      name: 'Sending',
      status: syncStatusSample(now, {
        activity: 'syncing',
        syncing: true,
        uploadedRows: 1_253,
        totalRows: 3_480,
        pendingRows: 2_227,
      }),
    },
    {
      name: 'Getting changes',
      status: syncStatusSample(now, { activity: 'syncing', syncing: true, downloadedRows: 412 }),
    },
    {
      name: 'Checking the server',
      status: syncStatusSample(now, { activity: 'syncing', syncing: true }),
    },
  ],
  waitingForWifi: (now) => [
    {
      name: 'Waiting for Wi-Fi',
      status: syncStatusSample(now, {
        activity: 'waitingForWifi',
        pendingRows: 18,
        pendingBytes: 48 * 1024 * 1024,
      }),
    },
    {
      name: 'Waiting for Wi-Fi, nothing waiting',
      status: syncStatusSample(now, { activity: 'waitingForWifi' }),
    },
  ],
  offline: (now) => [
    { name: 'Offline', status: syncStatusSample(now, { activity: 'offline', ...WAITING }) },
    { name: 'Offline, nothing waiting', status: syncStatusSample(now, { activity: 'offline' }) },
  ],
  serverUnreachable: (now) => [
    {
      name: 'No server, changes waiting',
      status: syncStatusSample(now, { activity: 'serverUnreachable', ...WAITING }),
    },
    {
      name: 'No server, nothing waiting',
      status: syncStatusSample(now, {
        activity: 'serverUnreachable',
        lastSyncedAtMs: now - 17 * MINUTE_MS,
      }),
    },
  ],
  paused: (now) =>
    (Object.keys(PAUSE_SAMPLES) as (keyof typeof PAUSE_SAMPLES)[]).map((reason) => ({
      name: PAUSE_SAMPLES[reason],
      status: syncStatusSample(now, {
        activity: 'paused',
        pauseReason: reason === 'none' ? null : reason,
        ...WAITING,
      }),
    })),
}

export function syncStatusSamples(nowMs: number): SyncStatusSample[] {
  return [
    { name: 'Signed out (no login)', signedIn: false, status: null },
    { name: 'Checking (first second)', signedIn: true, status: null },
    ...(Object.keys(ACTIVITY_SAMPLES) as SyncActivity[]).flatMap((activity) =>
      ACTIVITY_SAMPLES[activity](nowMs).map((sample) => ({ ...sample, signedIn: true })),
    ),
  ]
}
