import type { ReactNode, Ref } from 'react'
import {
  Pressable,
  type PressableProps,
  type StyleProp,
  type View,
  type ViewStyle,
} from 'react-native'

import { useSurface } from '@/components/controls/surface'
import { interaction, theme } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

export type TouchableFeedback = 'opacity' | 'row' | 'control' | 'none'

export interface TouchableProps extends Omit<
  PressableProps,
  'accessibilityState' | 'children' | 'disabled' | 'style'
> {
  ref?: Ref<View>
  children?: ReactNode
  style?: StyleProp<ViewStyle>
  feedback?: TouchableFeedback
  disabled?: boolean
  selected?: boolean
  checked?: boolean
  expanded?: boolean
  busy?: boolean
}

export function Touchable({
  accessibilityRole = 'button',
  style,
  feedback = 'opacity',
  disabled,
  selected,
  checked,
  expanded,
  busy,
  android_ripple = feedback === 'control' ? interaction.ripple : undefined,
  ...props
}: TouchableProps) {
  const surface = useSurface()
  const rowBackground = useResolvedColor(
    surface === 'control' ? theme.control.backgroundPressed : interaction.pressedBg,
  )
  const inert = disabled || busy
  const pressedStyle =
    feedback === 'none'
      ? undefined
      : feedback === 'row'
        ? { backgroundColor: rowBackground }
        : { opacity: interaction.pressedOpacity }

  return (
    <Pressable
      {...props}
      accessibilityRole={accessibilityRole}
      accessibilityState={{ selected, checked, expanded, busy }}
      disabled={inert}
      android_ripple={android_ripple}
      style={({ pressed }) => [style, pressed && !inert && pressedStyle]}
    />
  )
}
