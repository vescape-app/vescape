import { useCallback, useEffect, useMemo, useState } from 'react'
import { router } from 'expo-router'
import {
  CaretRightIcon,
  ClockCounterClockwiseIcon,
  StarIcon,
  WarningCircleIcon,
} from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { Button } from '@/components/base/Button'
import { Placeholder } from '@/components/base/Placeholder'
import { SectionHeader } from '@/components/base/SectionHeader'
import { EdgeDrawer, EDGE_DRAWER_HORIZONTAL_PADDING } from '@/components/overlays/EdgeDrawer'
import { useOverlay, type Overlay } from '@/components/overlays/useOverlay'
import { theme } from '@/constants/theme'
import { FavoriteRideCard } from '@/modules/history/components/FavoriteRideCard'
import {
  RidePreviewCardList,
  RidePreviewStrip,
  RidePreviewStripSkeleton,
} from '@/modules/history/components/RidePreviewCardList'
import { HistorySessionSheet } from '@/modules/history/components/HistorySessionSheet'
import { favoriteSessionId, favoriteToSession } from '@/modules/history/lib/favorites'
import type { HistorySession } from '@/modules/history/lib/sessions'
import { useHistoryAutoRefresh } from '@/modules/history/hooks/useHistoryAutoRefresh'
import { useFavoriteStore, type Favorite } from '@/modules/history/store/favoriteStore'
import { useHistoryStore } from '@/modules/history/store/historyStore'
import { ProfileStatsSummary } from '@/modules/profile/components/ProfileStatsSummary'
import { rideDayHref } from '@/navigation/links'
import { routes } from '@/navigation/routes'
import { openRecordRide } from '@/screens/profileStats/openRecordRide'
import type { ProfileRecordKey } from '@/modules/profile/hooks/useProfileStatItems'

type ListMode = 'rides' | 'favorites'

interface HistoryDrawerProps {
  overlay: Overlay
  onOpenRide: (session: HistorySession) => void
  onOpenFavorite: (favoriteId: string, session: HistorySession) => void
}

