import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AccessibilityInfo, Platform, useWindowDimensions, View } from 'react-native'
import {
  ArrowFatLinesUpIcon,
  ArrowsClockwiseIcon,
  DatabaseIcon,
  GearSixIcon,
  PowerIcon,
  type Icon,
} from 'phosphor-react-native'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Text } from '@/components/base/Text'
import { BoardSelectorSheet } from '@/modules/board/components/BoardSelectorSheet'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { useOverlay } from '@/components/overlays/useOverlay'
import { IconButton } from '@/components/base/IconButton'
import { SocialTrigger } from '@/screens/main/overlays/SocialTrigger'
import { SettingsSheet } from '@/screens/main/overlays/SettingsSheet'
import { ConnectedBoardPill } from '@/modules/board/components/ConnectedBoardPill'
import { BoardIssueDrawers } from '@/modules/board/components/BoardIssueDrawers'
import type { BoardPowerOffFeedback } from '@/modules/board/lib/boardPowerOffFeedback'
import { useAccentColor } from '@/components/controls/accent'
import { useSurfaceColors } from '@/components/controls/surface'
import { BoardSelectorAccessories } from '@/screens/main/overlays/BoardSelectorAccessories'
import { AccessoryIcon } from '@/modules/accessories/constants/accessoryIcon'
import {
  useAccessoryStore,
  useConnectedAccessories,
} from '@/modules/accessories/store/accessoryStore'
import { useBoardIssues } from '@/modules/board/hooks/useBoardIssues'
import { routes } from '@/navigation/routes'
import type { Board } from '@/modules/board/store/boardStore'
import { theme } from '@/constants/theme'
import { selectAvailableUpdate } from '@/modules/release/lib/availableUpdate'
import {
  settingsTriggerState,
  type SettingsTriggerTakeover,
} from '@/screens/main/overlays/settingsTrigger'
import { maintenanceProgress } from '@/modules/settings/lib/maintenance'
import { useMaintenanceStore } from '@/modules/settings/store/maintenanceStore'
import { useAppStatusStore } from '@/modules/release/store/appStatusStore'
import { useBackupSlot } from '@/modules/profile/hooks/useBackupSlot'
import type { MapSelection } from '@/modules/map/lib/mapSelection'
import { DASH } from '@/helpers/format'
import { useFormat } from '@/hooks/useFormat'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useMapStore } from '@/modules/map/store/mapStore'
import { useSelectedBoardRailColor } from '@/modules/ride-together/lib/selectedBoardRailColor'
import { ActiveNavigationTopBar } from '@/screens/main/overlays/ActiveNavigationTopBar'
import {
  getMapPointKindIcon,
  getPlaceCategoryIcon,
} from '@/modules/map-points/constants/mapPointIcons'
import { getPlaceIconMeta } from '@/modules/map/lib/placeIcons'

interface TopBarProps {
  boards: Board[]
  activeBoardId: string | null
  activeBoard: Board | undefined
  bleStatus: string
  onSelectBoard: (id: string) => void
  onAddBoard: () => void
  onDisconnect: () => void
  onConnect: () => void
  activeNavigationTarget: MapSelection | null
  onNavigationPress: () => void
  onCancelNavigation: () => void
}

const TAKEOVER_ICONS: Record<NonNullable<SettingsTriggerTakeover>, Icon> = {
  update: ArrowFatLinesUpIcon,
  backup: ArrowsClockwiseIcon,
  maintenance: DatabaseIcon,
}

