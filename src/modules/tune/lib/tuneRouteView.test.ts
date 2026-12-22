import { describe, expect, test } from 'bun:test'

import type { SyncBarState } from '@/modules/tune/lib/syncBarState'
import { tuneRouteView } from '@/modules/tune/lib/tuneRouteView'

function route(
  sync: Partial<SyncBarState>,
  patch: Partial<Omit<Parameters<typeof tuneRouteView>[0], 'sync'>> = {},
) {
  const view = tuneRouteView({
    sync: {
      variant: 'up_to_date',
      dirtyCount: 0,
      diffCount: 0,
      diffLabels: [],
      configError: null,
      ...sync,
    },
    phase: 'connected',
    commandsBlocked: false,
    ...patch,
  })
  return [view.status, view.detail, view.link]
}

describe('tuneRouteView', () => {
  test('edits show before a read that is still running or failed', () => {
    expect(route({ variant: 'save_later', dirtyCount: 2 })).toEqual([
      'Not saved yet',
      '2 changes',
      'broken',
    ])
    expect(route({ variant: 'save_later', dirtyCount: 1, configError: 'Timed out' })).toEqual([
      'Not saved yet',
      '1 change',
      'broken',
    ])
  })

  test('a lost link wins, and says whether edits are saved', () => {
    expect(route({ variant: 'connect_to_sync' }, { phase: 'idle' })).toEqual([
      'Not connected',
      'Saved on this phone',
      'broken',
    ])
    expect(route({ variant: 'save_later', dirtyCount: 2 }, { phase: 'idle' })).toEqual([
      'Not connected',
      '2 changes not saved',
      'broken',
    ])
    expect(route({ variant: 'connect_to_sync' }, { phase: 'stale' })[0]).toBe('Connecting')
  })

  test('a board that blocks commands does not animate a read forever', () => {
    expect(route({ variant: 'loading_config' })[2]).toBe('backward')
    expect(route({ variant: 'loading_config' }, { commandsBlocked: true })).toEqual([
      'No config read',
      'Saved on this phone',
      'broken',
    ])
  })

  test('saved changes that never reached the board are not up to date', () => {
    expect(route({ variant: 'retry_sync', pendingSyncCount: 3, diffCount: 3 })).toEqual([
      'Not sent to board',
      '3 changes',
      'broken',
    ])
    expect(route({ variant: 'sync_with_board', diffCount: 5 })).toEqual([
      'Different from board',
      '5 fields',
      'broken',
    ])
  })
})
