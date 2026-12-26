import { zoomWindowMs } from '@/modules/history/lib/chartFocus'
import {
  favoriteToSession,
  initialFavoriteTrimRangeForSession,
} from '@/modules/history/lib/favorites'
import { useFavoriteStore, type Favorite } from '@/modules/history/store/favoriteStore'
import { useHistoryStore } from '@/modules/history/store/historyStore'
import { useMainScreenStore, type HistoryTab } from '@/screens/main/mainScreenStore'
import { getLatestSession } from '@/screens/main/mainState'

async function selectFavorite(favorite: Favorite) {
  useMainScreenStore.getState().openFavorite(favorite.id)
  const { blocks, selectSession } = useHistoryStore.getState()
  await selectSession(favoriteToSession(favorite, blocks))
}

export function selectHistoryTab(tab: HistoryTab) {
  const { historyTab, sessionBeforeFavorites, setHistoryTab, setSessionBeforeFavorites } =
    useMainScreenStore.getState()
  if (tab === historyTab) return
  const { sessions, selectedSession, selectSession } = useHistoryStore.getState()
  setHistoryTab(tab)

  if (tab === 'history') {
    setSessionBeforeFavorites(null)
    void selectSession(sessionBeforeFavorites ?? getLatestSession(sessions))
    return
  }

  setSessionBeforeFavorites(selectedSession)
  const cachedLatest = useFavoriteStore.getState().favorites[0]
  if (cachedLatest) void selectFavorite(cachedLatest)
  void useFavoriteStore
    .getState()
    .load()
    .then(() => {
      if (useMainScreenStore.getState().historyTab !== 'favorites') return
      const latest = useFavoriteStore.getState().favorites[0]
      if (latest) void selectFavorite(latest)
      else void selectSession(null)
    })
}

export async function selectAdjacentFavorite(step: 1 | -1) {
  const { favorites } = useFavoriteStore.getState()
  const index = favorites.findIndex(isOpenFavorite)
  const favorite = index < 0 ? undefined : favorites[index + step]
  if (favorite) await selectFavorite(favorite)
}

export async function removeOpenFavorite() {
  const removedIndex = useFavoriteStore.getState().favorites.findIndex(isOpenFavorite)
  const id = useMainScreenStore.getState().openFavoriteId
  if (!id) return
  await useFavoriteStore.getState().remove(id)
  const remaining = useFavoriteStore.getState().favorites
  if (remaining.some((favorite) => favorite.id === id)) return
  const replacement = remaining[Math.min(Math.max(removedIndex, 0), remaining.length - 1)]
  if (replacement) await selectFavorite(replacement)
  else {
    useMainScreenStore.getState().closeFavorite()
    await useHistoryStore.getState().selectSession(null)
  }
}

export function beginFavoriteTrim() {
  const session = useHistoryStore.getState().selectedSession
  if (!session) return
  useMainScreenStore
    .getState()
    .beginTrim(initialFavoriteTrimRangeForSession(session, zoomWindowMs.value))
}

export async function beginFavoriteEdit() {
  const favorite = useFavoriteStore.getState().favorites.find(isOpenFavorite)
  if (!favorite) return
  const { id, startMs, endMs } = favorite
  const { sessions, selectedSession, selectSession } = useHistoryStore.getState()
  const containing = sessions.find(
    (session) => session.startAtMs <= startMs && session.endAtMs >= endMs,
  )
  if (containing && containing.id !== selectedSession?.id) await selectSession(containing)
  useMainScreenStore.getState().beginTrim({ startMs, endMs }, id)
}

export async function cancelTrim() {
  const { trimFavoriteId, endTrim } = useMainScreenStore.getState()
  endTrim()
  const favorite = useFavoriteStore.getState().favorites.find((item) => item.id === trimFavoriteId)
  if (favorite) await selectFavorite(favorite)
}

export async function saveTrim(name: string) {
  const { trimRange, trimFavoriteId } = useMainScreenStore.getState()
  const session = useHistoryStore.getState().selectedSession
  if (!trimRange || !session) return
  const options = {
    startMs: Math.min(trimRange.startMs, trimRange.endMs),
    endMs: Math.max(trimRange.startMs, trimRange.endMs),
    ...(session.boardId ? { boardId: session.boardId } : {}),
  }
  const { add, update } = useFavoriteStore.getState()
  if (trimFavoriteId) {
    const updated = await update(trimFavoriteId, { ...options, name: name.trim() || null })
    if (updated) await selectFavorite(updated)
    return
  }

  const favorite = await add({ ...options, ...(name.trim() ? { name: name.trim() } : {}) })
  if (!favorite) return
  const { setHistoryTab, setSessionBeforeFavorites } = useMainScreenStore.getState()
  setSessionBeforeFavorites(session)
  setHistoryTab('favorites')
  await selectFavorite(favorite)
}

function isOpenFavorite(favorite: Favorite) {
  return favorite.id === useMainScreenStore.getState().openFavoriteId
}
