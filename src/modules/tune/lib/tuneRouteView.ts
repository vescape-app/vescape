import type { BoardPhase } from 'vescape-core'

import {
  BOARD_PHASE_LINK,
  formatChangeCount,
  type BoardConfigRouteView,
} from '@/modules/board/lib/boardConfigRouteView'
import type { SyncBarState } from '@/modules/tune/lib/syncBarState'

const LINKED = { phoneLit: true, phoneSafe: false, boardLit: true }
const PHONE_ONLY = { phoneLit: true, phoneSafe: false, boardLit: false }

export function tuneRouteView({
  sync,
  phase,
  commandsBlocked,
}: {
  sync: SyncBarState
  phase: BoardPhase
  commandsBlocked: boolean
}): BoardConfigRouteView {
  if (sync.variant === 'syncing') {
    return {
      tone: 'busy',
      icon: 'saving',
      link: 'forward',
      status: 'Sending to board',
      detail: '',
      ...LINKED,
    }
  }
  if (phase !== 'connected') {
    return BOARD_PHASE_LINK[phase] === 'none'
      ? {
          tone: 'wait',
          icon: 'disconnected',
          link: 'broken',
          status: 'Not connected',
          detail:
            sync.dirtyCount > 0
              ? `${formatChangeCount(sync.dirtyCount)} not saved`
              : 'Saved on this phone',
          ...PHONE_ONLY,
          phoneSafe: sync.dirtyCount === 0,
        }
      : {
          tone: 'busy',
          icon: 'connecting',
          link: 'checking',
          status: 'Connecting',
          detail: '',
          ...LINKED,
        }
  }
  if (sync.dirtyCount > 0) {
    return {
      tone: 'warn',
      icon: 'pending',
      link: 'broken',
      status: 'Not saved yet',
      detail: formatChangeCount(sync.dirtyCount),
      ...PHONE_ONLY,
    }
  }
  if (commandsBlocked || sync.variant === 'config_error') {
    return {
      tone: 'warn',
      icon: 'failed',
      link: 'broken',
      status: 'No config read',
      detail: 'Saved on this phone',
      ...PHONE_ONLY,
      phoneSafe: true,
    }
  }
  if (sync.variant === 'retry_sync') {
    return {
      tone: 'warn',
      icon: 'failed',
      link: 'broken',
      status: 'Not sent to board',
      detail: formatChangeCount(sync.pendingSyncCount ?? 1),
      ...PHONE_ONLY,
      phoneSafe: true,
    }
  }
  if (sync.variant === 'sync_with_board') {
    return {
      tone: 'wait',
      icon: 'differs',
      link: 'broken',
      status: 'Different from board',
      detail: sync.diffCount === 1 ? '1 field' : `${sync.diffCount} fields`,
      ...LINKED,
    }
  }
  if (sync.variant === 'up_to_date') {
    return {
      tone: 'ok',
      icon: 'live',
      link: 'connected',
      status: 'Up to date',
      detail: 'Same as on board',
      ...LINKED,
    }
  }
  return {
    tone: 'busy',
    icon: 'reading',
    link: 'backward',
    status: 'Reading',
    detail: '',
    ...LINKED,
  }
}
