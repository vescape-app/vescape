import { AppState } from 'react-native'
import { addAppDataChangedListener, type AppDataChangedEvent } from 'vescape-core'

import { useAccessoryStore } from '@/modules/accessories/store/accessoryStore'
import { useAlertsStore } from '@/modules/alerts/store/alertsStore'
import { useBoardConfigRevisionsStore } from '@/modules/board/store/boardConfigRevisionsStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { refreshBoardWarnings } from '@/modules/board/store/boardWarningsStore'
import { refreshVescFaults } from '@/modules/board/store/vescFaultsStore'
import { usePrivacyZoneStore } from '@/modules/history/store/privacyZoneStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { useTuneProfileStore } from '@/modules/tune/store/tuneProfileStore'

const RELOADERS: Record<AppDataChangedEvent['scope'], () => void> = {
  boards: () => void useBoardStore.getState().load(),
  settings: () => void useSettingsStore.getState().load(),
  alerts: () => {
    // intentional-suppression: Alerts store error is rendered by the active form or list
    void useAlertsStore
      .getState()
      .load(useBoardStore.getState().activeBoardId)
      .catch(() => undefined)
  },
  tuneProfiles: () => {
    const { activeBoardId, refloatBaseVersion, loadProfiles } = useTuneProfileStore.getState()
    if (!activeBoardId) return
    // intentional-suppression: Tune store error is rendered by the Tune screen
    void loadProfiles(activeBoardId, refloatBaseVersion, { keepDrafts: true }).catch(
      () => undefined,
    )
  },
  privacyZones: () => {
    // intentional-suppression: Privacy zone list keeps its last loaded zones until the next reload
    void usePrivacyZoneStore
      .getState()
      .load()
      .catch(() => undefined)
  },
  accessories: () => useAccessoryStore.getState().sync(),
  boardWarnings: refreshBoardWarnings,
  vescFaults: refreshVescFaults,
  boardConfigRevisions: () => useBoardConfigRevisionsStore.getState().invalidate(),
}

const FOREGROUND_SELF_REFRESHING = new Set<AppDataChangedEvent['scope']>([
  'accessories',
  'boardWarnings',
  'vescFaults',
])

function reloadAll(): void {
  for (const [scope, reload] of Object.entries(RELOADERS)) {
    if (!FOREGROUND_SELF_REFRESHING.has(scope as AppDataChangedEvent['scope'])) reload()
  }
}

export function startAppDataSync(): () => void {
  const sub = addAppDataChangedListener((event) => RELOADERS[event.scope]?.())
  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') reloadAll()
  })
  return () => {
    sub.remove()
    appStateSub.remove()
  }
}
