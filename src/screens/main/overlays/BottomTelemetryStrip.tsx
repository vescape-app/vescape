import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from 'react-native'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { GestureDetector, type GestureType } from 'react-native-gesture-handler'
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'

import { BAR_H, BAR_H_COMPACT } from '@/components/charts/LinearGaugeBar'
import { BatteryIndicator } from '@/modules/board/components/BatteryIndicator'
import { RimTempArc } from '@/modules/board/components/RimTempArc'
import { interaction, theme } from '@/constants/theme'
import { HUD_ARC_EDGE_INSET, telemetry } from '@/modules/board/constants/telemetry'
import { routes } from '@/navigation/routes'
import { useRenderRateWarning } from '@/hooks/useRenderRateWarning'
import { useBleStore } from '@/modules/board/store/bleStore'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { liveTelemetryRuntime } from '@/modules/board/lib/liveTelemetryRuntime'
import { useFootpadThreshold, usePosiSensor } from '@/modules/board/store/boardConfigValuesStore'
import { BoardAttitudeIndicator } from '@/modules/board/components/BoardAttitudeIndicator'
import { FootpadIndicator } from '@/modules/board/components/FootpadIndicator'
import { useTelemetryPanelFadeStyle } from '@/screens/main/overlays/TelemetryPanel'

const ARC_RADIUS = 72
const ARC_RADIUS_COMPACT = 60
const AUX_HEIGHT = 16
const STRIP_BOTTOM_PADDING = 10
const STRIP_TOP_PADDING = 4
export const STRIP_CONTENT_HEIGHT =
  STRIP_TOP_PADDING + ARC_RADIUS + AUX_HEIGHT + STRIP_BOTTOM_PADDING
export const STRIP_CONTENT_HEIGHT_COMPACT =
  STRIP_TOP_PADDING + ARC_RADIUS_COMPACT + AUX_HEIGHT + STRIP_BOTTOM_PADDING
const SMALL_SCREEN_HEIGHT = 700
const SIDE_ICON_HIT_SLOP = { top: 12, bottom: 12 }
const INSET_SHARE = Platform.OS === 'ios' ? 0.35 : 0.5

const ATTITUDE_EASING = Easing.out(Easing.quad)

function useSmoothedAttitudeAngle(
  angle: SharedValue<number | null>,
  pullRateHz: SharedValue<number | null>,
  connected: boolean,
) {
  const displayed = useSharedValue<number | null>(null)
  useAnimatedReaction(
    () => (connected ? angle.value : null),
    (next, previous) => {
      if (next === previous) return
      if (next == null || previous == null) {
        displayed.set(next)
        return
      }
      const current = displayed.get() ?? next
      const delta = ((((next - current) % 360) + 540) % 360) - 180
      const hz = pullRateHz.get()
      displayed.set(
        hz != null && hz > 0
          ? withTiming(current + delta, { duration: 1000 / hz, easing: ATTITUDE_EASING })
          : next,
      )
    },
  )
  return displayed
}

export function isSmallScreen(height: number): boolean {
  return height < SMALL_SCREEN_HEIGHT
}

export function stripBottomSpacing(insetBottom: number, screenHeight: number): number {
  return Math.max(insetBottom * INSET_SHARE, isSmallScreen(screenHeight) ? 4 : 8)
}

export function useAboveStripBottom(): number {
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const contentHeight = isSmallScreen(height) ? STRIP_CONTENT_HEIGHT_COMPACT : STRIP_CONTENT_HEIGHT
  return contentHeight + stripBottomSpacing(insets.bottom, height) + 8
}

interface BottomTelemetryStripProps {
  revealProgress?: SharedValue<number>
  panelProgress: SharedValue<number>
  panelActive: boolean
  openGesture: GestureType
  onOpenPanel: () => void
}

