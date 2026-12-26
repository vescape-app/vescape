import { forwardRef, type RefObject } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import {
  EngineIcon,
  PowerIcon,
  RecordIcon,
  WarningDiamondIcon,
  type Icon,
} from 'phosphor-react-native'
import type { BoardWarningSeverity } from 'vescape-core'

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
          <BoardPillButton
            icon={PowerIcon}
            onPress={onDisconnect}
            label="Disconnect board"
            testID="board-disconnect-button"
            color={theme.status.error.color}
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
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.7 },
})
