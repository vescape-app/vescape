import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { Text } from '@/components/base/Text'
import { useAccent } from '@/components/controls/accent'
import { interaction, theme, type ThemeColor } from '@/constants/theme'
import {
  useDisabledControlColors,
  useResolvedControlColors,
  useResolvedNeutralColors,
} from '@/hooks/useTheme'

interface SegmentedOption<T extends string> {
  value: T
  label: string
}

interface SegmentedToggleProps<T extends string> {
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  accent?: ThemeColor
  variant?: 'control' | 'secondary'
  fullWidth?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}

export function SegmentedToggle<T extends string>({
  options,
  value,
  onChange,
  accent: explicitAccent,
  variant = 'control',
  fullWidth = false,
  disabled = false,
  style,
  testID,
}: SegmentedToggleProps<T>) {
  const accent = useAccent(explicitAccent)
  const secondary = variant === 'secondary'
  const neutral = useResolvedNeutralColors()
  const control = useResolvedControlColors()
  const disabledColors = useDisabledControlColors()
  const borderColor = secondary ? neutral.border : control.border

  return (
    <View
      style={[
        styles.track,
        secondary && styles.secondaryTrack,
        fullWidth && styles.fullWidthTrack,
        { borderColor },
        disabled && [styles.disabledTrack, { borderColor: disabledColors.border }],
        style,
      ]}
      testID={testID}
    >
      {options.map((option) => {
        const selected = option.value === value
        return (
          <Pressable
            key={option.value}
            style={({ pressed }) => [
              styles.segment,
              fullWidth && styles.fullWidthSegment,
              selected && {
                backgroundColor: disabled ? disabledColors.background : theme.alpha(accent, 0.12),
              },
              pressed && !selected && styles.pressed,
            ]}
            disabled={disabled}
            onPress={() => onChange(option.value)}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            accessibilityLabel={option.label}
          >
            <Text
              style={[
                styles.label,
                secondary && styles.secondaryLabel,
                selected && styles.labelSelected,
                selected && secondary && { color: accent },
                disabled && {
                  color: selected ? disabledColors.foreground : disabledColors.foregroundDim,
                },
              ]}
              numberOfLines={1}
            >
              {option.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    backgroundColor: theme.control.background,
    borderWidth: 1,
    borderRadius: 999,
    padding: 3,
  },
  disabledTrack: {
    backgroundColor: theme.alpha(theme.palette.mono.black, 0),
    opacity: interaction.disabledOpacity,
  },
  fullWidthTrack: {
    alignSelf: 'stretch',
  },
  segment: {
    minHeight: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 999,
  },
  fullWidthSegment: {
    flex: 1,
    paddingHorizontal: 4,
  },
  pressed: {
    backgroundColor: interaction.pressedBg,
  },
  label: {
    color: theme.control.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  labelSelected: {
    color: theme.control.text,
  },
  secondaryTrack: {
    backgroundColor: theme.neutral.bg,
  },
  secondaryLabel: {
    color: theme.neutral.textSecondary,
  },
})
