import { useEffect, useState } from 'react'
import { View } from 'react-native'

import { InlineError } from '@/components/base/InlineError'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { HistoryEmptyState } from '@/modules/history/components/HistoryEmptyState'
import { sessionContainsFavorite } from '@/modules/history/lib/favorites'
import { useFavoriteStore } from '@/modules/history/store/favoriteStore'
import { useHistoryStore } from '@/modules/history/store/historyStore'
import { selectHistoryTab } from '@/screens/main/history/favoriteReview'
import { HistoryControls } from '@/screens/main/history/HistoryControls'
import { HistoryRideDetail } from '@/screens/main/history/HistoryRideDetail'
import { HistoryRideList } from '@/screens/main/history/HistoryRideList'
import { exitHistory } from '@/screens/main/history/historySession'
import type { MapRef } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import { useAboveStripBottom } from '@/screens/main/overlays/BottomTelemetryStrip'

export function HistoryOverlay({ mapRef }: { mapRef: MapRef }) {
  const styles = useStyles()
  const [removeConfirmVisible, setRemoveConfirmVisible] = useState(false)
  const visible = useMainScreenStore((s) => s.mode === 'history')
  const historyTab = useMainScreenStore((s) => s.historyTab)
  const openFavoriteId = useMainScreenStore((s) => s.openFavoriteId)
  const selectedSession = useHistoryStore((s) => s.selectedSession)
  const historyBusy = useHistoryStore((s) => s.loadingSession || s.loading)
  const historyError = useHistoryStore((s) => s.error)
  const favorites = useFavoriteStore((s) => s.favorites)
  const favoritesBusy = useFavoriteStore((s) => s.loading || s.saving)
  const favoritesError = useFavoriteStore((s) => s.error)
  const aboveStripBottom = useAboveStripBottom()

  const busy = historyBusy || favoritesBusy
  const favoriteMode = historyTab === 'favorites'
  const openFavorite = favoriteMode
    ? (favorites.find((favorite) => favorite.id === openFavoriteId) ?? null)
    : null
  const detailSession = !favoriteMode || openFavorite ? selectedSession : null
  const error = historyError ?? favoritesError

  useEffect(
    () =>
      useHistoryStore.subscribe((next, previous) => {
        if (next.selectedSession !== previous.selectedSession) {
          useMainScreenStore.getState().endTrim()
        }
      }),
    [],
  )

  return (
    <>
      {visible && detailSession && (
        <HistoryRideDetail
          mapRef={mapRef}
          session={detailSession}
          favoriteMode={favoriteMode}
          openFavorite={openFavorite}
          busy={busy}
          onRemoveSession={() => setRemoveConfirmVisible(true)}
        />
      )}

      {visible && !detailSession && (
        <>
          {!busy && <HistoryEmptyState favoriteMode={favoriteMode} />}
          <HistoryControls
            loading={busy}
            tab={historyTab}
            canRemove={false}
            trimming={false}
            saving={false}
            trimName=""
            onTrimNameChange={() => undefined}
            onSelectTab={selectHistoryTab}
            onBack={() => exitHistory(mapRef)}
            onOpenActions={() => undefined}
            onCancelTrim={() => undefined}
            onSaveTrim={() => undefined}
          />
        </>
      )}

      <HistoryRideList />

      {visible && error ? (
        <View style={[styles.historyError, { bottom: aboveStripBottom }]}>
          <InlineError message={error} selectable />
        </View>
      ) : null}

      <ConfirmModal
        visible={removeConfirmVisible}
        title="Delete Ride"
        message={
          selectedSession && sessionContainsFavorite(favorites, selectedSession)
            ? 'Favorited telemetry will be kept. The rest of this ride will be permanently removed.'
            : 'This ride and all its telemetry data will be permanently removed.'
        }
        confirmLabel="Delete"
        cancelLabel="Keep"
        destructive
        onConfirm={() => {
          setRemoveConfirmVisible(false)
          void useHistoryStore.getState().removeSelectedSession()
        }}
        onCancel={() => setRemoveConfirmVisible(false)}
      />
    </>
  )
}

const useStyles = createThemedStyles((t) => ({
  historyError: {
    position: 'absolute',
    left: 12,
    right: 12,
    zIndex: 25,
    borderRadius: 10,
    padding: 10,
    backgroundColor: t.status.error.bg,
  },
}))
