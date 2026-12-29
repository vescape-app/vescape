import * as Haptics from 'expo-haptics'
import { PushPinIcon, SlidersHorizontalIcon } from 'phosphor-react-native'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'

import { IconButton } from '@/components/base/IconButton'
import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { theme } from '@/constants/theme'
import { FLOATING_STATUS_PILL_HEIGHT } from '@/components/controls/FloatingBar'
import { FloatingBar } from '@/modules/board/components/FloatingBar'
import type { Board } from '@/modules/board/store/boardStore'
import type { HistorySession } from '@/modules/history/store/historyStore'
import type { MainMapHandle } from '@/screens/main/map/MainMap'
import { MapRevealGesture } from '@/screens/main/map/MapRevealGesture'
import {
  OffscreenMapIndicator,
  type OffscreenMapIndicatorState,
} from '@/screens/main/map/offscreenMapIndicators'
import type { MainViewState } from '@/screens/main/mainViewState'
import {
  BottomTelemetryStrip,
  useAboveStripBottom,
} from '@/screens/main/overlays/BottomTelemetryStrip'
import { LiveHud } from '@/screens/main/overlays/LiveHud'
import {
  TelemetryPanel,
  useTelemetryPanelFadeStyle,
  type TelemetryPanelState,
} from '@/screens/main/overlays/TelemetryPanel'
import { TopBar } from '@/screens/main/overlays/TopBar'
import { BoardButton } from '@/screens/main/overlays/BoardButton'
import { BoardDrawer } from '@/screens/main/overlays/BoardDrawer'
import { HistoryButton } from '@/screens/main/overlays/HistoryButton'
import { HistoryDrawer } from '@/screens/main/overlays/HistoryDrawer'
import { DASHBOARD_CONTROL_WIDTH } from '@/screens/main/overlays/dashboardControlLayout'
import type { MapSelection } from '@/modules/map/lib/mapSelection'

const CONTROL_STRIP_OVERLAP = 3
const STATUS_PILL_OFFSET = (DASHBOARD_CONTROL_WIDTH - FLOATING_STATUS_PILL_HEIGHT) / 2
const TELEMETRY_FADE_TIMING = { duration: 260 } as const

interface TelemetryOverlayProps {
  mode: MainViewState
  mapRef: RefObject<MainMapHandle | null>
  revealProgress: SharedValue<number>
  dragOpacity: SharedValue<number>
  telemetryPanel: TelemetryPanelState
  onBoardTopChange: (top: number) => void
  pinnedPanelTopLimit: number
  boards: Board[]
  activeBoardId: string | null
  activeBoard: Board | undefined
  bleStatus: string
  offscreenMapIndicators: OffscreenMapIndicatorState[]
  onSelectBoard: (id: string) => void
  onAddBoard: () => void
  onStopScan: () => void
  onRetryConnect: () => void
  onEnterMapFocus: () => void
  onCancelMapFocus: () => void
  onEnterLegalLimits: () => void
  onOpenHistoryRide: (session: HistorySession) => void
  onOpenHistoryFavorite: (favoriteId: string, session: HistorySession) => void
  onOffscreenIndicatorPress: (indicator: OffscreenMapIndicatorState) => void
  activeNavigationTarget: MapSelection | null
  onCancelNavigation: () => void
}

