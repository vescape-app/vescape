import { describe, expect, test } from 'bun:test'

import { syncRouteView } from './syncRoute'
import { syncStatusSample, syncStatusSamples } from './syncStatusSamples'

const NOW = 1_700_000_000_000

describe('syncRouteView', () => {
  test('signed out asks to sign in whatever the native snapshot says', () => {
    for (const status of [null, syncStatusSample(NOW)]) {
      const view = syncRouteView(false, status, NOW)
      expect(view.status).toBe('Signed out')
      expect(view.problem?.action).toBe('signIn')
    }
  })

  test('waiting changes never show as sending or moving', () => {
    const view = syncRouteView(
      true,
      syncStatusSample(NOW, { activity: 'pending', pendingRows: 3 }),
      NOW,
    )
    expect(view.status).toBe('Sending soon')
    expect(view.link).toBe('broken')
    expect(view.detail).toBe('3 changes')
  })

  test('deleting the server copy moves away from the server and leaves the phone alone', () => {
    const view = syncRouteView(true, syncStatusSample(NOW, { activity: 'deleting' }), NOW)
    expect([view.status, view.link, view.phoneLit, view.serverLit]).toEqual([
      'Deleting',
      'erasing',
      false,
      true,
    ])
    expect(view.problem).toBeNull()
  })

  test('a drain shows sending first, then getting changes, then checking', () => {
    const syncing = { activity: 'syncing', syncing: true } as const
    const sending = syncRouteView(
      true,
      syncStatusSample(NOW, { ...syncing, uploadedRows: 2, totalRows: 5 }),
      NOW,
    )
    expect([sending.status, sending.link, sending.detail]).toEqual(['Sending', 'forward', '2 of 5'])

    const getting = syncRouteView(
      true,
      syncStatusSample(NOW, { ...syncing, uploadedRows: 5, totalRows: 5, downloadedRows: 9 }),
      NOW,
    )
    expect([getting.status, getting.link]).toEqual(['Getting changes', 'backward'])

    const checking = syncRouteView(true, syncStatusSample(NOW, syncing), NOW)
    expect([checking.status, checking.link]).toEqual(['Checking', 'checking'])
    expect(syncRouteView(true, null, NOW)).toEqual(checking)
  })

  test('only offers mobile data when rides are actually waiting for Wi-Fi', () => {
    const waiting = syncStatusSample(NOW, {
      activity: 'waitingForWifi',
      pendingRows: 2,
      pendingBytes: 2048,
    })
    expect(syncRouteView(true, waiting, NOW).problem?.action).toBe('mobileData')
    expect(
      syncRouteView(true, syncStatusSample(NOW, { activity: 'waitingForWifi' }), NOW).problem,
    ).toBeNull()
  })

  test('an unreachable server warns only when changes are waiting', () => {
    const idle = syncRouteView(
      true,
      syncStatusSample(NOW, { activity: 'serverUnreachable', lastSyncedAtMs: NOW - 17 * 60_000 }),
      NOW,
    )
    expect([idle.tone, idle.phoneTone, idle.detail, idle.problem?.title]).toEqual([
      'wait',
      'ok',
      'Synced 17m ago',
      'Nothing is waiting',
    ])
    const waiting = syncRouteView(
      true,
      syncStatusSample(NOW, { activity: 'serverUnreachable', pendingRows: 1 }),
      NOW,
    )
    expect([waiting.tone, waiting.detail]).toEqual(['warn', '1 change waiting'])
  })

  test('each pause reason gets its own way out', () => {
    const actions = (['authentication', 'protocol', 'rowTooLarge', null] as const).map(
      (pauseReason) =>
        syncRouteView(true, syncStatusSample(NOW, { activity: 'paused', pauseReason }), NOW).problem
          ?.action,
    )
    expect(actions).toEqual(['signIn', 'update', 'retry', 'retry'])
  })

  test('every showcase sample maps to a status', () => {
    for (const sample of syncStatusSamples(NOW)) {
      expect(syncRouteView(sample.signedIn, sample.status, NOW).status).not.toBe('')
    }
  })
})
