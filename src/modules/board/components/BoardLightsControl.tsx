import * as Haptics from 'expo-haptics'
import { Fragment, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { HeadlightsIcon, LightbulbIcon, type Icon } from 'phosphor-react-native'
import type { BoardQuickControl } from 'vescape-core'

import { Switch } from '@/components/controls/Switch'
import { Text } from '@/components/base/Text'
import { useInsetControlHighlight } from '@/components/controls/useInsetControlHighlight'
import { useResolvedSecondaryWidgetSurface } from '@/components/widgets/widgetSurface'
import { useBoardLights } from '@/modules/board/hooks/useBoardLights'
import { interaction, resolveAdaptiveColor, theme, type ThemeColor } from '@/constants/theme'
import { useThemeStore } from '@/hooks/useTheme'

interface LightsCellProps {
  id: 'main' | 'headlight'
  icon: Icon
  accent: ThemeColor
  label: string
  value: boolean | null
  disabled: boolean
  compactSize?: number
  onValueChange: (value: boolean) => void
}

function LightsCell({
  id,
  icon: IconComponent,
  accent,
  label,
  value,
  disabled,
  compactSize,
  onValueChange,
}: LightsCellProps) {
  const appearance = useThemeStore((state) => state.resolvedTheme)
  const compact = compactSize != null
  const on = value ?? false
  const unavailable = disabled || value == null
  const resolvedAccent = resolveAdaptiveColor(accent, on && compact ? 'dark' : appearance)
  const color =
    compact && !on && !unavailable && appearance === 'dark'
      ? theme.alpha(resolvedAccent, 0.6)
      : resolvedAccent
  const highlight = useInsetControlHighlight(accent)

  return (
    <Pressable
      testID={compact ? `pinned-lights-${id}` : `board-lights-${id}`}
      style={({ pressed }) => [
        compact
          ? [
              styles.compactCell,
              { width: compactSize, height: compactSize, borderRadius: compactSize / 2 },
            ]
          : styles.cell,
        pressed && styles.cellPressed,
        unavailable && styles.cellDisabled,
      ]}
      disabled={unavailable}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on, disabled: unavailable }}
      onPress={() => {
        if (compact) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
        onValueChange(!on)
      }}
    >
      {compact && on && <View pointerEvents="none" style={highlight} />}
      <IconComponent
        size={compact ? 20 : 22}
        color={color}
        weight={compact && on ? 'fill' : 'duotone'}
      />
      {!compact && (
        <>
          <Text style={styles.label} numberOfLines={1}>
            {label}
          </Text>
          <View pointerEvents="none">
            <Switch
              value={value}
              onValueChange={onValueChange}
              disabled={unavailable}
              accent={accent}
            />
          </View>
        </>
      )}
    </Pressable>
  )
}

interface BoardLightsProps {
  enabled: boolean
  compactSize?: number
  controls?: readonly BoardLightControl[]
  renderSwitch?: (control: BoardLightControl, label: string, element: ReactNode) => ReactNode
}

type BoardLightControl = Extract<BoardQuickControl, 'main-lights' | 'headlight'>
const LIGHT_CONTROLS = ['main-lights', 'headlight'] as const

export function BoardLightsControl(props: BoardLightsProps) {
  const lights = useBoardLights()
  return <BoardLightsSwitches {...props} lights={lights} />
}

export function BoardLightsSwitches({
  enabled,
  compactSize,
  controls = LIGHT_CONTROLS,
  renderSwitch,
  lights,
}: BoardLightsProps & { lights: ReturnType<typeof useBoardLights> }) {
  const surface = useResolvedSecondaryWidgetSurface()
  const compact = compactSize != null
  const options = {
    'main-lights': {
      id: 'main',
      icon: LightbulbIcon,
      accent: theme.light.accent,
      label: 'Lights',
      value: lights.enabled,
      onValueChange: lights.setLights,
    },
    headlight: {
      id: 'headlight',
      icon: HeadlightsIcon,
      accent: theme.palette.sky.color,
      label: 'Headlight',
      value: lights.headlightsEnabled,
      onValueChange: lights.setHeadlights,
    },
  } satisfies Record<BoardLightControl, Omit<LightsCellProps, 'disabled' | 'compactSize'>>

  return (
    <View style={styles.container}>
      <View style={compact ? styles.compactGroup : [surface, styles.group]}>
        {controls.map((control, index) => {
          const option = options[control]
          const cell = <LightsCell {...option} disabled={!enabled} compactSize={compactSize} />
          return (
            <Fragment key={control}>
              {!compact && index > 0 && <View style={styles.divider} />}
              {renderSwitch ? (
                renderSwitch(control, option.label, cell)
              ) : compact ? (
                cell
              ) : (
                <View style={styles.cellWrapper}>{cell}</View>
              )}
            </Fragment>
          )
        })}
      </View>
      {!compact && lights.error ? <Text style={styles.error}>{lights.error}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    gap: 6,
  },
  group: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 66,
  },
  compactGroup: {
    alignItems: 'center',
  },
  divider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: theme.neutral.border,
  },
  cellWrapper: {
    flex: 1,
    flexBasis: 0,
    minWidth: 0,
  },
  cell: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 14,
    paddingHorizontal: 14,
  },
  cellPressed: {
    opacity: interaction.pressedOpacity,
  },
  compactCell: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellDisabled: {
    opacity: 0.45,
  },
  label: {
    flex: 1,
    minWidth: 0,
    color: theme.neutral.textPrimary,
    fontSize: 15,
    fontWeight: '700',
  },
  error: {
    color: theme.status.error.text,
    fontSize: 12,
  },
})