export function TelemetryOverlay({
  mode,
  mapRef,
  revealProgress,
  dragOpacity,
  telemetryPanel,
  onBoardTopChange,
  pinnedPanelTopLimit,
  boards,
  activeBoardId,
  activeBoard,
  bleStatus,
  offscreenMapIndicators,
  onSelectBoard,
  onAddBoard,
  onStopScan,
  onRetryConnect,
  onEnterMapFocus,
  onCancelMapFocus,
  onEnterLegalLimits,
  onOpenHistoryRide,
  onOpenHistoryFavorite,
  onOffscreenIndicatorPress,
  activeNavigationTarget,
  onCancelNavigation,
}: TelemetryOverlayProps) {
  const [revealGestureActive, setRevealGestureActive] = useState(false)
  const [boardControlActive, setBoardControlActive] = useState(false)
  const [tuneDrawerOpen, setTuneDrawerOpen] = useState(false)
  const [boardPinEditMode, setBoardPinEditMode] = useState(false)
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false)
  const historyButtonRef = useRef<View>(null)
  const revealCommittedRef = useRef(false)
  const tuneButtonRef = useRef<View>(null)
  const telemetryReturnOpacity = useDerivedValue(() =>
    withTiming(mode === 'telemetry' ? 1 : 0, TELEMETRY_FADE_TIMING),
  )

  const { height: windowHeight } = useWindowDimensions()
  const buttonBottom = useAboveStripBottom() - CONTROL_STRIP_OVERLAP
  const pinnedPanelMaxHeight = Math.max(
    0,
    windowHeight - pinnedPanelTopLimit - buttonBottom - DASHBOARD_CONTROL_WIDTH,
  )
  const interactive = mode === 'telemetry' && !revealGestureActive

  const closeBoardDrawer = useCallback(() => {
    setTuneDrawerOpen(false)
    setBoardPinEditMode(false)
  }, [])

  const panelFadeStyle = useTelemetryPanelFadeStyle(telemetryPanel.progress)
  const interfaceFadeStyle = useAnimatedStyle(() => ({
    opacity: (1 - dragOpacity.value) * telemetryReturnOpacity.value,
  }))

  const handleRevealPanStart = useCallback(() => {
    mapRef.current?.beginPreviewPan()
  }, [mapRef])

  const handleRevealPan = useCallback(
    (totalX: number, totalY: number, progress: number) => {
      mapRef.current?.previewPanBy(totalX, totalY, progress)
    },
    [mapRef],
  )

  const handleRevealZoomStart = useCallback(() => {
    mapRef.current?.beginPreviewZoom()
  }, [mapRef])

  const handleRevealZoom = useCallback(
    (scale: number) => {
      mapRef.current?.previewZoomBy(scale)
    },
    [mapRef],
  )

  const handleRevealZoomEnd = useCallback(() => {
    mapRef.current?.endPreviewZoom()
  }, [mapRef])

  const handleReveal = useCallback(() => {
    if (Platform.OS === 'ios') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    } else if (Platform.OS === 'android') {
      void Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Confirm)
    }
    revealCommittedRef.current = true
    setRevealGestureActive(true)
    onEnterMapFocus()
  }, [onEnterMapFocus])

  const handleRevealCancel = useCallback(() => {
    if (!revealCommittedRef.current) return
    revealCommittedRef.current = false
    mapRef.current?.restorePreviewPan()
    onCancelMapFocus()
  }, [mapRef, onCancelMapFocus])

  const handleRevealFinish = useCallback(
    (revealed: boolean) => {
      const actuallyRevealed = revealed || revealCommittedRef.current || mode === 'map'
      if (!actuallyRevealed) {
        mapRef.current?.restorePreviewPan()
      } else {
        mapRef.current?.endPreviewPan()
      }
      revealCommittedRef.current = false
      setRevealGestureActive(false)
    },
    [mapRef, mode],
  )

  useEffect(() => {
    if (mode === 'telemetry') revealCommittedRef.current = false
  }, [mode])

  return (
    <>
      <MapRevealGesture
        enabled={mode === 'telemetry' || revealGestureActive}
        paused={telemetryPanel.active || boardControlActive}
        progress={revealProgress}
        dragOpacity={dragOpacity}
        onPanStart={handleRevealPanStart}
        onPan={handleRevealPan}
        onZoomStart={handleRevealZoomStart}
        onZoom={handleRevealZoom}
        onZoomEnd={handleRevealZoomEnd}
        onReveal={handleReveal}
        onRevealCancel={handleRevealCancel}
        onFinish={handleRevealFinish}
      >
        <Animated.View
          pointerEvents={interactive ? 'box-none' : 'none'}
          style={[styles.telemetryInterface, interfaceFadeStyle]}
        >
          <LiveHud revealProgress={revealProgress} />
          <TopBar
            boards={boards}
            activeBoardId={activeBoardId}
            activeBoard={activeBoard}
            bleStatus={bleStatus}
            onSelectBoard={onSelectBoard}
            onAddBoard={onAddBoard}
            onDisconnect={onStopScan}
            onConnect={onRetryConnect}
            activeNavigationTarget={activeNavigationTarget}
            onNavigationPress={onEnterMapFocus}
            onCancelNavigation={onCancelNavigation}
          />
          <Animated.View
            pointerEvents={telemetryPanel.active ? 'none' : 'box-none'}
            style={[styles.floatingControls, panelFadeStyle]}
          >
            <FloatingBar
              bleStatus={bleStatus}
              activeBoard={activeBoard}
              onStopScan={onStopScan}
              onRetryConnect={onRetryConnect}
              bottomOffset={buttonBottom + STATUS_PILL_OFFSET}
            />
            <View
              ref={historyButtonRef}
              collapsable={false}
              style={[styles.historyButton, { bottom: buttonBottom }]}
            >
              <HistoryButton bleStatus={bleStatus} onPress={() => setHistoryDrawerOpen(true)} />
            </View>
            <HistoryDrawer
              bleStatus={bleStatus}
              visible={historyDrawerOpen}
              triggerRef={historyButtonRef}
              onClose={() => setHistoryDrawerOpen(false)}
              onOpenRide={onOpenHistoryRide}
              onOpenFavorite={onOpenHistoryFavorite}
            />
            <View
              ref={tuneButtonRef}
              collapsable={false}
              onLayout={(event) => onBoardTopChange(event.nativeEvent.layout.y)}
              style={[styles.tuneButton, { bottom: buttonBottom }]}
            >
              <BoardButton
                maxHeight={pinnedPanelMaxHeight}
                onPress={() => setTuneDrawerOpen(true)}
                onControlGestureChange={setBoardControlActive}
              />
            </View>
            <EdgeDrawer
              visible={tuneDrawerOpen}
              triggerRef={tuneButtonRef}
              title="Board"
              icon={SlidersHorizontalIcon}
              headerRight={
                <IconButton
                  testID="board-pin-edit-toggle"
                  icon={PushPinIcon}
                  size="sm"
                  accent={boardPinEditMode ? theme.palette.sky.color : undefined}
                  accessibilityLabel={boardPinEditMode ? 'Done pinning controls' : 'Pin controls'}
                  onPress={() => setBoardPinEditMode((current) => !current)}
                />
              }
              onClose={closeBoardDrawer}
            >
              <BoardDrawer
                pinEditMode={boardPinEditMode}
                onNavigate={closeBoardDrawer}
                onOpenLegalLimits={() => {
                  closeBoardDrawer()
                  onEnterLegalLimits()
                }}
              />
            </EdgeDrawer>
          </Animated.View>
        </Animated.View>
      </MapRevealGesture>

      <Animated.View
        pointerEvents={interactive ? 'box-none' : 'none'}
        style={[styles.stripLayer, interfaceFadeStyle]}
      >
        <BottomTelemetryStrip
          revealProgress={revealProgress}
          panelProgress={telemetryPanel.progress}
          panelActive={telemetryPanel.active}
          openGesture={telemetryPanel.openGesture}
          onOpenPanel={telemetryPanel.open}
        />
      </Animated.View>

      <TelemetryPanel panel={telemetryPanel} />

      <View pointerEvents={interactive ? 'box-none' : 'none'} style={styles.offscreenIndicators}>
        {mode === 'telemetry'
          ? offscreenMapIndicators.map((indicator) => (
              <OffscreenMapIndicator
                key={indicator.id}
                indicator={indicator}
                onPress={() => onOffscreenIndicatorPress(indicator)}
              />
            ))
          : null}
      </View>
    </>
  )
}

const styles = StyleSheet.create({
  telemetryInterface: {
    ...StyleSheet.absoluteFill,
    zIndex: 6,
  },
  stripLayer: {
    ...StyleSheet.absoluteFill,
    zIndex: 7,
  },
  floatingControls: {
    ...StyleSheet.absoluteFill,
    zIndex: 20,
  },
  offscreenIndicators: {
    ...StyleSheet.absoluteFill,
    zIndex: 40,
  },
  historyButton: {
    position: 'absolute',
    left: 12,
    zIndex: 20,
  },
  tuneButton: {
    position: 'absolute',
    right: 12,
    zIndex: 20,
  },
})
