import * as Haptics from 'expo-haptics'
import {
  CaretDownIcon,
  CaretUpIcon,
  HeadlightsIcon,
  LightbulbIcon,
  SirenIcon,
  type Icon,
} from 'phosphor-react-native'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import type { TuneProfile } from 'vescape-core'

import { IconButtonExtensionStat } from '@/components/controls/IconButtonExtension'
import { Switch } from '@/components/controls/Switch'
import { interaction, theme } from '@/constants/theme'
import { formatSpeedValue, speedUnit } from '@/helpers/units'
import { useResolvedAccentColors } from '@/hooks/useTheme'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { useBoardLights } from '@/modules/board/hooks/useBoardLights'
import { useBoardMoveControl } from '@/modules/board/hooks/useBoardMoveControl'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { legalPolicyFromReference } from '@/modules/legal/lib/legalMode'
import { useLegalModeStore } from '@/modules/legal/store/legalModeStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import {
  tuneProfileColorTheme,
  tuneProfileIconComponent,
} from '@/modules/tune/components/TuneProfileMetadataModal'

interface PinnedTuneControlProps {
  profiles: TuneProfile[]
  activeProfileId: string | null
  onSelectProfile: (profileId: string) => void
}

export function PinnedTuneControl({
  profiles,
  activeProfileId,
  onSelectProfile,
}: PinnedTuneControlProps) {
  return (
    <View style={styles.stack}>
      {profiles.map((profile) => {
        const IconComponent = tuneProfileIconComponent(profile.icon)
        const palette = tuneProfileColorTheme(profile.color)
        const active = profile.id === activeProfileId
        return (
          <Pressable
            key={profile.id}
            testID={`pinned-tune-${profile.id}`}
            accessibilityRole="button"
            accessibilityLabel={profile.name}
            accessibilityState={{ selected: active }}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
              onSelectProfile(profile.id)
            }}
            style={({ pressed }) => [
              styles.iconCell,
              active && {
                backgroundColor: palette.bg,
                borderColor: palette.border,
              },
              pressed && { opacity: interaction.pressedOpacity },
            ]}
          >
            <IconComponent size={18} color={palette.color} weight={active ? 'fill' : 'duotone'} />
          </Pressable>
        )
      })}
    </View>
  )
}

export function PinnedLightsControl({ enabled }: { enabled: boolean }) {
  const lights = useBoardLights()
  const accent = useResolvedAccentColors()

  return (
    <View style={styles.stack}>
      <CompactLightToggle
        testID="pinned-lights-main"
        icon={LightbulbIcon}
        label="Lights"
        value={lights.enabled}
        disabled={!enabled}
        activeBg={accent.amber.bg}
        activeBorder={accent.amber.border}
        onToggle={lights.setLights}
      />
      <CompactLightToggle
        testID="pinned-lights-headlight"
        icon={HeadlightsIcon}
        label="Headlight"
        value={lights.headlightsEnabled}
        disabled={!enabled}
        activeBg={accent.amber.bg}
        activeBorder={accent.amber.border}
        onToggle={lights.setHeadlights}
      />
    </View>
  )
}

function CompactLightToggle({
  testID,
  icon: IconComponent,
  label,
  value,
  disabled,
  activeBg,
  activeBorder,
  onToggle,
}: {
  testID: string
  icon: Icon
  label: string
  value: boolean | null
  disabled: boolean
  activeBg: string
  activeBorder: string
  onToggle: (next: boolean) => void
}) {
  const on = value ?? false
  const off = disabled || value == null

  return (
    <Pressable
      testID={testID}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled: off }}
      disabled={off}
      onPress={() => {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        onToggle(!on)
      }}
      style={({ pressed }) => [
        styles.iconCell,
        on && { backgroundColor: activeBg, borderColor: activeBorder },
        off && styles.disabled,
        pressed && !off && { opacity: interaction.pressedOpacity },
      ]}
    >
      <IconComponent
        size={18}
        color={on ? theme.light.accent : theme.control.textMuted}
        weight={on ? 'fill' : 'regular'}
      />
    </Pressable>
  )
}

export function PinnedMoveControl({
  onGestureActiveChange,
}: {
  onGestureActiveChange: (active: boolean) => void
}) {
  const { canCommand, moveForward, moveBackward, stopMove } = useBoardMoveControl()

  return (
    <View style={styles.stack}>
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
  const accent = useResolvedAccentColors()
  const disabledRef = useRef(disabled)
  disabledRef.current = disabled
  const startRef = useRef(onHoldStart)
  startRef.current = onHoldStart
  const stopRef = useRef(onHoldStop)
  stopRef.current = onHoldStop

  useEffect(() => {
    if (disabled && pressed) {
      setPressed(false)
      onGestureActiveChange(false)
      stopRef.current()
    }
  }, [disabled, onGestureActiveChange, pressed])

  const holdGesture = useMemo(
    () =>
      Gesture.Pan()
        .manualActivation(true)
        .runOnJS(true)
        .onTouchesDown((_, manager) => {
          if (disabledRef.current) return
          manager.activate()
        })
        .onStart(() => {
          setPressed(true)
          onGestureActiveChange(true)
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
          startRef.current()
        })
        .onFinalize(() => {
          setPressed(false)
          onGestureActiveChange(false)
          stopRef.current()
        }),
    [onGestureActiveChange],
  )

  return (
    <GestureDetector gesture={holdGesture}>
      <View
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        style={[
          styles.moveCell,
          pressed &&
            !disabled && {
              backgroundColor: accent.cyan.bg,
              borderColor: accent.cyan.border,
            },
          disabled && styles.disabled,
        ]}
      >
        <IconComponent size={20} color={theme.palette.cyan.color} weight="bold" />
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
    gap: 4,
  },
  iconCell: {
    width: 38,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveCell: {
    width: 38,
    height: 34,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.35,
  },
  legalBlock: {
    alignSelf: 'stretch',
    alignItems: 'center',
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
