import type { Icon, IconWeight } from 'phosphor-react-native'
import { ActivityIndicator, StyleSheet, type StyleProp, type ViewStyle } from 'react-native'
import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { useAccentColor } from '@/components/controls/accent'
import { SurfaceProvider, useSurface, useSurfaceColors } from '@/components/controls/surface'
import { useColoredAction, useDisabledControlColors } from '@/hooks/useTheme'

import { interaction, theme, type AccentName, type ThemeColor } from '@/constants/theme'
import type { TextVariant } from '@/constants/typography'

type ButtonSize = 'inline' | 'sm' | 'md' | 'lg'

interface ButtonProps {
  label: string
  onPress: () => Promise<void> | void
  testID?: string
  accessibilityLabel?: string
  accent?: ThemeColor
  variant?:
    | 'primary'
    | 'accent'
    | 'tune'
    | 'secondary'
    | 'success'
    | 'caution'
    | 'destructive'
    | 'rideTogether'
    | 'link'
  size?: ButtonSize
  icon?: Icon
  iconColor?: ThemeColor
  iconWeight?: IconWeight
  iconPosition?: 'left' | 'right'
  loading?: boolean
  disabled?: boolean
  style?: StyleProp<ViewStyle>
}

function useButtonColors({
  variant,
  accent,
  iconColor,
  isDisabled,
}: {
  variant: NonNullable<ButtonProps['variant']>
  accent: ThemeColor | undefined
  iconColor: ThemeColor | undefined
  isDisabled: boolean
}) {
  const disabledColors = useDisabledControlColors()
  const controlColors = useSurfaceColors('control')
  const variantHue = VARIANT_HUE[variant]
  const isColored = accent !== undefined || variantHue !== undefined
  const accentSource = accent ?? variantHue
  const accentToken =
    accent ?? (variantHue ? theme.palette[variantHue].color : theme.control.border)
  const coloredAction = useColoredAction(accentToken)
  const coloredBorder = useAccentColor(accentSource, 'icon', 'control')
  const coloredText = useAccentColor(accentSource, 'text', 'control')
  const coloredIcon = useAccentColor(iconColor ?? accentSource, 'icon', 'control')
  const plainForeground = variant === 'secondary' ? controlColors.textMuted : controlColors.text
  const plainIcon = variant === 'secondary' ? controlColors.textMuted : controlColors.icon
  const linkText = useAccentColor(accent, 'text')
  const linkIcon = useAccentColor(iconColor ?? accent, 'icon')
  const foreground = isColored ? coloredText : plainForeground
  const iconForeground = iconColor !== undefined ? coloredIcon : isColored ? coloredIcon : plainIcon

  if (variant === 'link') {
    return {
      surface: isDisabled && { opacity: interaction.disabledOpacity },
      foreground: isDisabled ? disabledColors.foreground : linkText,
      iconForeground: isDisabled ? disabledColors.foreground : linkIcon,
    }
  }
  if (isDisabled) {
    return {
      surface: {
        backgroundColor: disabledColors.background,
        borderWidth: 1,
        borderColor: disabledColors.border,
        opacity: interaction.disabledOpacity,
      },
      foreground: disabledColors.foreground,
      iconForeground: disabledColors.foreground,
    }
  }
  return {
    surface: {
      backgroundColor: isColored ? coloredAction : theme.control.background,
      borderWidth: 1,
      borderColor: isColored ? coloredBorder : theme.control.border,
    },
    foreground,
    iconForeground,
  }
}

export function Button({
  label,
  onPress,
  testID,
  accessibilityLabel,
  accent,
  variant = 'primary',
  size = variant === 'link' ? 'inline' : 'md',
  icon: IconComponent,
  iconColor,
  iconWeight = 'bold',
  iconPosition = 'left',
  loading = false,
  disabled = false,
  style,
}: ButtonProps) {
  const isDisabled = disabled && !loading
  const { surface, foreground, iconForeground } = useButtonColors({
    variant,
    accent,
    iconColor,
    isDisabled,
  })
  const inheritedSurface = useSurface()
  const isLink = variant === 'link'
  const { icon: iconSize, label: labelVariant } = SIZES[size]
  const icon =
    IconComponent && !loading ? (
      <IconComponent size={iconSize} color={iconForeground} weight={iconWeight} />
    ) : null

  return (
    <Touchable
      style={[styles.base, styles[size], isLink && styles.link, surface, style]}
      feedback={isLink ? 'opacity' : 'control'}
      hitSlop={size === 'inline' ? theme.space.sm : undefined}
      onPress={() => void onPress()}
      disabled={disabled}
      busy={loading}
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? label}
    >
      <SurfaceProvider surface={isLink ? inheritedSurface : 'control'}>
        {loading ? (
          <ActivityIndicator size="small" color={foreground} />
        ) : iconPosition === 'left' ? (
          icon
        ) : null}
        <Text
          variant={labelVariant}
          weight="700"
          numberOfLines={1}
          style={[styles.label, { color: foreground }]}
        >
          {label}
        </Text>
        {!loading && iconPosition === 'right' ? icon : null}
      </SurfaceProvider>
    </Touchable>
  )
}

const SIZES = {
  inline: { icon: 14, label: 'detail' },
  sm: { icon: 13, label: 'hint' },
  md: { icon: 15, label: 'detail' },
  lg: { icon: 17, label: 'body' },
} as const satisfies Record<ButtonSize, { icon: number; label: TextVariant }>

const VARIANT_HUE: Record<NonNullable<ButtonProps['variant']>, AccentName | undefined> = {
  primary: undefined,
  secondary: undefined,
  accent: 'cyan',
  tune: 'purple',
  success: 'green',
  caution: 'yellow',
  destructive: 'red',
  rideTogether: 'mint',
  link: undefined,
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: theme.radius.pill,
    gap: 6,
    overflow: 'hidden',
  },
  md: {
    height: 40,
    paddingHorizontal: 16,
  },
  lg: {
    height: 48,
    paddingHorizontal: 20,
  },
  sm: {
    height: 32,
    paddingHorizontal: 12,
  },
  inline: {
    minHeight: 24,
  },
  link: {
    borderRadius: 0,
    overflow: 'visible',
  },
  label: {
    flexShrink: 1,
  },
})
