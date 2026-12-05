import { afterEach, beforeEach, expect, mock, test } from 'bun:test'

import { reactNativeStub } from '../../testSetup'
import type { AppDataChangedEvent } from 'vescape-core'

const actualVescapeCore = await import('@/../modules/vescape-core/src/index')

let capturedCb: ((event: AppDataChangedEvent) => void) | null = null
const remove = mock(() => {})
const addAppDataChangedListener = mock((cb: (event: AppDataChangedEvent) => void) => {
  capturedCb = cb
  return { remove }
})

mock.module('vescape-core', () => ({ ...actualVescapeCore, addAppDataChangedListener }))
mock.module('../../modules/vescape-core/src/index', () => ({
  ...actualVescapeCore,
  addAppDataChangedListener,
}))

let capturedAppStateCb: ((state: string) => void) | null = null
const appStateRemove = mock(() => {})
const appStateAdd = mock((_event: string, cb: (state: string) => void) => {
  capturedAppStateCb = cb
  return { remove: appStateRemove }
})

mock.module('react-native', () => ({
  ...reactNativeStub,
  AppState: { addEventListener: appStateAdd },
}))
mock.module('expo-file-system', () => ({
  Directory: class {
    exists = true
    create() {}
    delete() {
      this.exists = false
    }
  },
  File: class {
    uri = ''
    exists = false
    constructor(...parts: unknown[]) {
      this.uri = parts.map(String).join('/')
    }
    delete() {
      this.exists = false
    }
    async copy() {}
  },
  Paths: { document: 'file:///document' },
}))

const boardLoad = mock(async () => {})
const settingsLoad = mock(async () => {})
const alertsLoad = mock(async (_boardId: string | null) => {})

let restore: () => void = () => {}

beforeEach(async () => {
  capturedCb = null
  capturedAppStateCb = null
  remove.mockClear()
  appStateRemove.mockClear()
  boardLoad.mockClear()
  settingsLoad.mockClear()
  alertsLoad.mockClear()
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const { useSettingsStore } = await import('@/modules/settings/store/settingsStore')
  const { useAlertsStore } = await import('@/modules/alerts/store/alertsStore')
  const origAlertsLoad = useAlertsStore.getState().load
  const origBoardLoad = useBoardStore.getState().load
  const origSettingsLoad = useSettingsStore.getState().load
  restore = () => {
    useAlertsStore.setState({ load: origAlertsLoad })
    useBoardStore.setState({ load: origBoardLoad })
    useSettingsStore.setState({ load: origSettingsLoad })
  }
  useAlertsStore.setState({ load: alertsLoad })
  useBoardStore.setState({ load: boardLoad })
  useSettingsStore.setState({ load: settingsLoad })
})

afterEach(() => restore())

test('boards scope reloads only the board store', async () => {
  const { startAppDataSync } = await import('@/bootstrap/appDataSync')
  startAppDataSync()

  capturedCb?.({ scope: 'boards' })

  expect(boardLoad).toHaveBeenCalledTimes(1)
  expect(settingsLoad).not.toHaveBeenCalled()
})

test('alerts scope reloads the active Board rules', async () => {
  const { useBoardStore } = await import('@/modules/board/store/boardStore')
  const { startAppDataSync } = await import('@/bootstrap/appDataSync')
  const previous = useBoardStore.getState().activeBoardId
  useBoardStore.setState({ activeBoardId: 'alert-board' })
  const stop = startAppDataSync()
  try {
    capturedCb?.({ scope: 'alerts' })
    expect(alertsLoad).toHaveBeenCalledWith('alert-board')
    expect(boardLoad).not.toHaveBeenCalled()
    expect(settingsLoad).not.toHaveBeenCalled()
  } finally {
    stop()
    useBoardStore.setState({ activeBoardId: previous })
  }
})

test('settings scope reloads only the settings store', async () => {
  const { startAppDataSync } = await import('@/bootstrap/appDataSync')
  startAppDataSync()

  capturedCb?.({ scope: 'settings' })

  expect(settingsLoad).toHaveBeenCalledTimes(1)
  expect(boardLoad).not.toHaveBeenCalled()
})

test('returning to the foreground reloads every store (missed-push catch-up, #174)', async () => {
  const { startAppDataSync } = await import('@/bootstrap/appDataSync')
  startAppDataSync()

  capturedAppStateCb?.('active')

  expect(boardLoad).toHaveBeenCalledTimes(1)
  expect(settingsLoad).toHaveBeenCalledTimes(1)
  expect(alertsLoad).toHaveBeenCalledTimes(1)
})

test('non-active app state transitions do not reload', async () => {
  const { startAppDataSync } = await import('@/bootstrap/appDataSync')
  startAppDataSync()

  capturedAppStateCb?.('background')
  capturedAppStateCb?.('inactive')

  expect(boardLoad).not.toHaveBeenCalled()
  expect(settingsLoad).not.toHaveBeenCalled()
})

test('stop unsubscribes both the native and app-state listeners', async () => {
  const { startAppDataSync } = await import('@/bootstrap/appDataSync')
  const stop = startAppDataSync()

  stop()

  expect(remove).toHaveBeenCalledTimes(1)
  expect(appStateRemove).toHaveBeenCalledTimes(1)
})

test('tuneProfiles scope reloads the active Board profiles unless the rider has unsaved edits', async () => {
  const { useTuneProfileStore } = await import('@/modules/tune/store/tuneProfileStore')
  const { startAppDataSync } = await import('@/bootstrap/appDataSync')
  const previous = useTuneProfileStore.getState()
  const loadProfiles = mock(async (_boardId: string, _base: string | null) => [])
  useTuneProfileStore.setState({
    activeBoardId: 'tune-board',
    refloatBaseVersion: '1.1',
    hasDirtyFields: false,
    loadProfiles,
  })
  const stop = startAppDataSync()
  try {
    capturedCb?.({ scope: 'tuneProfiles' })
    expect(loadProfiles).toHaveBeenCalledWith('tune-board', '1.1')

    loadProfiles.mockClear()
    useTuneProfileStore.setState({ hasDirtyFields: true })
    capturedCb?.({ scope: 'tuneProfiles' })
    expect(loadProfiles).not.toHaveBeenCalled()
    expect(boardLoad).not.toHaveBeenCalled()
  } finally {
    stop()
    useTuneProfileStore.setState(previous, true)
  }
})
