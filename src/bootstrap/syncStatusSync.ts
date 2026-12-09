import { AppState } from 'react-native'
import { addSyncStatusListener, getSyncStatus, type SyncStatusSnapshot } from 'vescape-core'

import { useSyncStatusStore } from '@/modules/profile/store/syncStatusStore'

export function startSyncStatusSync(): () => void {
  let active = true
  const apply = (snapshot: SyncStatusSnapshot) => {
    if (!active) return
    useSyncStatusStore.getState().setStatus(snapshot)
  }
  const refresh = () => {
    // intentional-suppression: initial sync status fetch retries on foreground or next native event
    void getSyncStatus()
      .then(apply)
      .catch(() => undefined)
  }
  refresh()
  const sub = addSyncStatusListener(apply)
  const appStateSub = AppState.addEventListener('change', (next) => {
    if (next === 'active') refresh()
  })
  return () => {
    active = false
    sub.remove()
    appStateSub.remove()
  }
}
