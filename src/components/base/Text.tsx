import {
  Text as RNText,
  StyleSheet,
  type TextProps as RNTextProps,
  type TextStyle,
} from 'react-native'

import { useToneColor } from '@/components/controls/surface'
import type { TextTone } from '@/constants/surfaceColors'
import {
  font,
  mono as monoFont,
  neutral,
  resolveAdaptiveColor,
  type FontWeight,
  type MonoWeight,
} from '@/constants/theme'
import { textVariants, type TextVariant } from '@/constants/typography'
import { useThemeStore } from '@/hooks/useTheme'

const toFontWeight = (weight: TextStyle['fontWeight']): FontWeight => {
  if (weight === undefined) return '500'
  if (weight === 'bold') return '700'
  if (weight === 'normal') return '400'
  const n = Math.min(900, Math.max(300, Number(weight)))
  return String(Math.round(n / 100) * 100) as FontWeight
}

const toMonoWeight = (weight: FontWeight) =>
  String(Math.min(800, Math.max(500, Number(weight)))) as MonoWeight

export interface TextProps extends RNTextProps {
  variant?: TextVariant
  tone?: TextTone
  weight?: FontWeight
  mono?: boolean
}

export function Text({
  variant,
  tone,
  weight,
  mono,
  style,
  textBreakStrategy,
  lineBreakStrategyIOS,
  ...rest
}: TextProps) {
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme)
  const toneColor = useToneColor(tone ?? (variant === 'section' ? 'muted' : 'primary'))
  const flat = StyleSheet.flatten<TextStyle>([
    variant && textVariants[variant],
    weight && { fontWeight: weight },
    style,
  ])
  const isCentered = flat.textAlign === 'center'
  const fontWeight = toFontWeight(flat.fontWeight)
  const face = mono
    ? { fontFamily: monoFont(toMonoWeight(fontWeight)), fontWeight: undefined }
    : flat.fontFamily
      ? null
      : {
          fontFamily: font(fontWeight),
          fontWeight: undefined,
          fontVariant: ['lining-nums' as const, ...(flat.fontVariant ?? [])],
        }
  const color = resolveAdaptiveColor(
    flat.color ?? (variant || tone ? toneColor : neutral.textPrimary),
    resolvedTheme,
  )
  return (
    <RNText
      allowFontScaling={false}
      style={[flat, { color }, face]}
      textBreakStrategy={textBreakStrategy ?? (isCentered ? 'balanced' : undefined)}
      lineBreakStrategyIOS={lineBreakStrategyIOS ?? (isCentered ? 'standard' : undefined)}
      {...rest}
    />
  )
}
