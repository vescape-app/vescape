import { describe, expect, test } from 'bun:test'
import { settingsTriggerState } from './settingsTrigger'
import { theme } from '@/constants/theme'

const IDLE = { kind: 'idle', lastSyncedAtMs: null } as const
const SYNCING = { kind: 'syncing', current: 3, total: 12, downloaded: 0 } as const

describe('settingsTriggerState', () => {
  test('rests as a plain gear with nothing happening', () => {
    const state = settingsTriggerState({
      versionWarning: false,
      updateAvailable: false,
      backup: IDLE,
      maintenance: null,
    })
    expect(state.takeover).toBeNull()
    expect(state.dot).toBeUndefined()
  })

  test('badges an available update without taking the button over', () => {
    const state = settingsTriggerState({
      versionWarning: false,
      updateAvailable: true,
      backup: IDLE,
      maintenance: null,
    })
    expect(state.takeover).toBeNull()
    expect(state.dot).toBe(theme.status.upgrade.color)
    expect(state.accessibilityLabel).toBe('Settings, update available')
  })

  test('wears the upgrade arrow when the version is warned or blocked', () => {
    const state = settingsTriggerState({
      versionWarning: true,
      updateAvailable: true,
      backup: SYNCING,
      maintenance: null,
    })
    expect(state.takeover).toBe('update')
    expect(state.accent).toBe(theme.status.upgrade.color)
    expect(state.dot).toBeUndefined()
  })

  test('wears backup with its progress, keeping an available update as a dot', () => {
    const state = settingsTriggerState({
      versionWarning: false,
      updateAvailable: true,
      backup: SYNCING,
      maintenance: null,
    })
    expect(state.takeover).toBe('backup')
    expect(state.accent).toBe(theme.settingsIcon.sync)
    expect(state.progress).toBeCloseTo(0.25)
    expect(state.dot).toBe(theme.status.upgrade.color)
  })

  test('omits progress for a backlog it cannot measure', () => {
    const state = settingsTriggerState({
      versionWarning: false,
      updateAvailable: false,
      backup: { kind: 'syncing', current: 0, total: 0, downloaded: 0 },
      maintenance: null,
    })
    expect(state.takeover).toBe('backup')
    expect(state.progress).toBeUndefined()
  })

  test('wears the database ring while a Maintenance Job runs, below a backup', () => {
    const running = settingsTriggerState({
      versionWarning: false,
      updateAvailable: false,
      backup: IDLE,
      maintenance: { progress: 0.4 },
    })
    expect(running.takeover).toBe('maintenance')
    expect(running.accent).toBe(theme.settingsIcon.database)
    expect(running.progress).toBe(0.4)
    expect(running.accessibilityLabel).toBe('Settings, updating ride data')
    const withBackup = settingsTriggerState({
      versionWarning: false,
      updateAvailable: false,
      backup: SYNCING,
      maintenance: { progress: 0.4 },
    })
    expect(withBackup.takeover).toBe('backup')
  })

  test('does not take over when backup is waiting to sync or for Wi-Fi, offline, cut off from the server, or paused', () => {
    for (const backup of [
      { kind: 'pending', pendingRows: 4 } as const,
      { kind: 'waitingForWifi', pendingRows: 5, pendingBytes: 1024 } as const,
      { kind: 'offline', pendingRows: 3, pendingBytes: 512 } as const,
      { kind: 'serverUnreachable', pendingRows: 2 } as const,
      { kind: 'paused', pauseReason: 'protocol', pendingRows: 2 } as const,
    ]) {
      const state = settingsTriggerState({
        versionWarning: false,
        updateAvailable: false,
        backup,
        maintenance: null,
      })
      expect(state.takeover).toBeNull()
    }
  })
})
