import { forwardRef, useEffect, useRef, useState, type RefObject } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'
import * as Haptics from 'expo-haptics'
import {
  EngineIcon,
  PowerIcon,
  RecordIcon,
  WarningDiamondIcon,
  type Icon,
} from 'phosphor-react-native'
import { cancelAnimation, Easing, useSharedValue, withTiming } from 'react-native-reanimated'
import type { BoardWarningSeverity } from 'vescape-core'

import { ProgressRing } from '@/components/base/ProgressRing'
import { Text } from '@/components/base/Text'
import { useAccentColor } from '@/components/controls/accent'
import { SurfaceProvider, useSurfaceColors } from '@/components/controls/surface'
import { severityStatus } from '@/modules/board/constants/boardWarnings'
import { theme, type ThemeColor } from '@/constants/theme'

interface PillAction {
  onPress: () => void
  ref?: RefObject<View | null>
}

export interface BoardPillAccessory {
  icon: Icon
  label: string
  onPress: () => void
}

interface BoardPillProps {
  maxWidth: number
  name: string | null
  bleStatus: string
  onOpenSelector: () => void
  onDisconnect: () => void
  onPowerOff?: () => void
  poweringOff?: boolean
  onConnect?: () => void
  onStopRecording?: () => void
  warning?: PillAction & { severity: BoardWarningSeverity }
  fault?: PillAction
  accessory?: BoardPillAccessory
}

export function boardStatusDotColor(bleStatus: string | null | undefined): ThemeColor {
  return bleStatus === 'connected'
    ? theme.palette.green.color
    : bleStatus === 'error'
      ? theme.status.error.color
      : theme.control.textMuted
}

export const BoardPill = forwardRef<View, BoardPillProps>(function BoardPill(
  {
    maxWidth,
    name,
    bleStatus,
    onOpenSelector,
    onDisconnect,
    onPowerOff,
    poweringOff = false,
    onConnect,
    onStopRecording,
    warning,
    fault,
    accessory,
  },
  ref,
) {
  const canDisconnect =
    bleStatus === 'connected' ||
    bleStatus === 'stale' ||
    bleStatus === 'reconnecting' ||
    bleStatus === 'rescanning' ||
    bleStatus === 'waiting_for_telemetry'
  const surface = useSurfaceColors('control')
  const statusColor = useAccentColor(boardStatusDotColor(bleStatus), 'icon', 'control')

  return (
    <View ref={ref} collapsable={false} style={[styles.pill, { maxWidth }]}>
      <SurfaceProvider surface="control">
        {accessory && (
          <BoardPillButton
            icon={accessory.icon}
            onPress={accessory.onPress}
            label={accessory.label}
            testID="board-accessory-button"
            color={theme.status.success.color}
            dividerSide="after"
          />
        )}
        <Pressable
          style={({ pressed }) => [styles.boardButton, pressed && styles.pressed]}
          onPress={onOpenSelector}
          testID="board-selector-trigger"
          accessibilityRole="button"
          accessibilityLabel={`${name ?? 'No board'}, board selector`}
        >
          <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
          <Text style={[styles.boardText, { color: surface.text }]} numberOfLines={1}>
            {name ?? 'No board'}
          </Text>
        </Pressable>
        {canDisconnect ? (
          <BoardPillPowerButton
            onDisconnect={onDisconnect}
            onPowerOff={onPowerOff}
            poweringOff={poweringOff}
          />
        ) : onConnect ? (
          <BoardPillButton
            icon={PowerIcon}
            onPress={onConnect}
            label="Connect board"
            testID="board-connect-button"
            color={surface.textMuted}
          />
        ) : null}
        {onStopRecording && (
          <BoardPillButton
            icon={RecordIcon}
            onPress={onStopRecording}
            label="Debug recording active"
            testID="debug-recording-button"
            color={theme.status.warning.color}
          />
        )}
        {warning && (
          <BoardPillButton
            icon={EngineIcon}
            onPress={warning.onPress}
            anchorRef={warning.ref}
            label="Board warnings"
            testID="board-warnings-button"
            color={severityStatus(warning.severity).color}
          />
        )}
        {fault && (
          <BoardPillButton
            icon={WarningDiamondIcon}
            onPress={fault.onPress}
            anchorRef={fault.ref}
            label="VESC faults"
            testID="vesc-faults-button"
            color={theme.status.caution.color}
          />
        )}
      </SurfaceProvider>
    </View>
  )
})

const POWER_OFF_HOLD_GRACE_MS = 300
const POWER_OFF_HOLD_DURATION_MS = 1000
const POWER_OFF_RING_DIM = 30

