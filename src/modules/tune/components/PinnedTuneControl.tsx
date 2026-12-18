import * as Haptics from 'expo-haptics'
import { FadersIcon } from 'phosphor-react-native'
import { useEffect } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated'
import type { TuneProfile } from 'vescape-core'

import { TUNE_ANIMATION } from '@/components/controls/pillSelectorShared'
import { useInsetControlHighlight } from '@/components/controls/useInsetControlHighlight'
import { interaction, resolveAdaptiveColor, theme } from '@/constants/theme'
import { useThemeStore } from '@/hooks/useTheme'
import {
  tuneProfileColorTheme,
  tuneProfileIconComponent,
} from '@/modules/tune/components/TuneProfileMetadataModal'

type TuneOption = Pick<TuneProfile, 'id' | 'name' | 'icon' | 'color'>

interface PinnedTuneControlProps {
  size: number
  profiles: readonly TuneOption[]
  activeProfileId: string | null
  onSelectProfile: (profileId: string) => void
}

function ActiveProfilePill({ index, color, size }: { index: number; color: string; size: number }) {
  const palette = tuneProfileColorTheme(color)
  const highlight = useInsetControlHighlight(palette.color)
  const y = index * size
  const offset = useSharedValue(y)

  useEffect(() => {
    offset.value = withTiming(y, TUNE_ANIMATION)
  }, [offset, y])

  const motionStyle = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }))

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.activePill, { width: size, height: size }, motionStyle]}
    >
      <View style={highlight} />
    </Animated.View>
  )
}

export function PinnedTuneControl({
  size,
  profiles,
  activeProfileId,
  onSelectProfile,
}: PinnedTuneControlProps) {
  const appearance = useThemeStore((state) => state.resolvedTheme)
  const activeIndex = profiles.findIndex((profile) => profile.id === activeProfileId)
  const activeProfile = profiles[activeIndex]
  const empty = profiles.length === 0

  return (
    <View
      testID={empty ? 'pinned-tune-empty' : 'pinned-tune-selector'}
      accessible={empty}
      accessibilityLabel={empty ? 'Tune profiles unavailable' : undefined}
      accessibilityState={empty ? { disabled: true } : undefined}
      style={[styles.track, { width: size }, empty && styles.disabled]}
    >
      {activeProfile && (
        <ActiveProfilePill index={activeIndex} color={activeProfile.color} size={size} />
      )}
      {empty && (
        <View style={[styles.option, { height: size }]}>
          <FadersIcon size={20} color={theme.control.textMuted} weight="duotone" />
        </View>
      )}
      {profiles.map((profile) => {
        const Icon = tuneProfileIconComponent(profile.icon)
        const palette = tuneProfileColorTheme(profile.color)
        const active = profile.id === activeProfileId
        const accent = resolveAdaptiveColor(palette.color, active ? 'dark' : appearance)
        const iconColor = !active && appearance === 'dark' ? theme.alpha(accent, 0.6) : accent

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
            style={({ pressed }) => [styles.option, { height: size }, pressed && styles.pressed]}
          >
            <Icon size={20} color={iconColor} weight={active ? 'fill' : 'duotone'} />
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  track: {
    alignSelf: 'center',
  },
  activePill: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  option: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: interaction.pressedOpacity },
  disabled: { opacity: 0.35 },
})
