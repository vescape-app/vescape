import type { Icon, IconWeight } from 'phosphor-react-native'
import { StyleSheet, View } from 'react-native'

import { useAccentColor } from '@/components/controls/accent'
import { useSurface, useToneColor } from '@/components/controls/surface'
import { theme, type ThemeColor } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface IconTileProps {
  icon: Icon
  color?: ThemeColor
  weight?: IconWeight
  size?: 'md' | 'lg'
  outline?: ThemeColor
}

export function IconTile({
  icon: IconComponent,
  color,
  weight = 'duotone',
  size = 'md',
  outline,
}: IconTileProps) {
  const styles = useStyles()
  const surface = useSurface()
  const onControl = surface === 'control'
  const defaultColor = useToneColor('secondary')
  const surfaceColor = useAccentColor(color)
  const iconColor = color ? (onControl ? surfaceColor : color) : defaultColor
  const iconSize = size === 'lg' ? theme.iconSize.xxl : theme.iconSize[outline ? 'lg' : 'xl']
  return (
    <View
      style={[
        styles.tile,
        size === 'lg' && styles.large,
        onControl && styles.control,
        outline && [styles.outlined, { borderColor: outline }],
      ]}
    >
      <IconComponent size={iconSize} color={iconColor} weight={weight} />
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  tile: {
    width: 32,
    height: 32,
    borderRadius: theme.radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.neutral.surface,
  },
  large: {
    width: 42,
    height: 42,
    borderRadius: theme.radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: t.neutral.border,
  },
  control: {
    backgroundColor: t.control.backgroundPressed,
    borderColor: t.control.border,
  },
  outlined: {
    borderWidth: 1,
    backgroundColor: 'transparent',
  },
}))
