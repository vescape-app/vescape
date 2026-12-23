import { useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import type { Icon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { useAccent } from '@/components/controls/accent'
import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'

const CHOICE_ANIMATION = { duration: 180 } as const

interface PillChoiceOption<T> {
  value: T
  label: string
  icon?: Icon
}

interface PillChoiceRowProps<T extends string | number | null> {
  options: readonly PillChoiceOption<T>[]
  value: T
  onChange: (value: T) => void
  accent?: ThemeColor
  disabled?: boolean
}

export function PillChoiceRow<T extends string | number | null>({
  options,
  value,
  onChange,
  accent,
  disabled,
}: PillChoiceRowProps<T>) {
  const neutral = useResolvedNeutralColors()
  const accentColor = useResolvedColor(useAccent(accent))
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  )
  const progress = useSharedValue(activeIndex)

  useEffect(() => {
    progress.value = withTiming(activeIndex, CHOICE_ANIMATION)
  }, [activeIndex, progress])

  const highlightStyle = useAnimatedStyle(
    () => ({
      left: `${(progress.value / options.length) * 100}%`,
    }),
    [],
  )

  return (
    <View
      style={[
        styles.track,
        {
          backgroundColor: theme.alpha(neutral.surfaceDeep, 0.85),
          borderColor: theme.alpha(neutral.textSecondary, 0.3),
        },
        disabled && styles.disabled,
      ]}
    >
      <Animated.View
        style={[styles.highlightSlot, { width: `${100 / options.length}%` }, highlightStyle]}
      >
        <Animated.View
          style={[
            styles.highlight,
            {
              backgroundColor: theme.alpha(accentColor, 0.12),
              borderColor: theme.alpha(accentColor, 0.6),
            },
          ]}
        />
      </Animated.View>
      {options.map((option) => {
        const active = option.value === value
        const tone = active ? accentColor : neutral.textMuted
        return (
          <Pressable
            key={String(option.value)}
            style={styles.segment}
            accessibilityRole="button"
            accessibilityState={{ selected: active, disabled }}
            disabled={disabled}
            onPress={() => onChange(option.value)}
          >
            {option.icon ? (
              <option.icon size={14} color={tone} weight={active ? 'fill' : 'regular'} />
            ) : null}
            <Text style={[styles.label, { color: tone }]} numberOfLines={1}>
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
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  disabled: {
    opacity: 0.45,
  },
  highlightSlot: {
    position: 'absolute',
    top: 2,
    bottom: 2,
  },
  highlight: {
    flex: 1,
    marginHorizontal: 2,
    borderRadius: 16,
    borderWidth: 1,
  },
  segment: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: 4,
  },
  label: {
    fontSize: 13,
    fontWeight: '800',
  },
})
