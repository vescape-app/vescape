import { router } from 'expo-router'
import { useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'

import { HistorySessionSheet } from '@/modules/history/components/HistorySessionSheet'
import { favoriteSessionId, favoriteToSession } from '@/modules/history/lib/favorites'
import { useFavoriteStore } from '@/modules/history/store/favoriteStore'
import { useHistoryStore } from '@/modules/history/store/historyStore'
import { rideDayHref } from '@/navigation/links'
import { openFavoriteRide, openRide } from '@/screens/main/history/historySession'
import { useMainScreenStore, type HistoryTab } from '@/screens/main/mainScreenStore'

export function HistoryRideList() {
  const [pickedTab, setPickedTab] = useState<HistoryTab | null>(null)
  const historyTab = useMainScreenStore((s) => s.historyTab)
  const tab = pickedTab ?? historyTab
  const favoriteMode = tab === 'favorites'
  const visible = useMainScreenStore((s) => s.historySheetVisible)
  const setVisible = useMainScreenStore((s) => s.setHistorySheetVisible)
  const { sessions, selectedSessionId, hasMore, loading, loadMore } = useHistoryStore(
    useShallow((s) => ({
      sessions: s.sessions,
      selectedSessionId: s.selectedSession?.id ?? null,
      hasMore: s.hasMore,
      loading: s.loading,
      loadMore: s.loadMore,
    })),
  )
  const blocks = useHistoryStore((s) => (favoriteMode ? s.blocks : null))
  const favorites = useFavoriteStore((s) => (favoriteMode ? s.favorites : null))
  const favoriteSessions = useMemo(
    () => favorites?.map((favorite) => favoriteToSession(favorite, blocks ?? [])),
    [blocks, favorites],
  )
  const close = () => setVisible(false)

  return (
    <HistorySessionSheet
      visible={visible}
      favoriteMode={favoriteMode}
      onSelectTab={(next) => {
        if (next === tab) return
        setPickedTab(next)
        if (next === 'favorites') void useFavoriteStore.getState().load()
      }}
      sessions={favoriteSessions ?? sessions}
      favorites={favorites ?? []}
      selectedSessionId={selectedSessionId}
      hasMore={!favoriteMode && hasMore}
      loadingMore={!favoriteMode && loading}
      onRequestClose={close}
      onClosed={() => setPickedTab(null)}
      onSelectSession={(session) => {
        close()
        const favorite = favorites?.find((item) => session.id === favoriteSessionId(item.id))
        if (favorite) openFavoriteRide(favorite.id, session)
        else if (!favoriteMode) openRide(session)
      }}
      onLoadMore={() => void loadMore()}
      onOpenDay={(day) => {
        close()
        router.push(rideDayHref(day))
      }}
    />
  )
}
