import type { SyncStatusSnapshot } from 'vescape-core'

import { fmtCompactCount, fmtTimeAgo, formatBytes } from '@/helpers/format'

export type SyncTone = 'ok' | 'busy' | 'wait' | 'warn' | 'off' | 'danger'

export type SyncRouteIcon =
  | 'synced'
  | 'up'
  | 'down'
  | 'checking'
  | 'wifi'
  | 'offline'
  | 'server'
  | 'login'
  | 'update'
  | 'tooLarge'
  | 'paused'
  | 'phoneOnly'
  | 'trash'

export type SyncRouteLink = 'connected' | 'broken' | 'forward' | 'backward' | 'checking' | 'erasing'

export type SyncProblemAction = 'signIn' | 'retry' | 'update' | 'mobileData'

export interface SyncProblem {
  tone: SyncTone
  icon: SyncRouteIcon | 'safe'
  title: string
  message: string
  action?: SyncProblemAction
}

export interface SyncRouteView {
  tone: SyncTone
  icon: SyncRouteIcon
  link: SyncRouteLink
  status: string
  detail: string
  phoneLit: boolean
  phoneTone?: SyncTone
  serverLit: boolean
  problem: SyncProblem | null
}

export const SYNC_PROBLEM_ACTION_LABELS: Record<SyncProblemAction, string> = {
  signIn: 'Sign in',
  retry: 'Try again',
  update: 'Update',
  mobileData: 'Use mobile data',
}

function changes(rows: number): string {
  return rows === 1 ? '1 change' : `${fmtCompactCount(rows)} changes`
}

function waiting(rows: number): string {
  return rows > 0 ? `${changes(rows)} waiting` : 'Nothing waiting'
}

function view(
  tone: SyncTone,
  icon: SyncRouteIcon,
  status: string,
  detail: string,
  extra: Partial<SyncRouteView> = {},
): SyncRouteView {
  return {
    tone,
    icon,
    link: 'broken',
    status,
    detail,
    phoneLit: false,
    serverLit: false,
    problem: null,
    ...extra,
  }
}

const CHECKING = { link: 'checking', phoneLit: true, serverLit: true } as const
const SAFE_ON_PHONE = { phoneLit: true, phoneTone: 'ok' } as const
const CONNECTED = { link: 'connected', phoneLit: true, serverLit: true } as const

export function syncRouteView(
  signedIn: boolean,
  status: SyncStatusSnapshot | null,
  nowMs = Date.now(),
): SyncRouteView {
  if (!signedIn || status?.activity === 'signedOut') {
    return view('busy', 'phoneOnly', 'Signed out', 'Only on this phone', {
      ...SAFE_ON_PHONE,
      problem: {
        tone: 'busy',
        icon: 'safe',
        title: 'Keep your rides safe',
        message: 'Sign in to keep a copy on the server.',
        action: 'signIn',
      },
    })
  }
  if (!status) return view('busy', 'checking', 'Checking', '', CHECKING)

  const lastSynced =
    status.lastSyncedAtMs != null ? `Synced ${fmtTimeAgo(status.lastSyncedAtMs, nowMs)}` : ''

  switch (status.activity) {
    case 'off':
      return view('busy', 'phoneOnly', 'Sync is off', 'Only on this phone', SAFE_ON_PHONE)
    case 'deleting':
      return view('danger', 'trash', 'Deleting', 'From the server', {
        link: 'erasing',
        serverLit: true,
      })
    case 'upToDate':
      return view(
        'ok',
        'synced',
        'Synced',
        status.ridesSyncEnabled
          ? status.lastSyncedAtMs != null
            ? fmtTimeAgo(status.lastSyncedAtMs, nowMs)
            : ''
          : 'Without rides',
        CONNECTED,
      )
    case 'pending':
      return view('busy', 'up', 'Sending soon', changes(status.pendingRows), { phoneLit: true })
    case 'syncing': {
      const total = status.totalRows > 0 ? status.totalRows : status.pendingRows
      if (total > 0 && status.uploadedRows < total) {
        return view(
          'busy',
          'up',
          'Sending',
          `${fmtCompactCount(status.uploadedRows)} of ${fmtCompactCount(total)}`,
          { link: 'forward', phoneLit: true, serverLit: true },
        )
      }
      if (status.downloadedRows > 0) {
        return view(
          'busy',
          'down',
          'Getting changes',
          `${fmtCompactCount(status.downloadedRows)} received`,
          { link: 'backward', phoneLit: true, serverLit: true },
        )
      }
      return view('busy', 'checking', 'Checking', '', CHECKING)
    }
    case 'waitingForWifi':
      return view(
        'wait',
        'wifi',
        'Waiting for Wi-Fi',
        status.pendingRows > 0
          ? `${formatBytes(status.pendingBytes)} of rides`
          : 'Rides wait for Wi-Fi',
        {
          phoneLit: true,
          problem:
            status.pendingRows > 0
              ? {
                  tone: 'wait',
                  icon: 'wifi',
                  title: 'Send rides without Wi-Fi?',
                  message: `This uses about ${formatBytes(status.pendingBytes)} of mobile data and turns off Wi-Fi only.`,
                  action: 'mobileData',
                }
              : null,
        },
      )
    case 'offline':
      return view('wait', 'offline', 'Offline', waiting(status.pendingRows), {
        ...SAFE_ON_PHONE,
        problem:
          status.pendingRows > 0
            ? {
                tone: 'off',
                icon: 'safe',
                title: 'Your changes are safe',
                message: 'They’ll be sent when you’re back online.',
              }
            : null,
      })
    case 'serverUnreachable':
      return status.pendingRows > 0
        ? view('warn', 'server', 'Can’t reach server', waiting(status.pendingRows), {
            phoneLit: true,
            problem: {
              tone: 'warn',
              icon: 'server',
              title: 'Your changes are safe on this phone',
              message: 'We’ll keep trying to send them.',
              action: 'retry',
            },
          })
        : view('wait', 'server', 'Can’t reach server', lastSynced, {
            ...SAFE_ON_PHONE,
            problem: {
              tone: 'off',
              icon: 'server',
              title: 'Nothing is waiting',
              message: 'We’ll keep trying.',
              action: 'retry',
            },
          })
    case 'paused':
      return view('warn', pausedIcon(status), 'Paused', waiting(status.pendingRows), {
        phoneLit: status.pendingRows > 0,
        problem: pausedProblem(status),
      })
  }
}

function pausedIcon(status: SyncStatusSnapshot): SyncRouteIcon {
  switch (status.pauseReason) {
    case 'authentication':
      return 'login'
    case 'protocol':
      return 'update'
    case 'rowTooLarge':
      return 'tooLarge'
    case null:
      return 'paused'
  }
}

function pausedProblem(status: SyncStatusSnapshot): SyncProblem {
  const icon = pausedIcon(status)
  switch (status.pauseReason) {
    case 'authentication':
      return {
        tone: 'warn',
        icon,
        title: 'Your login expired',
        message: 'Sign in to continue syncing.',
        action: 'signIn',
      }
    case 'protocol':
      return {
        tone: 'warn',
        icon,
        title: 'This version can’t sync any more',
        message: 'Update Vescape to continue.',
        action: 'update',
      }
    case 'rowTooLarge':
      return {
        tone: 'warn',
        icon,
        title: 'One item is too big to send',
        message: 'It’s holding up your other changes.',
        action: 'retry',
      }
    case null:
      return {
        tone: 'warn',
        icon,
        title: 'Sync is paused',
        message: 'Try again to continue syncing.',
        action: 'retry',
      }
  }
}
