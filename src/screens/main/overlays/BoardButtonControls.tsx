import * as Haptics from 'expo-haptics'
import { CaretDownIcon, CaretUpIcon, SirenIcon } from 'phosphor-react-native'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import { scheduleOnRN } from 'react-native-worklets'

import { IconButtonExtensionStat } from '@/components/controls/IconButtonExtension'
import { Switch } from '@/components/controls/Switch'
import { useInsetControlHighlight } from '@/components/controls/useInsetControlHighlight'
import { interaction, theme } from '@/constants/theme'
import { formatSpeedValue, speedUnit } from '@/helpers/units'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useBoardMoveControl } from '@/modules/board/hooks/useBoardMoveControl'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { legalPolicyFromReference } from '@/modules/legal/lib/legalMode'
import { useLegalModeStore } from '@/modules/legal/store/legalModeStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import { DASHBOARD_CONTROL_WIDTH, DASHBOARD_EXTENSION_HEIGHT } from './dashboardControlLayout'

export function PinnedMoveControl({
  onGestureActiveChange,
}: {
  onGestureActiveChange: (active: boolean) => void
}) {
  const { canCommand, moveForward, moveBackward, stopMove } = useBoardMoveControl()

  return (
    <View testID="pinned-move-control" style={styles.stack}>
      <CompactMoveHoldButton
        testID="pinned-move-forward"
        icon={CaretUpIcon}
        label="Move board forward"
        disabled={!canCommand}
        onHoldStart={moveForward}
        onHoldStop={stopMove}
        onGestureActiveChange={onGestureActiveChange}
      />
      <CompactMoveHoldButton
        testID="pinned-move-backward"
        icon={CaretDownIcon}
        label="Move board backward"
        disabled={!canCommand}
        onHoldStart={moveBackward}
        onHoldStop={stopMove}
        onGestureActiveChange={onGestureActiveChange}
      />
    </View>
  )
}

function CompactMoveHoldButton({
  testID,
  icon: IconComponent,
  label,
  disabled,
  onHoldStart,
  onHoldStop,
  onGestureActiveChange,
}: {
  testID: string
  icon: typeof CaretUpIcon
  label: string
  disabled: boolean
  onHoldStart: () => void
  onHoldStop: () => void
  onGestureActiveChange: (active: boolean) => void
}) {
  const [pressed, setPressed] = useState(false)
  const holdingRef = useRef(false)
  const highlight = useInsetControlHighlight(theme.palette.cyan.color)
  const disabledRef = useRef(disabled)
  const startRef = useRef(onHoldStart)
  const stopRef = useRef(onHoldStop)
  useLayoutEffect(() => {
    disabledRef.current = disabled
    startRef.current = onHoldStart
    stopRef.current = onHoldStop
  }, [disabled, onHoldStart, onHoldStop])

  const endHold = useCallback(() => {
    if (holdingRef.current) {
      holdingRef.current = false
      setPressed(false)
      onGestureActiveChange(false)
      stopRef.current()
    }
  }, [onGestureActiveChange])

  useEffect(() => {
    if (disabled) endHold()
  }, [disabled, endHold])

  const startHold = useCallback(() => {
    if (disabledRef.current || holdingRef.current) return
    holdingRef.current = true
    setPressed(true)
    onGestureActiveChange(true)
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    startRef.current()
  }, [onGestureActiveChange])

  const holdGesture = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!disabled)
        .manualActivation(true)
        .onTouchesDown((_, manager) => {
          'worklet'
          manager.activate()
        })
        .onStart(() => {
          'worklet'
          scheduleOnRN(startHold)
        })
        .onFinalize(() => {
          'worklet'
          scheduleOnRN(endHold)
        }),
    [disabled, endHold, startHold],
  )

  return (
    <GestureDetector gesture={holdGesture}>
      <View
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        style={[styles.moveCell, disabled && styles.disabled]}
      >
        {pressed && !disabled && <View pointerEvents="none" style={highlight} />}
        <IconComponent
          size={20}
          color={theme.palette.cyan.color}
          weight={pressed ? 'fill' : 'bold'}
        />
      </View>
    </GestureDetector>
  )
}

export function PinnedLegalControl() {
  const activeBoardId = useBoardStore((state) => state.activeBoardId)
  const legalModeEnabled = useBoardStore(
    (state) =>
      state.boards.find((board) => board.id === state.activeBoardId)?.legalMode?.enabled ?? false,
  )
  const legalPolicyReference = useSettingsStore((state) => state.legalPolicy)
  const setLegalModeEnabled = useLegalModeStore((state) => state.setEnabled)
  const { distanceUnit } = useUserPreferences()
  const legalPolicy = useMemo(
    () => legalPolicyFromReference(legalPolicyReference),
    [legalPolicyReference],
  )

  const speedText =
    legalPolicy?.referenceSpeedKmh != null
      ? formatSpeedValue(legalPolicy.referenceSpeedKmh, distanceUnit, distanceUnit === 'mi' ? 1 : 0)
      : '--'
  const unitText = legalPolicy?.referenceSpeedKmh != null ? speedUnit(distanceUnit) : undefined
  const disabled = activeBoardId == null

  const handleToggle = useCallback(() => {
    if (!activeBoardId) return
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
    // intentional-suppression: legal mode error is surfaced by native/store state
    void setLegalModeEnabled(activeBoardId, !legalModeEnabled).catch(() => undefined)
  }, [activeBoardId, legalModeEnabled, setLegalModeEnabled])

  return (
    <Pressable
      testID="pinned-legal-control"
      accessibilityRole="switch"
      accessibilityLabel="Legal Mode"
      accessibilityState={{ checked: legalModeEnabled, disabled }}
      disabled={disabled}
      onPress={handleToggle}
      style={({ pressed }) => [
        styles.legalBlock,
        disabled && styles.disabled,
        pressed && !disabled && { opacity: interaction.pressedOpacity },
      ]}
    >
      <SirenIcon
        size={18}
        color={legalModeEnabled ? theme.status.error.color : theme.control.textMuted}
        weight={legalModeEnabled ? 'fill' : 'regular'}
      />
      <IconButtonExtensionStat
        value={speedText}
        unit={unitText}
        color={legalModeEnabled ? theme.status.error.color : undefined}
      />
      <View pointerEvents="none" style={styles.compactSwitchWrap}>
        <View style={styles.compactSwitchScale}>
          <Switch
            value={legalModeEnabled}
            onValueChange={handleToggle}
            disabled={disabled}
            accent={theme.status.error.color}
          />
        </View>
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  stack: {
    alignSelf: 'stretch',
    alignItems: 'center',
  },
  moveCell: {
    width: DASHBOARD_CONTROL_WIDTH,
    height: DASHBOARD_CONTROL_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.35,
  },
  legalBlock: {
    alignSelf: 'stretch',
    alignItems: 'center',
    height: DASHBOARD_EXTENSION_HEIGHT,
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 2,
  },
  compactSwitchWrap: {
    width: 40,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compactSwitchScale: {
    transform: [{ scale: 0.68 }],
  },
})
