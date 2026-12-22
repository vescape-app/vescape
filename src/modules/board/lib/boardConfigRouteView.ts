import type { BoardPhase } from 'vescape-core'

import type { TransferLink } from '@/components/base/TransferRoute'

export type BoardConfigRouteTone = 'ok' | 'busy' | 'wait' | 'warn'

export type BoardConfigRouteIcon =
  'live' | 'pending' | 'saving' | 'reading' | 'connecting' | 'disconnected' | 'differs' | 'failed'

export interface BoardConfigRouteState {
  phase: BoardPhase
  savedAgo: string | null
  canEdit: boolean
  readFailed: boolean
  saving: boolean
  pendingCount: number
}

export interface BoardConfigRouteView {
  tone: BoardConfigRouteTone
  icon: BoardConfigRouteIcon
  link: TransferLink
  status: string
  detail: string
  phoneLit: boolean
  phoneSafe: boolean
  boardLit: boolean
}

export const BOARD_PHASE_LINK: Record<BoardPhase, 'none' | 'connecting' | 'connected'> = {
  idle: 'none',
  error: 'none',
  disconnecting: 'none',
  connecting: 'connecting',
  discovering: 'connecting',
  subscribing: 'connecting',
  waiting_for_telemetry: 'connecting',
  reconnecting: 'connecting',
  rescanning: 'connecting',
  connected: 'connected',
  stale: 'connected',
}

export function isReadingBoardConfig(phase: BoardPhase, canEdit: boolean): boolean {
  return BOARD_PHASE_LINK[phase] === 'connected' && !canEdit
}

export function formatChangeCount(count: number): string {
  return count === 1 ? '1 change' : `${count} changes`
}

export function boardConfigRouteView({
  phase,
  savedAgo,
  canEdit,
  readFailed,
  saving,
  pendingCount,
}: BoardConfigRouteState): BoardConfigRouteView {
  const hasConfig = savedAgo !== null
  const saved = { phoneLit: hasConfig, phoneSafe: hasConfig, boardLit: false }
  const linked = { phoneLit: true, phoneSafe: false, boardLit: true }

  if (saving) {
    return {
      tone: 'busy',
      icon: 'saving',
      link: 'forward',
      status: 'Saving to board',
      detail: pendingCount > 0 ? formatChangeCount(pendingCount) : '',
      ...linked,
    }
  }
  if (BOARD_PHASE_LINK[phase] === 'connected') {
    if (canEdit) {
      return pendingCount > 0
        ? {
            tone: 'warn',
            icon: 'pending',
            link: 'broken',
            status: 'Not saved yet',
            detail: formatChangeCount(pendingCount),
            ...linked,
            boardLit: false,
          }
        : {
            tone: 'ok',
            icon: 'live',
            link: 'connected',
            status: 'Up to date',
            detail: 'Ready to edit',
            ...linked,
          }
    }
    return readFailed
      ? {
          tone: 'warn',
          icon: 'failed',
          link: 'broken',
          status: 'No config read',
          detail: 'Reconnect to try again',
          ...saved,
        }
      : {
          tone: 'busy',
          icon: 'reading',
          link: 'backward',
          status: 'Reading',
          detail: '',
          ...linked,
        }
  }
  if (BOARD_PHASE_LINK[phase] === 'connecting') {
    return {
      tone: 'busy',
      icon: 'connecting',
      link: 'checking',
      status: 'Connecting',
      detail: '',
      ...linked,
    }
  }
  return {
    tone: 'wait',
    icon: 'disconnected',
    link: 'broken',
    status: 'Not connected',
    detail: hasConfig ? `Config from ${savedAgo}` : 'Connect to read',
    ...saved,
  }
}