export function TopBar({
  boards,
  activeBoardId,
  activeBoard,
  bleStatus,
  onSelectBoard,
  onAddBoard,
  onDisconnect,
  onConnect,
  activeNavigationTarget,
  onNavigationPress,
  onCancelNavigation,
}: TopBarProps) {
  const styles = useStyles()
  const { formatDistance } = useFormat()
  const insets = useSafeAreaInsets()
  const { width } = useWindowDimensions()
  const boardPillMaxWidth = width - 116
  const selector = useOverlay()
  const { open: openSelector, closeThen: closeSelectorThen } = selector
  const warningsDrawer = useOverlay()
  const faultsDrawer = useOverlay()
  const settingsDrawer = useOverlay()
  const [powerOffFeedback, setPowerOffFeedback] = useState<BoardPowerOffFeedback | null>(null)
  const powerOffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handlePowerOffFeedback = useCallback((feedback: BoardPowerOffFeedback) => {
    setPowerOffFeedback(feedback)
    if (Platform.OS === 'ios') {
      AccessibilityInfo.announceForAccessibility(feedback.message)
    }
    if (powerOffTimerRef.current) clearTimeout(powerOffTimerRef.current)
    powerOffTimerRef.current = setTimeout(() => {
      powerOffTimerRef.current = null
      setPowerOffFeedback(null)
    }, 3000)
  }, [])

  useEffect(
    () => () => {
      if (powerOffTimerRef.current) clearTimeout(powerOffTimerRef.current)
    },
    [],
  )
  const controlSurface = useSurfaceColors('control')
  const powerOffIconColor = useAccentColor(
    powerOffFeedback?.variant === 'error' ? theme.status.error.color : theme.status.success.color,
    'icon',
    'control',
  )
  const riderColor = useSelectedBoardRailColor() ?? theme.palette.green.color
  const routeProgress = useMapStore((s) => s.routeProgress)

  const issues = useBoardIssues(activeBoardId)
  const appStatus = useAppStatusStore((s) => s.status)
  const availableUpdate = selectAvailableUpdate(appStatus)
  const versionWarning =
    appStatus?.version.status === 'update-warning' || appStatus?.version.status === 'online-blocked'
  const backup = useBackupSlot()
  const maintenanceRunning = useMaintenanceStore((s) => maintenanceProgress(s.state) !== null)
  const maintenanceFraction = useMaintenanceStore((s) => {
    const fraction = maintenanceProgress(s.state)?.fraction
    return fraction == null ? null : Math.round(fraction * 100) / 100
  })
  const trigger = settingsTriggerState({
    versionWarning,
    updateAvailable: availableUpdate !== null,
    backup,
    maintenance: maintenanceRunning ? { progress: maintenanceFraction } : null,
  })
  const navigationTargetIcon =
    activeNavigationTarget?.type === 'mapPoint'
      ? getMapPointKindIcon(activeNavigationTarget.point.category)
      : activeNavigationTarget?.type === 'place'
        ? getPlaceCategoryIcon(activeNavigationTarget.category)
        : activeNavigationTarget?.type === 'savedPlace'
          ? getPlaceIconMeta(activeNavigationTarget.icon).icon
          : getMapPointKindIcon('direction')
  const navigationDistance =
    routeProgress && activeNavigationTarget ? formatDistance(routeProgress.remainingMeters) : DASH

  const hasAccessories = useAccessoryStore((s) => s.accessories.length > 0)
  const accessoriesSection = useMemo(
    () =>
      hasAccessories ? (
        <BoardSelectorAccessories
          onOpenAccessory={(accessoryId) =>
            closeSelectorThen(() =>
              router.push({ pathname: routes.accessory, params: { accessoryId } }),
            )
          }
        />
      ) : undefined,
    [closeSelectorThen, hasAccessories],
  )
  const connectedAccessories = useConnectedAccessories()
  const accessoryBadge = useMemo(() => {
    if (connectedAccessories.length === 0) return undefined
    const only = connectedAccessories.length === 1 ? connectedAccessories[0] : undefined
    return {
      icon: AccessoryIcon,
      label: only
        ? `${only.name}, connected accessory`
        : `${connectedAccessories.length} accessories connected`,
      onPress: () =>
        only
          ? router.push({ pathname: routes.accessory, params: { accessoryId: only.accessoryId } })
          : openSelector(),
    }
  }, [connectedAccessories, openSelector])

  return (
    <View style={[styles.wrap, { paddingTop: Math.max(insets.top, 8) }]} pointerEvents="box-none">
      <View style={styles.row}>
        <SocialTrigger />
        {activeNavigationTarget ? (
          <ActiveNavigationTopBar
            boardPill={
              <ConnectedBoardPill
                maxWidth={boardPillMaxWidth}
                accessory={accessoryBadge}
                activeBoard={activeBoard}
                bleStatus={bleStatus}
                issues={issues}
                onOpenWarnings={warningsDrawer.open}
                onOpenFaults={faultsDrawer.open}
                onOpenSelector={openSelector}
                onDisconnect={onDisconnect}
                onConnect={onConnect}
                onPowerOffFeedback={handlePowerOffFeedback}
              />
            }
            maxWidth={Math.min(boardPillMaxWidth, 240)}
            boardName={activeBoard?.name ?? 'No board'}
            connected={bleStatus === 'connected' || bleStatus === 'stale'}
            targetTitle={activeNavigationTarget.title}
            targetIcon={navigationTargetIcon}
            distanceLabel={navigationDistance}
            remainingDurationSeconds={routeProgress?.remainingDurationSeconds}
            riderColor={riderColor}
            onNavigationPress={onNavigationPress}
            onCancel={onCancelNavigation}
          />
        ) : (
          <ConnectedBoardPill
            maxWidth={boardPillMaxWidth}
            accessory={accessoryBadge}
            activeBoard={activeBoard}
            bleStatus={bleStatus}
            issues={issues}
            onOpenWarnings={warningsDrawer.open}
            onOpenFaults={faultsDrawer.open}
            onOpenSelector={openSelector}
            onDisconnect={onDisconnect}
            onConnect={onConnect}
            onPowerOffFeedback={handlePowerOffFeedback}
          />
        )}
        <View style={styles.iconRight}>
          <IconButton
            icon={GearSixIcon}
            takeover={
              trigger.takeover
                ? {
                    icon: TAKEOVER_ICONS[trigger.takeover],
                    accent: trigger.accent,
                    progress: trigger.progress,
                  }
                : null
            }
            onPress={settingsDrawer.open}
            onLongPress={() => router.push(routes.settingsComponents)}
            dot={trigger.dot}
            accessibilityLabel={trigger.accessibilityLabel}
            testID="settings-drawer-trigger"
          />
        </View>
      </View>
      {powerOffFeedback ? (
        <View pointerEvents="none" style={styles.feedbackWrap}>
          <View
            style={styles.feedbackPill}
            testID="board-power-off-feedback"
            accessibilityLiveRegion="polite"
          >
            <PowerIcon size={13} color={powerOffIconColor} weight="bold" />
            <Text variant="hint" weight="700" style={{ color: controlSurface.text }}>
              {powerOffFeedback.message}
            </Text>
          </View>
        </View>
      ) : null}
      <EdgeDrawer {...settingsDrawer.props} edge="top" backdropTestID="settings-drawer-backdrop">
        <SettingsSheet backup={backup} onNavigate={settingsDrawer.close} />
      </EdgeDrawer>

      <BoardSelectorSheet
        overlay={selector}
        boards={boards}
        accessories={accessoriesSection}
        activeBoardId={activeBoardId}
        activeBoardLive={bleStatus === 'connected' || bleStatus === 'stale'}
        warnings={
          issues.warningsEnabled && activeBoardId
            ? {
                count: issues.warningCount,
                severity: issues.severity,
                onPress: () => closeSelectorThen(warningsDrawer.open),
              }
            : undefined
        }
        faults={
          issues.faultsEnabled && activeBoardId
            ? {
                count: issues.faultCount,
                onPress: () => closeSelectorThen(faultsDrawer.open),
              }
            : undefined
        }
        onSelectBoard={(id) => {
          onSelectBoard(id)
          selector.close()
        }}
        onAddBoard={() => {
          selector.close()
          onAddBoard()
        }}
        onBoardConfig={(boardId) =>
          closeSelectorThen(() =>
            router.push({ pathname: routes.boardConfig, params: { boardId } }),
          )
        }
        onEditBoard={(boardId) =>
          closeSelectorThen(() => router.push({ pathname: routes.editBoard, params: { boardId } }))
        }
      />

      <BoardIssueDrawers
        issues={issues}
        activeBoardId={activeBoardId}
        warningsDrawer={warningsDrawer}
        faultsDrawer={faultsDrawer}
      />
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  wrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  iconRight: {
    position: 'absolute',
    top: 0,
    right: 10,
  },
  feedbackWrap: {
    alignItems: 'center',
    marginTop: 8,
  },
  feedbackPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.control.border,
    backgroundColor: t.control.background,
  },
}))