export function HistoryDrawer({ overlay, onOpenRide, onOpenFavorite }: HistoryDrawerProps) {
  const { visible, close } = overlay
  const list = useOverlay<ListMode>()
  const closeList = list.close
  const [ridesLoaded, setRidesLoaded] = useState(false)
  const [favoritesLoaded, setFavoritesLoaded] = useState(false)
  const blocks = useHistoryStore((state) => state.blocks)
  const sessions = useHistoryStore((state) => state.sessions)
  const historyLoading = useHistoryStore((state) => state.loading)
  const historyError = useHistoryStore((state) => state.error)
  const hasMore = useHistoryStore((state) => state.hasMore)
  const favorites = useFavoriteStore((state) => state.favorites)
  const favoritesLoading = useFavoriteStore((state) => state.loading)
  const favoritesError = useFavoriteStore((state) => state.error)
  const loadFavorites = useFavoriteStore((state) => state.load)

  useHistoryAutoRefresh(visible)

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    setRidesLoaded(false)
    setFavoritesLoaded(false)
    void useHistoryStore
      .getState()
      .loadInitial()
      .then(() => {
        if (!cancelled) setRidesLoaded(true)
      })
    void loadFavorites().then(() => {
      if (!cancelled) setFavoritesLoaded(true)
    })
    return () => {
      cancelled = true
    }
  }, [loadFavorites, visible])

  const favoriteSessions = useMemo(
    () => favorites.map((favorite) => favoriteToSession(favorite, blocks)),
    [blocks, favorites],
  )

  const openRide = useCallback(
    (session: HistorySession) => {
      closeList()
      close()
      onOpenRide(session)
    },
    [close, closeList, onOpenRide],
  )

  const openRecord = useCallback(
    (rideId: string, record: ProfileRecordKey) => {
      close()
      openRecordRide(rideId, record)
    },
    [close],
  )

  const openFavorite = useCallback(
    (favorite: Favorite) => {
      closeList()
      close()
      onOpenFavorite(favorite.id, favoriteToSession(favorite, blocks))
    },
    [blocks, close, closeList, onOpenFavorite],
  )

  const showList = (mode: ListMode) => overlay.closeThen(() => list.open(mode))

  const openStats = useCallback(() => {
    close()
    router.push(routes.profileStats)
  }, [close])

  return (
    <>
      <EdgeDrawer
        {...overlay.props}
        title="History"
        icon={ClockCounterClockwiseIcon}
        iconColor={theme.palette.purple.color}
        backdropTestID="history-drawer-backdrop"
      >
        <View style={styles.content} testID="history-drawer">
          <ProfileStatsSummary
            active={visible}
            onOpenRecordRide={openRecord}
            action={
              <Button
                label="Details"
                testID="history-stats-details"
                icon={CaretRightIcon}
                iconPosition="right"
                size="sm"
                variant="secondary"
                onPress={openStats}
              />
            }
          />

          <SectionHeader
            icon={ClockCounterClockwiseIcon}
            color={theme.palette.purple.color}
            title="Last rides"
            right={
              <Button
                label="All rides"
                icon={CaretRightIcon}
                iconPosition="right"
                size="sm"
                variant="secondary"
                disabled={sessions.length === 0}
                onPress={() => showList('rides')}
              />
            }
          />
          {sessions.length === 0 && (!ridesLoaded || historyLoading) ? (
            <RidePreviewStripSkeleton
              bleed={EDGE_DRAWER_HORIZONTAL_PADDING}
              accessibilityLabel="Loading recent rides"
            />
          ) : sessions.length === 0 && historyError ? (
            <Placeholder
              icon={WarningCircleIcon}
              title="Could not load rides"
              description="Restart the app to try again"
              style={styles.placeholder}
            />
          ) : sessions.length === 0 ? (
            <Placeholder
              icon={ClockCounterClockwiseIcon}
              title="No rides yet"
              description="Record a ride and it shows up here"
              style={styles.placeholder}
            />
          ) : (
            <RidePreviewCardList
              sessions={sessions.slice(0, 8)}
              onOpenRide={openRide}
              firstTestID="history-latest-ride"
              bleed={EDGE_DRAWER_HORIZONTAL_PADDING}
            />
          )}

          <SectionHeader
            icon={StarIcon}
            color={theme.palette.amber.color}
            title={`Favorites${favorites.length ? ` · ${favorites.length}` : ''}`}
            right={
              <Button
                label="See all"
                icon={CaretRightIcon}
                iconPosition="right"
                size="sm"
                variant="secondary"
                disabled={!favoritesLoaded || favoritesLoading || favorites.length === 0}
                onPress={() => showList('favorites')}
              />
            }
          />
          {favorites.length === 0 && (!favoritesLoaded || favoritesLoading) ? (
            <RidePreviewStripSkeleton
              bleed={EDGE_DRAWER_HORIZONTAL_PADDING}
              accessibilityLabel="Loading favorites"
            />
          ) : favorites.length === 0 && favoritesError ? (
            <Placeholder
              icon={WarningCircleIcon}
              title="Could not load favorites"
              description="Try loading favorites again"
              action={
                <Button label="Retry" size="sm" variant="secondary" onPress={loadFavorites} />
              }
              style={styles.placeholder}
            />
          ) : favorites.length === 0 ? (
            <Placeholder
              icon={StarIcon}
              title="No favorites yet"
              description="Star a stretch of a ride in History to keep it here"
              style={styles.placeholder}
            />
          ) : (
            <RidePreviewStrip bleed={EDGE_DRAWER_HORIZONTAL_PADDING}>
              {favorites.slice(0, 8).map((favorite, index) => (
                <FavoriteRideCard
                  key={favorite.id}
                  favorite={favorite}
                  routePoints={favoriteSessions[index]?.routePoints ?? []}
                  onPress={() => openFavorite(favorite)}
                />
              ))}
            </RidePreviewStrip>
          )}
        </View>
      </EdgeDrawer>

      <HistorySessionSheet
        {...list.props}
        favoriteMode={list.value === 'favorites'}
        onSelectTab={(tab) => list.open(tab === 'history' ? 'rides' : 'favorites')}
        sessions={list.value === 'favorites' ? favoriteSessions : sessions}
        favorites={favorites}
        selectedSessionId={null}
        hasMore={list.value === 'rides' && hasMore}
        loadingMore={historyLoading}
        onSelectSession={(session) => {
          const favorite = favorites.find((item) => favoriteSessionId(item.id) === session.id)
          if (favorite) openFavorite(favorite)
          else openRide(session)
        }}
        onLoadMore={() => void useHistoryStore.getState().loadMore()}
        onOpenDay={(day) => {
          closeList()
          router.push(rideDayHref(day))
        }}
      />
    </>
  )
}

const styles = StyleSheet.create({
  content: {
    gap: 12,
  },
  placeholder: {
    minHeight: 170,
    paddingVertical: 24,
  },
})
