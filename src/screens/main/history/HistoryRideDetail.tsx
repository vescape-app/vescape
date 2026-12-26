import { useRideFormat } from '@/modules/history/hooks/useRideFormat'
import { useEffect, useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { ExportIcon, TrashIcon } from 'phosphor-react-native'
import { Button } from '@/components/base/Button'
import { theme } from '@/constants/theme'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { InfoModal } from '@/components/modals/InfoModal'
import { useOverlay } from '@/components/overlays/useOverlay'
import { rideExportOptions } from '@/modules/history/lib/rideExport'
import { rideExportLabels, shareRideExport } from '@/modules/history/lib/shareRideExport'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { formatFavoriteName, suggestFavoriteName } from '@/modules/history/lib/rideFormat'
import { useRodeWithStore } from '@/modules/ride-together/store/rodeWithStore'
import { MediaHistoryViewer } from '@/modules/history/components/MediaHistoryViewer'
import { useFavoriteMedia } from '@/modules/history/hooks/useMediaHistory'
import { findSessionFavorite } from '@/modules/history/lib/favorites'
import { useFavoriteStore, type Favorite } from '@/modules/history/store/favoriteStore'
import { useHistoryStore, type HistorySession } from '@/modules/history/store/historyStore'
import {
  beginFavoriteEdit,
  beginFavoriteTrim,
  cancelTrim,
  removeOpenFavorite,
  saveTrim,
  selectAdjacentFavorite,
  selectHistoryTab,
} from '@/screens/main/history/favoriteReview'
import { HistoryControls } from '@/screens/main/history/HistoryControls'
import { HistoryTelemetryPanel } from '@/screens/main/history/HistoryTelemetryPanel'
import { RangeStatsBar } from '@/screens/main/history/RangeStatsBar'
import {
  exitHistory,
  openHistoryMedia,
  selectNextRide,
  selectPreviousRide,
} from '@/screens/main/history/historySession'
import type { MapRef } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import { getNextRideSession, getPreviousRideSession } from '@/screens/main/mainState'

interface HistoryRideDetailProps {
  mapRef: MapRef
  session: HistorySession
  favoriteMode: boolean
  openFavorite: Favorite | null
  busy: boolean
  onRemoveSession: () => void
}

const {
  setActiveHistoryMapMetric,
  setHistoryMediaAssets,
  setHistoryPanelHeight,
  setHistorySheetVisible,
  setOpenMediaAssetId,
  setTrimRange,
} = useMainScreenStore.getState()

const NO_FAVORITE_RANGES: { startMs: number; endMs: number }[] = []

export function HistoryRideDetail({
  mapRef,
  session,
  favoriteMode,
  openFavorite,
  busy,
  onRemoveSession,
}: HistoryRideDetailProps) {
  const { formatRideTime } = useRideFormat()
  const [deleteVisible, setDeleteVisible] = useState(false)
  const [trimName, setTrimName] = useState('')
  const actions = useOverlay()
  const exportFailure = useOverlay<string>()
  const [exporting, setExporting] = useState(false)
  const samples = useHistoryStore((s) => s.sessionSamples)
  const chartSamples = useHistoryStore((s) => s.sessionChartSamples)
  const gpsSamples = useHistoryStore((s) => s.sessionGpsSamples)
  const markers = useHistoryStore((s) => s.sessionMarkers)
  const canPreviousRide = useHistoryStore(
    (s) => s.hasMore || getPreviousRideSession(s.sessions, s.selectedSession) != null,
  )
  const canNextRide = useHistoryStore(
    (s) => getNextRideSession(s.sessions, s.selectedSession) != null,
  )
  const favorites = useFavoriteStore((s) => s.favorites)
  const saving = useFavoriteStore((s) => s.saving)
  const favoriteIndex = openFavorite ? favorites.indexOf(openFavorite) : -1
  const trimSeed = useMainScreenStore((s) => s.trimSeed)
  const trimming = trimSeed != null
  const openMediaAssetId = useMainScreenStore((s) => s.openMediaAssetId)

  const media = useFavoriteMedia({
    favoriteId: openFavorite?.id ?? null,
    selectedSession: session,
    gpsSamples,
    markers,
  })
  const mapMedia = media.assets
  useEffect(() => {
    setHistoryMediaAssets(mapMedia)
    return () => setHistoryMediaAssets([])
  }, [mapMedia])

  const loadRodeWith = useRodeWithStore((s) => s.load)
  const clearRodeWith = useRodeWithStore((s) => s.clear)
  useEffect(() => {
    void loadRodeWith(session.startAtMs, session.endAtMs)
  }, [loadRodeWith, session.startAtMs, session.endAtMs])
  useEffect(() => clearRodeWith, [clearRodeWith])

  const trimConfig = useMemo(() => {
    if (!trimSeed) return undefined
    const updateTrimRange = (startMs: number, endMs: number) => setTrimRange({ startMs, endMs })
    return { ...trimSeed, onChange: updateTrimRange, onCommit: updateTrimRange }
  }, [trimSeed])

  return (
    <>
      <HistoryTelemetryPanel
        startAtMs={session.startAtMs}
        endAtMs={session.endAtMs}
        movingStartAtMs={session.movingStartAtMs}
        movingEndAtMs={session.movingEndAtMs}
        boardName={session.boardName}
        navigationTitle={
          openFavorite
            ? formatFavoriteName(openFavorite.name, openFavorite.startMs, openFavorite.endMs)
            : undefined
        }
        navigationSubtitle={
          openFavorite
            ? [formatRideTime(openFavorite.startMs, openFavorite.endMs), openFavorite.boardName]
                .filter(Boolean)
                .join(' · ')
            : undefined
        }
        gpsGapSamples={samples}
        samples={chartSamples}
        canPrevious={
          !trimming && (favoriteMode ? favoriteIndex < favorites.length - 1 : canPreviousRide)
        }
        canNext={!trimming && (favoriteMode ? favoriteIndex > 0 : canNextRide)}
        favoriteMode={favoriteMode}
        favoriteRanges={favoriteMode ? NO_FAVORITE_RANGES : favorites}
        favorited={findSessionFavorite(favorites, session) != null}
        actionDisabled={busy}
        mediaAssets={media.assets}
        mediaUnmatched={media.unmatched}
        mediaLoading={media.loading}
        mediaError={media.error}
        onPrevious={() => void (favoriteMode ? selectAdjacentFavorite(1) : selectPreviousRide())}
        onNext={() => void (favoriteMode ? selectAdjacentFavorite(-1) : selectNextRide())}
        onOpenList={() => setHistorySheetVisible(true)}
        onAddMedia={() => void media.add()}
        onOpenMedia={openHistoryMedia}
        onToggleFavorite={() => {
          setTrimName('')
          beginFavoriteTrim()
        }}
        onMetricInteraction={setActiveHistoryMapMetric}
        onHeightChange={setHistoryPanelHeight}
        trim={trimConfig}
      />
      <RangeStatsBar
        session={session}
        samples={samples}
        gpsSamples={gpsSamples}
        trimming={trimming}
      />
      <HistoryControls
        loading={busy}
        tab={favoriteMode ? 'favorites' : 'history'}
        canRemove={!favoriteMode}
        trimming={trimming}
        saving={saving}
        trimName={trimName}
        trimNamePlaceholder={
          trimSeed ? suggestFavoriteName(trimSeed.startMs, trimSeed.endMs) : 'Favorite name'
        }
        onTrimNameChange={setTrimName}
        favorite={
          openFavorite
            ? {
                onEdit: () => {
                  setTrimName(openFavorite.name ?? '')
                  void beginFavoriteEdit()
                },
              }
            : undefined
        }
        onSelectTab={selectHistoryTab}
        onBack={() => exitHistory(mapRef)}
        onOpenActions={() => actions.open()}
        onCancelTrim={() => {
          setTrimName('')
          void cancelTrim()
        }}
        onSaveTrim={() => {
          void saveTrim(trimName)
        }}
      />

      {openMediaAssetId ? (
        <MediaHistoryViewer
          key={openMediaAssetId}
          assets={[...media.assets, ...media.unmatched]}
          initialAssetId={openMediaAssetId}
          samples={samples}
          markers={markers}
          onClose={() => setOpenMediaAssetId(null)}
        />
      ) : null}

      <FadeCardModal
        {...actions.props}
        title={openFavorite ? 'Favorite actions' : 'Ride actions'}
        scrollable={false}
      >
        {(['gpx', 'csv', 'floaty'] as const).map((format) => (
          <Button
            key={format}
            label={rideExportLabels[format]}
            icon={ExportIcon}
            variant="secondary"
            loading={exporting}
            onPress={() => {
              const options = rideExportOptions(session, openFavorite)
              actions.closeThen(() => {
                setExporting(true)
                void shareRideExport(options, format)
                  .catch((cause: unknown) =>
                    exportFailure.open(
                      cause instanceof Error ? cause.message : 'Could not export ride',
                    ),
                  )
                  .finally(() => setExporting(false))
              })
            }}
          />
        ))}
        <View
          style={{
            height: StyleSheet.hairlineWidth,
            width: '40%',
            alignSelf: 'center',
            marginVertical: 8,
            backgroundColor: theme.neutral.border,
          }}
        />
        <Button
          label="Delete"
          icon={TrashIcon}
          variant="destructive"
          disabled={busy}
          testID={openFavorite ? 'favorite-delete' : 'history-delete'}
          onPress={() =>
            actions.closeThen(openFavorite ? () => setDeleteVisible(true) : onRemoveSession)
          }
        />
      </FadeCardModal>
      <InfoModal
        {...exportFailure.props}
        title="Export failed"
        message={exportFailure.value ?? ''}
        variant="danger"
      />
      <ConfirmModal
        visible={deleteVisible}
        title="Delete Favorite"
        message="The Favorite is removed. Its telemetry stays in history and becomes deletable again."
        confirmLabel="Delete"
        cancelLabel="Keep"
        destructive
        onConfirm={() => {
          setDeleteVisible(false)
          void removeOpenFavorite()
        }}
        onCancel={() => setDeleteVisible(false)}
      />
    </>
  )
}
