import type { Icon, IconWeight } from 'phosphor-react-native'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { Text } from '@/components/base/Text'
import { useAccentColor } from '@/components/controls/accent'
import { SurfaceProvider, useSurfaceColors } from '@/components/controls/surface'
import { useColoredAction, useDisabledControlColors } from '@/hooks/useTheme'

import { interaction, theme, type AccentName, type ThemeColor } from '@/constants/theme'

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
  size?: 'sm' | 'md' | 'lg'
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
  const foreground = isColored ? coloredText : plainForeground
  const iconForeground = iconColor !== undefined ? coloredIcon : isColored ? coloredIcon : plainIcon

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
      text: disabledColors.foreground,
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
    text: foreground,
  }
}

export function Button({
  label,
  onPress,
  testID,
  accessibilityLabel,
  accent,
  variant = 'primary',
  size = 'md',
  icon: IconComponent,
  iconColor,
  iconWeight = 'bold',
  iconPosition = 'left',
  loading = false,
  disabled = false,
  style,
}: ButtonProps) {
  const isInert = disabled || loading
  const isDisabled = disabled && !loading
  const { surface, foreground, iconForeground, text } = useButtonColors({
    variant,
    accent,
    iconColor,
    isDisabled,
  })
  const icon =
    IconComponent && !loading ? (
      <IconComponent size={ICON_SIZE[size]} color={iconForeground} weight={iconWeight} />
    ) : null

  return (
    <Pressable
      style={({ pressed }) => [
        styles.base,
        size === 'sm' ? styles.sm : size === 'lg' ? styles.lg : styles.md,
        surface,
        pressed && !isInert && { opacity: interaction.pressedOpacity },
        style,
      ]}
      android_ripple={interaction.ripple}
      onPress={() => void onPress()}
      disabled={isInert}
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? label}
    >
      <SurfaceProvider surface="control">
        {loading ? (
          <ActivityIndicator size="small" color={foreground} />
        ) : iconPosition === 'left' ? (
          icon
        ) : null}
        <Text
          numberOfLines={1}
          style={[
            styles.label,
            size === 'sm' ? styles.labelSm : size === 'lg' ? styles.labelLg : styles.labelMd,
            { color: text },
          ]}
        >
          {label}
        </Text>
        {!loading && iconPosition === 'right' ? icon : null}
      </SurfaceProvider>
    </Pressable>
  )
}

const ICON_SIZE = { sm: 13, md: 15, lg: 17 } as const

const VARIANT_HUE: Record<NonNullable<ButtonProps['variant']>, AccentName | undefined> = {
  primary: undefined,
  secondary: undefined,
  accent: 'cyan',
  tune: 'purple',
  success: 'green',
  caution: 'yellow',
  destructive: 'red',
  rideTogether: 'mint',
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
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
  label: {
    fontWeight: '700',
    flexShrink: 1,
  },
  labelMd: {
    fontSize: 13,
  },
  labelLg: {
    fontSize: 14,
  },
  labelSm: {
    fontSize: 12,
  },
})
