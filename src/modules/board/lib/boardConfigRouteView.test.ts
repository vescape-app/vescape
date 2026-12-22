import { describe, expect, test } from 'bun:test'

import { boardConfigRouteView, type BoardConfigRouteState } from './boardConfigRouteView'

function status(patch: Partial<BoardConfigRouteState>) {
  const view = boardConfigRouteView({
    phase: 'connected',
    savedAgo: '2h ago',
    canEdit: true,
    readFailed: false,
    saving: false,
    pendingCount: 0,
    ...patch,
  })
  return [view.status, view.detail, view.link]
}

describe('boardConfigRouteView', () => {
  test('a connected board goes from reading to live, unsaved and saving', () => {
    expect(status({ canEdit: false })).toEqual(['Reading', '', 'backward'])
    expect(status({})).toEqual(['Up to date', 'Ready to edit', 'connected'])
    expect(status({ pendingCount: 1 })).toEqual(['Not saved yet', '1 change', 'broken'])
    expect(status({ pendingCount: 3, saving: true })).toEqual([
      'Saving to board',
      '3 changes',
      'forward',
    ])
  })

  test('a lost link wins over edits that are still pending', () => {
    expect(status({ phase: 'idle', pendingCount: 2 })[0]).toBe('Not connected')
    expect(status({ phase: 'reconnecting', pendingCount: 2 })[0]).toBe('Connecting')
  })

  test('the phone counts as safe only when it holds a saved config', () => {
    const base = {
      phase: 'idle',
      canEdit: false,
      readFailed: false,
      saving: false,
      pendingCount: 0,
    } as const
    expect(boardConfigRouteView({ ...base, savedAgo: '2h ago' })).toMatchObject({
      phoneSafe: true,
      detail: 'Config from 2h ago',
    })
    expect(boardConfigRouteView({ ...base, savedAgo: null })).toMatchObject({
      phoneLit: false,
      detail: 'Connect to read',
    })
  })

  test('a read that never arrives stops animating', () => {
    expect(status({ canEdit: false, readFailed: true })).toEqual([
      'No config read',
      'Reconnect to try again',
      'broken',
    ])
  })
})
