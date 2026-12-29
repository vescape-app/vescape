import type { RideFocus } from '@/modules/history/lib/chartFocus'
import type { MediaAssetInput } from '@/modules/history/lib/mediaHistory'
import { useHistoryStore, type HistorySession } from '@/modules/history/store/historyStore'
import { returnToLive, type MapRef } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import { getNextRideSession, getPreviousRideSession } from '@/screens/main/mainState'

const MAX_HISTORY_PREFETCH_PAGES = 8

export function openRide(session: HistorySession, focus?: RideFocus) {
  const store = useMainScreenStore.getState()
  store.setOpenMediaAssetId(null)
  store.setHistorySheetVisible(false)
  store.setHistoryTab('history')
  store.closeFavorite()
  void useHistoryStore.getState().selectSession(session, focus)
  store.enterMode('history')
}

export function openFavoriteRide(favoriteId: string, session: HistorySession) {
  const store = useMainScreenStore.getState()
  store.setOpenMediaAssetId(null)
  store.setHistoryTab('favorites')
  store.openFavorite(favoriteId)
  void useHistoryStore.getState().selectSession(session)
  store.enterMode('history')
}

export function exitHistory(mapRef: MapRef) {
  void useHistoryStore.getState().selectSession(null)
  returnToLive(mapRef, { resetPadding: true })
}

export function openHistoryMedia(asset: MediaAssetInput) {
  useMainScreenStore.getState().setOpenMediaAssetId(asset.id)
}

export async function selectPreviousRide() {
  useMainScreenStore.getState().setOpenMediaAssetId(null)
  let previous = previousRide()
  for (let pagesLoaded = 0; !previous && pagesLoaded < MAX_HISTORY_PREFETCH_PAGES; pagesLoaded++) {
    if (!useHistoryStore.getState().hasMore) return
    await useHistoryStore.getState().loadMore()
    previous = previousRide()
  }
  if (previous) await useHistoryStore.getState().selectSession(previous)
}

export async function selectNextRide() {
  useMainScreenStore.getState().setOpenMediaAssetId(null)
  const { sessions, selectedSession, selectSession } = useHistoryStore.getState()
  const next = getNextRideSession(sessions, selectedSession)
  if (next) await selectSession(next)
}

function previousRide() {
  const { sessions, selectedSession } = useHistoryStore.getState()
  return getPreviousRideSession(sessions, selectedSession)
}
