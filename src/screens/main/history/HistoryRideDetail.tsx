import { useRideFormat } from '@/modules/history/hooks/useRideFormat'
import { useCallback, useEffect, useMemo, useState } from 'react'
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
import type { HistorySession } from '@/modules/history/store/historyStore'
import { HistoryControls } from '@/screens/main/history/HistoryControls'
import { HistoryTelemetryPanel } from '@/screens/main/history/HistoryTelemetryPanel'
import { RangeStatsBar } from '@/screens/main/history/RangeStatsBar'
import type { MainHistoryOverlayProps } from '@/screens/main/history/HistoryOverlay'

interface HistoryRideDetailProps {
  history: MainHistoryOverlayProps
  session: HistorySession
  favoriteMode: boolean
  busy: boolean
  onRemoveSession: () => void
  onPanelHeightChange: (height: number) => void
}

const NO_FAVORITE_RANGES: { startMs: number; endMs: number }[] = []

export function HistoryRideDetail({
  history,
  session,
  favoriteMode,
  busy,
  onRemoveSession,
  onPanelHeightChange,
}: HistoryRideDetailProps) {
  const { formatRideTime } = useRideFormat()
  const [deleteVisible, setDeleteVisible] = useState(false)
  const [trimName, setTrimName] = useState('')
  const actions = useOverlay()
  const exportFailure = useOverlay<string>()
  const [exporting, setExporting] = useState(false)
  const openFavorite = favoriteMode ? history.openFavorite : null

  const loadRodeWith = useRodeWithStore((s) => s.load)
  const clearRodeWith = useRodeWithStore((s) => s.clear)
  useEffect(() => {
    void loadRodeWith(session.startAtMs, session.endAtMs)
  }, [loadRodeWith, session.startAtMs, session.endAtMs])
  useEffect(() => clearRodeWith, [clearRodeWith])
  const trimming = history.trimming

  const {
    selectPreviousFavorite,
    selectPreviousRide,
    selectNextFavorite,
    selectNextRide,
    setHistorySheetVisible,
    beginTrimFavorite,
  } = history
  const mediaAdd = history.mediaHistory.add
  const handlePrevious = useCallback(() => {
    void (favoriteMode ? selectPreviousFavorite() : selectPreviousRide())
  }, [favoriteMode, selectPreviousFavorite, selectPreviousRide])
  const handleNext = useCallback(() => {
    void (favoriteMode ? selectNextFavorite() : selectNextRide())
  }, [favoriteMode, selectNextFavorite, selectNextRide])
  const handleOpenList = useCallback(() => setHistorySheetVisible(true), [setHistorySheetVisible])
  const handleAddMedia = useCallback(() => void mediaAdd(), [mediaAdd])
  const handleToggleFavorite = useCallback(() => {
    setTrimName('')
    beginTrimFavorite()
  }, [beginTrimFavorite])
  const trimSeedStartMs = history.trimSeed?.startMs
  const trimSeedEndMs = history.trimSeed?.endMs
  const updateTrimRange = history.updateTrimRange
  const trimConfig = useMemo(
    () =>
      trimming && trimSeedStartMs != null && trimSeedEndMs != null
        ? {
            startMs: trimSeedStartMs,
            endMs: trimSeedEndMs,
            onChange: updateTrimRange,
            onCommit: updateTrimRange,
          }
        : undefined,
    [trimSeedEndMs, trimSeedStartMs, trimming, updateTrimRange],
  )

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
        gpsGapSamples={history.sessionSamples}
        samples={history.sessionChartSamples}
        canPrevious={
          !trimming && (favoriteMode ? history.canPreviousFavorite : history.canPreviousRide)
        }
        canNext={!trimming && (favoriteMode ? history.canNextFavorite : history.nextRide != null)}
        favoriteMode={favoriteMode}
        favoriteRanges={favoriteMode ? NO_FAVORITE_RANGES : history.favorites}
        favorited={history.selectedSessionFavorite != null}
        actionDisabled={busy || history.favoritesSaving}
        mediaAssets={history.mediaHistory.assets}
        mediaUnmatched={history.mediaHistory.unmatched}
        mediaLoading={history.mediaHistory.loading}
        mediaError={history.mediaHistory.error}
        onPrevious={handlePrevious}
        onNext={handleNext}
        onOpenList={handleOpenList}
        onAddMedia={handleAddMedia}
        onOpenMedia={history.openMedia}
        onToggleFavorite={handleToggleFavorite}
        onMetricInteraction={history.setActiveHistoryMapMetric}
        onHeightChange={onPanelHeightChange}
        trim={trimConfig}
      />
      <RangeStatsBar
        session={session}
        samples={history.sessionSamples}
        gpsSamples={history.sessionGpsSamples}
        trimming={trimming}
      />
      <HistoryControls
        loading={busy}
        tab={history.historyTab}
        canRemove={!favoriteMode}
        trimming={trimming}
        saving={history.favoritesSaving}
        trimName={trimName}
        trimNamePlaceholder={
          history.trimSeed
            ? suggestFavoriteName(history.trimSeed.startMs, history.trimSeed.endMs)
            : 'Favorite name'
        }
        onTrimNameChange={setTrimName}
        favorite={
          openFavorite
            ? {
                onEdit: () => {
                  setTrimName(openFavorite.name ?? '')
                  void history.beginEditFavorite()
                },
              }
            : undefined
        }
        onSelectTab={history.selectHistoryTab}
        onBack={history.exitHistory}
        onOpenActions={() => actions.open()}
        onCancelTrim={() => {
          setTrimName('')
          void history.cancelTrim()
        }}
        onSaveTrim={() => {
          void history.saveTrim(trimName)
        }}
      />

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
          void history.removeOpenFavorite()
        }}
        onCancel={() => setDeleteVisible(false)}
      />
    </>
  )
}