export function BottomTelemetryStrip({
  revealProgress,
  panelProgress,
  panelActive,
  openGesture,
  onOpenPanel,
}: BottomTelemetryStripProps) {
  useRenderRateWarning('BottomTelemetryStrip')
  const insets = useSafeAreaInsets()
  const { height } = useWindowDimensions()
  const bleStatus = useBleStore((s) => s.status)
  const imuConnected = bleStatus === 'connected'
  const personalization = useBoardStore(
    (s) => s.boards.find((board) => board.id === s.activeBoardId)?.personalization,
  )
  const tick = liveTelemetryRuntime.values

  const pitch = useSmoothedAttitudeAngle(tick.pitch, tick.pullRateHz, imuConnected)
  const roll = useSmoothedAttitudeAngle(tick.roll, tick.pullRateHz, imuConnected)

  const revealStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: revealProgress ? 74 * revealProgress.value : 0 }],
  }))
  const panelFadeStyle = useTelemetryPanelFadeStyle(panelProgress)

  const footpad1Threshold = useFootpadThreshold(0)
  const footpad2Threshold = useFootpadThreshold(1)
  const posiSensor = usePosiSensor()
  const compact = isSmallScreen(height)
  const radius = compact ? ARC_RADIUS_COMPACT : ARC_RADIUS
  const barHeight = compact ? BAR_H_COMPACT : BAR_H

  return (
    <Animated.View
      style={[
        styles.wrap,
        { paddingBottom: stripBottomSpacing(insets.bottom, height) },
        panelFadeStyle,
      ]}
      pointerEvents={panelActive ? 'none' : 'box-none'}
    >
      <GestureDetector gesture={openGesture}>
        <Animated.View style={[styles.rim, revealStyle]}>
          <RimTempArc
            side="left"
            label="Motor"
            metric={telemetry.motorTemp}
            value={tick.motorTemp}
            radius={radius}
            onPress={() => router.push(routes.controlMotorTemp)}
            testID="telemetry-motor-temp-cell"
          />
          <View style={styles.center}>
            <View style={[styles.upperRow, { height: radius - barHeight }]}>
              <Pressable
                style={({ pressed }) => [styles.sideIcon, pressed && styles.cellPressed]}
                hitSlop={SIDE_ICON_HIT_SLOP}
                android_ripple={interaction.rippleBorderless}
                onPress={() => router.push(routes.controlImu)}
                accessibilityRole="button"
                accessibilityLabel="Board pitch and roll"
                testID="telemetry-attitude-cell"
              >
                <BoardAttitudeIndicator
                  pitch={pitch}
                  roll={roll}
                  connected={imuConnected}
                  railId={personalization?.railId}
                  railColorId={personalization?.railColorId}
                  testID="telemetry-attitude-indicator"
                />
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.handleHit, pressed && styles.cellPressed]}
                hitSlop={SIDE_ICON_HIT_SLOP}
                onPress={onOpenPanel}
                accessibilityRole="button"
                accessibilityLabel="Open live telemetry"
                testID="telemetry-panel-handle"
              >
                <View style={styles.handle} />
              </Pressable>
              <Pressable
                style={({ pressed }) => [styles.sideIcon, pressed && styles.cellPressed]}
                hitSlop={SIDE_ICON_HIT_SLOP}
                android_ripple={interaction.rippleBorderless}
                onPress={() => router.push(routes.controlFootpad)}
              >
                <FootpadIndicator
                  adc1={tick.adc1}
                  adc2={tick.adc2}
                  posi={posiSensor}
                  threshold1={footpad1Threshold}
                  threshold2={footpad2Threshold}
                  testID="telemetry-footpad-indicator"
                />
              </Pressable>
            </View>
            <BatteryIndicator transparent compact={compact} containerStyle={styles.battery} />
          </View>
          <RimTempArc
            side="right"
            label="Ctrl"
            metric={telemetry.controllerTemp}
            value={tick.controllerTemp}
            radius={radius}
            onPress={() => router.push(routes.controlControllerTemp)}
            testID="telemetry-controller-temp-cell"
          />
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
  },
  rim: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingTop: STRIP_TOP_PADDING,
    paddingBottom: STRIP_BOTTOM_PADDING,
    paddingHorizontal: HUD_ARC_EDGE_INSET,
  },
  center: {
    flex: 1,
    marginHorizontal: 8,
  },
  upperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  battery: {
    paddingTop: 0,
    paddingBottom: 0,
    paddingHorizontal: 0,
    marginHorizontal: 0,
    marginBottom: 0,
  },
  handleHit: {
    flex: 1,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: theme.neutral.border,
  },
  sideIcon: {
    width: 56,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellPressed: {
    opacity: interaction.pressedOpacity,
  },
})