function BoardPillPowerButton({
  onDisconnect,
  onPowerOff,
  poweringOff,
}: {
  onDisconnect: () => void
  onPowerOff?: () => void
  poweringOff: boolean
}) {
  const foreground = useAccentColor(theme.status.error.color, 'icon')
  const holdProgress = useSharedValue(0)
  const [holding, setHolding] = useState(false)
  const graceTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const completeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const swallowNextPress = useRef(false)

  const clearTimers = () => {
    if (graceTimer.current) {
      clearTimeout(graceTimer.current)
      graceTimer.current = null
    }
    if (completeTimer.current) {
      clearTimeout(completeTimer.current)
      completeTimer.current = null
    }
  }

  const activeHolding = holding && Boolean(onPowerOff) && !poweringOff

  useEffect(() => clearTimers, [])

  useEffect(() => {
    if (!onPowerOff || poweringOff) {
      clearTimers()
    }
  }, [onPowerOff, poweringOff])

  useEffect(() => {
    if (activeHolding) {
      holdProgress.set(
        withTiming(1, {
          duration: POWER_OFF_HOLD_DURATION_MS,
          easing: Easing.linear,
        }),
      )
    } else {
      cancelAnimation(holdProgress)
      holdProgress.set(0)
    }
  }, [activeHolding, holdProgress])

  const handlePressIn = () => {
    swallowNextPress.current = false
    if (!onPowerOff || poweringOff) return
    clearTimers()
    setHolding(false)
    graceTimer.current = setTimeout(() => {
      graceTimer.current = null
      swallowNextPress.current = true
      setHolding(true)
    }, POWER_OFF_HOLD_GRACE_MS)
    completeTimer.current = setTimeout(() => {
      completeTimer.current = null
      swallowNextPress.current = true
      clearTimers()
      setHolding(false)
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
      onPowerOff()
    }, POWER_OFF_HOLD_GRACE_MS + POWER_OFF_HOLD_DURATION_MS)
  }

  const handlePressOut = () => {
    clearTimers()
    setHolding(false)
  }

  const handlePress = () => {
    if (poweringOff) return
    if (swallowNextPress.current) {
      swallowNextPress.current = false
      return
    }
    onDisconnect()
  }

  return (
    <>
      <View style={styles.divider} />
      <View collapsable={false}>
        <Pressable
          style={({ pressed }) => [
            styles.button,
            poweringOff && styles.disabled,
            pressed && !poweringOff && styles.pressed,
          ]}
          disabled={poweringOff}
          onPress={handlePress}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          testID="board-disconnect-button"
          accessibilityRole="button"
          accessibilityLabel="Disconnect board"
          accessibilityHint={onPowerOff ? 'Hold to power off controller' : undefined}
          accessibilityActions={
            onPowerOff ? [{ name: 'powerOff', label: 'Power off controller' }] : undefined
          }
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'powerOff' && onPowerOff && !poweringOff) {
              onPowerOff()
            }
          }}
          accessibilityState={{ disabled: poweringOff, busy: poweringOff }}
        >
          {activeHolding ? (
            <View pointerEvents="none" style={styles.holdRing}>
              <ProgressRing size={POWER_OFF_RING_DIM} color={foreground} progress={holdProgress} />
            </View>
          ) : null}
          {poweringOff ? (
            <ActivityIndicator size="small" color={foreground} />
          ) : (
            <PowerIcon size={14} color={foreground} weight="bold" />
          )}
        </Pressable>
      </View>
    </>
  )
}

function BoardPillButton({
  icon: IconComponent,
  onPress,
  anchorRef,
  label,
  testID,
  color,
  dividerSide = 'before',
}: {
  icon: Icon
  onPress?: () => void
  anchorRef?: RefObject<View | null>
  label: string
  testID: string
  color?: ThemeColor
  dividerSide?: 'before' | 'after'
}) {
  const surface = useSurfaceColors()
  const accentColor = useAccentColor(color, 'icon')
  const foreground = onPress
    ? color !== undefined
      ? accentColor
      : surface.text
    : surface.textMuted
  const divider = <View style={styles.divider} />
  return (
    <>
      {dividerSide === 'before' && divider}
      <View ref={anchorRef} collapsable={false}>
        <Pressable
          style={({ pressed }) => [
            styles.button,
            !onPress && styles.disabled,
            pressed && styles.pressed,
          ]}
          disabled={!onPress}
          onPress={onPress}
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ disabled: !onPress }}
        >
          <IconComponent size={14} color={foreground} weight="bold" />
        </Pressable>
      </View>
      {dividerSide === 'after' && divider}
    </>
  )
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: theme.control.border,
    backgroundColor: theme.control.background,
    overflow: 'hidden',
  },
  boardButton: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 38,
    minWidth: 0,
    overflow: 'hidden',
  },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  boardText: {
    fontSize: 13,
    fontWeight: '800',
    maxWidth: 180,
    flexShrink: 1,
  },
  divider: {
    width: StyleSheet.hairlineWidth * 2,
    alignSelf: 'stretch',
    backgroundColor: theme.control.divider,
  },
  button: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  holdRing: {
    position: 'absolute',
    width: POWER_OFF_RING_DIM,
    height: POWER_OFF_RING_DIM,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
})
