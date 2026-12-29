import { useEffect } from 'react'
import type { Icon } from 'phosphor-react-native'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated'

import { ProgressRing } from '@/components/base/ProgressRing'
import { Readout, type ReadoutValue } from '@/components/base/Readout'
import { useAccentColor } from '@/components/controls/accent'
import { SurfaceProvider, useSurfaceColors } from '@/components/controls/surface'
import { useColoredAction, useDisabledControlColors } from '@/hooks/useTheme'
import { interaction, theme, type ThemeColor } from '@/constants/theme'

const SIZES = { sm: 38, md: 50, lg: 54 } as const
const ICON_SIZES = { sm: 18, md: 21, lg: 22 } as const
const READOUT_INSET = 8

export interface IconButtonTakeover {
  icon?: Icon
  accent?: ThemeColor
  progress?: number
  readout?: ReadoutValue
}

export type IconButtonVariant = 'soft' | 'ghost'

interface IconButtonProps {
  icon: Icon
  onPress: () => void
  takeover?: IconButtonTakeover | null
  onLongPress?: () => void
  size?: keyof typeof SIZES
  variant?: IconButtonVariant
  disabled?: boolean
  destructive?: boolean
  accent?: ThemeColor
  iconColor?: ThemeColor
  dot?: ThemeColor
  loading?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
  accessibilityLabel?: string
}

function getBackground(
  variant: IconButtonVariant,
  accent: ThemeColor | undefined,
  coloredSurface: ThemeColor,
): ThemeColor {
  if (variant === 'ghost') return theme.alpha(theme.palette.mono.black, 0)
  if (!accent) return theme.control.background
  return coloredSurface
}

function useIconButtonColors({
  variant,
  accent,
  iconColor,
  isDisabled,
}: {
  variant: IconButtonVariant
  accent: ThemeColor | undefined
  iconColor: ThemeColor | undefined
  isDisabled: boolean
}) {
  const surfaceOverride = variant === 'soft' ? 'control' : undefined
  const surfaceColors = useSurfaceColors(surfaceOverride)
  const disabledColors = useDisabledControlColors()
  const accentColor = useAccentColor(accent, 'icon', surfaceOverride)
  const explicitIconColor = useAccentColor(iconColor, 'icon', surfaceOverride)
  const resolvedIconColor =
    accent !== undefined
      ? accentColor
      : iconColor !== undefined
        ? explicitIconColor
        : surfaceColors.icon
  const coloredSurface = useColoredAction(accent ?? theme.control.background)

  if (isDisabled) {
    return {
      iconColor: disabledColors.foreground,
      borderColor: disabledColors.border,
      background:
        variant === 'ghost' ? theme.alpha(theme.palette.mono.black, 0) : disabledColors.background,
    }
  }
  return {
    iconColor: resolvedIconColor,
    borderColor: accent ? resolvedIconColor : theme.control.border,
    background: getBackground(variant, accent, coloredSurface),
  }
}

export function IconButton({
  icon: RestingIcon,
  onPress,
  takeover,
  onLongPress,
  size = 'sm',
  variant = 'soft',
  disabled = false,
  destructive = false,
  accent,
  iconColor,
  dot,
  loading = false,
  style,
  testID,
  accessibilityLabel,
}: IconButtonProps) {
  const isInert = disabled || loading
  const isDisabled = disabled && !loading
  const dim = SIZES[size]
  const iconSize = ICON_SIZES[size]
  const Icon = takeover?.icon ?? RestingIcon
  const {
    iconColor: resolvedIconColor,
    borderColor,
    background,
  } = useIconButtonColors({
    variant,
    accent: destructive ? theme.palette.red.light : (takeover?.accent ?? accent),
    iconColor,
    isDisabled,
  })
  const progress = takeover?.progress
  const readout = takeover?.readout

  const pulse = useSharedValue(0)
  useEffect(() => {
    if (!dot) return
    pulse.value = 0
    pulse.value = withRepeat(
      withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    )
  }, [dot, pulse])
  const dotStyle = useAnimatedStyle(() => ({
    opacity: 0.55 + pulse.value * 0.45,
    transform: [{ scale: 0.85 + pulse.value * 0.35 }],
  }))

  const content = (
    <>
      {loading ? (
        <ActivityIndicator size="small" color={resolvedIconColor} />
      ) : readout ? (
        <Readout {...readout} color={resolvedIconColor} maxWidth={dim - READOUT_INSET} />
      ) : (
        <Icon size={iconSize} color={resolvedIconColor} weight="bold" />
      )}
      {progress != null && !loading ? (
        <ProgressRing
          size={dim}
          color={resolvedIconColor}
          progress={progress}
          style={styles.ring}
        />
      ) : null}
      {dot && !loading ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.dot, { backgroundColor: dot }, dotStyle]}
        />
      ) : null}
    </>
  )

  return (
    <Pressable
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.base,
        {
          width: dim,
          height: dim,
          borderRadius: dim / 2,
          borderColor,
          backgroundColor: background,
        },
        variant === 'ghost' && styles.ghost,
        isDisabled && styles.disabled,
        pressed && !isInert && { opacity: interaction.pressedOpacity },
        style,
      ]}
      android_ripple={{ ...interaction.rippleBorderless, radius: dim / 2 }}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={isInert}
    >
      {variant === 'soft' ? (
        <SurfaceProvider surface="control">{content}</SurfaceProvider>
      ) : (
        content
      )}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  ghost: {
    borderWidth: 0,
  },
  disabled: {
    opacity: interaction.disabledOpacity,
  },
  ring: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  dot: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: theme.control.background,
  },
})
