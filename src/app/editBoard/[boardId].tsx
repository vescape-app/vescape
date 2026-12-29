import { PageScrollView } from '@/components/base/PageScrollView'
import { useLayoutEffect, useRef, useState } from 'react'
import type { View } from 'react-native'
import { KeyboardAvoidingView, Platform, StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { router, useLocalSearchParams, useNavigation } from 'expo-router'
import { BracketsCurlyIcon, EngineIcon, WarningDiamondIcon } from 'phosphor-react-native'
import { useShallow } from 'zustand/react/shallow'

import { BatteryPickerSheet } from '@/modules/board/components/BatteryPickerSheet'
import { BoardAppearanceEditorSheet } from '@/modules/board/components/BoardAppearanceEditorSheet'
import { IconButton } from '@/components/base/IconButton'
import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { BoardTopSpeedRow } from '@/modules/alerts/components/BoardTopSpeedRow'
import { MetricAlerts } from '@/modules/alerts/components/MetricAlerts'
import { ALERT_PRESET_METRIC_UNITS } from '@/modules/alerts/constants/metricLabels'
import { useBoardAlertsEditor } from '@/modules/alerts/hooks/useBoardAlertsEditor'
import type { AlertPresetMetric } from '@/modules/alerts/lib/alertPresets'
import { boardTopSpeedKmh } from '@/modules/alerts/lib/boardAlertSettings'
import { ALERT_METRIC_META } from '@/modules/board/components/add-board-wizard/alertMetricMeta'
import { EditBoardSettings } from '@/modules/board/components/EditBoardSettings'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { BoardWarningsSheet } from '@/modules/board/components/BoardWarningsSheet'
import { VescFaultsSheet } from '@/modules/board/components/VescFaultsSheet'
import { EMPTY_FAULTS, useVescFaultsStore } from '@/modules/board/store/vescFaultsStore'
import { useEditBoardForm } from '@/modules/board/hooks/useEditBoardForm'
import { routes } from '@/navigation/routes'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { EMPTY_WARNINGS, useBoardWarningsStore } from '@/modules/board/store/boardWarningsStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { theme } from '@/constants/theme'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { useResolvedNeutralColors } from '@/hooks/useTheme'
import { errorMessage } from '@/helpers/error'

export default function EditBoardScreen() {
  const { boardId } = useLocalSearchParams<{ boardId: string }>()
  const { boards, updateBoard, removeBoard } = useBoardStore(
    useShallow((s) => ({
      boards: s.boards,
      updateBoard: s.updateBoard,
      removeBoard: s.removeBoard,
    })),
  )
  const neutral = useResolvedNeutralColors()
  const navigation = useNavigation()
  const editingBoard = boards.find((b) => b.id === boardId)
  const bleStatus = useBleStore((s) => (s.selectedBoardId === boardId ? s.status : 'idle'))
  const odometerLive = bleStatus === 'connected' || bleStatus === 'stale'
  const boardWarningsEnabled = useSettingsStore((s) => s.boardWarningsEnabled)
  const storedWarnings = useBoardWarningsStore((s) => s.warningsByBoard[boardId] ?? EMPTY_WARNINGS)
  const warnings = boardWarningsEnabled ? storedWarnings : EMPTY_WARNINGS
  const faults = useVescFaultsStore((s) => s.faultsByBoard[boardId] ?? EMPTY_FAULTS)
  const warningsAnchorRef = useRef<View>(null)
  const [warningsOpen, setWarningsOpen] = useState(false)
  const faultsAnchorRef = useRef<View>(null)
  const [faultsOpen, setFaultsOpen] = useState(false)
  const [batterySheetOpen, setBatterySheetOpen] = useState(false)
  const batteryAnchorRef = useRef<View>(null)
  const appearanceAnchorRef = useRef<View>(null)
  const [appearanceOpen, setAppearanceOpen] = useState(false)
  const [removeConfirmVisible, setRemoveConfirmVisible] = useState(false)
  const removal = useAsyncAction()
  const alertsAnchorRef = useRef<View>(null)
  const [editingAlertMetric, setEditingAlertMetric] = useState<AlertPresetMetric | null>(null)
  const { alertSummaries, controller: alertController } = useBoardAlertsEditor(
    editingBoard,
    editingAlertMetric,
  )
  const form = useEditBoardForm({
    board: editingBoard,
    updateBoard,
  })

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => (
        <IconButton
          icon={BracketsCurlyIcon}
          onPress={() => router.push({ pathname: routes.editBoardConfig, params: { boardId } })}
          accessibilityLabel="Config read"
          testID="edit-board-config-button"
        />
      ),
    })
  }, [navigation, boardId])

  const showRemoveConfirm = (visible: boolean) => {
    removal.clearError()
    setRemoveConfirmVisible(visible)
  }

  const handleRemoveBoard = async () => {
    if (!editingBoard) return
    const removed = await removal.run(
      () => removeBoard(editingBoard.id),
      (cause) => errorMessage(cause, 'Could not remove the board. Try again.'),
    )
    if (!removed) return
    setRemoveConfirmVisible(false)
    router.dismissAll()
  }

  const handleLink = () => {
    form.clearLinkError()
    router.push({
      pathname: routes.addBoardScan,
      params: { boardId },
    })
  }

  const handleRelink = () => {
    form.clearLinkError()
    router.push({
      pathname: routes.editBoardLink,
      params: { boardId },
    })
  }

  if (!editingBoard) return null

  const dismissedKinds = editingBoard.dismissedWarnings ?? []
  const dismissedCount = warnings.filter((w) => dismissedKinds.includes(w.kind)).length
  const warningCounts = { active: warnings.length - dismissedCount, dismissed: dismissedCount }
  const topSpeedKmh = boardTopSpeedKmh(editingBoard)

  return (
    <KeyboardAvoidingView
      style={[styles.flex, { backgroundColor: neutral.bg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <SafeAreaView style={styles.container} edges={[]}>
        <PageScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <EditBoardSettings
            name={form.name}
            railId={editingBoard.personalization?.railId}
            railColorId={editingBoard.personalization?.railColorId}
            nameSaving={form.nameSaving}
            nameError={form.nameError}
            onSaveName={form.saveName}
            odometerMeters={editingBoard.lastOdometer?.meters ?? null}
            odometerLive={odometerLive}
            bleStatus={bleStatus}
            link={editingBoard.link}
            linkSaving={form.linkSaving}
            linkError={form.linkError}
            batterySummary={form.batterySummary}
            topSpeedRow={
              <BoardTopSpeedRow
                value={topSpeedKmh}
                onChange={(kmh) => {
                  void updateBoard({ ...editingBoard, topSpeedKmh: kmh })
                }}
              />
            }
            alertSummaries={alertSummaries}
            alertsAnchorRef={alertsAnchorRef}
            onOpenAlertMetric={setEditingAlertMetric}
            warningCounts={warningCounts}
            warningsAnchorRef={warningsAnchorRef}
            onOpenWarnings={() => setWarningsOpen(true)}
            faultCount={faults.length}
            faultsAnchorRef={faultsAnchorRef}
            onOpenFaults={() => setFaultsOpen(true)}
            onOpenConfig={() => router.push({ pathname: routes.boardConfig, params: { boardId } })}
            onOpenBattery={() => setBatterySheetOpen(true)}
            batteryAnchorRef={batteryAnchorRef}
            appearanceAnchorRef={appearanceAnchorRef}
            onOpenAppearance={() => setAppearanceOpen(true)}
            onLink={handleLink}
            onRelink={handleRelink}
            onUnlink={form.unlink}
            onRemove={() => showRemoveConfirm(true)}
          />
        </PageScrollView>
      </SafeAreaView>

      <EdgeDrawer
        visible={warningsOpen}
        triggerRef={warningsAnchorRef}
        title="Warnings"
        icon={EngineIcon}
        iconColor={theme.status.caution.color}
        onClose={() => setWarningsOpen(false)}
      >
        <BoardWarningsSheet boardId={editingBoard.id} warnings={warnings} />
      </EdgeDrawer>

      <EdgeDrawer
        visible={faultsOpen}
        triggerRef={faultsAnchorRef}
        title="VESC faults"
        icon={WarningDiamondIcon}
        iconColor={theme.status.caution.color}
        onClose={() => setFaultsOpen(false)}
      >
        <VescFaultsSheet key={editingBoard.id} boardId={editingBoard.id} faults={faults} />
      </EdgeDrawer>

      <EdgeDrawer
        visible={editingAlertMetric !== null}
        triggerRef={alertsAnchorRef}
        title={editingAlertMetric ? `${ALERT_METRIC_META[editingAlertMetric].name} alerts` : ''}
        icon={editingAlertMetric ? ALERT_METRIC_META[editingAlertMetric].icon : undefined}
        iconColor={theme.palette.amber.color}
        onClose={() => setEditingAlertMetric(null)}
      >
        {editingAlertMetric ? (
          <MetricAlerts
            controller={alertController}
            unit={ALERT_PRESET_METRIC_UNITS[editingAlertMetric]}
          />
        ) : null}
      </EdgeDrawer>

      {batterySheetOpen && (
        <BatteryPickerSheet
          triggerRef={batteryAnchorRef}
          current={editingBoard.batteryConfig ?? null}
          onSubmit={form.saveBattery}
          onClose={() => setBatterySheetOpen(false)}
          testIDPrefix="edit-board-battery"
        />
      )}
      <BoardAppearanceEditorSheet
        visible={appearanceOpen}
        triggerRef={appearanceAnchorRef}
        railId={editingBoard.personalization?.railId}
        railColorId={editingBoard.personalization?.railColorId}
        onClose={() => setAppearanceOpen(false)}
        onSave={async (railId, railColorId) => {
          const current = useBoardStore.getState().boards.find((board) => board.id === boardId)
          if (!current) return
          await updateBoard({
            ...current,
            personalization: { ...current.personalization, railId, railColorId },
          })
        }}
      />
      <ConfirmModal
        visible={removeConfirmVisible}
        title="Remove board"
        message={`Remove "${editingBoard.name}"? This cannot be undone.`}
        confirmLabel="Remove"
        destructive
        loading={removal.pending}
        error={removal.error}
        onConfirm={handleRemoveBoard}
        onCancel={() => showRemoveConfirm(false)}
      />
    </KeyboardAvoidingView>
  )
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 8,
  },
})
