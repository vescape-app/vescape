import { useEffect, useMemo } from 'react'
import { Canvas, Path, Skia } from '@shopify/react-native-skia'
import type { StyleProp, ViewStyle } from 'react-native'
import {
  Easing,
  ReduceMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated'

import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

interface RingProps {
  size: number
  color: ThemeColor
  strokeWidth?: number
  style?: StyleProp<ViewStyle>
}

export function ProgressRing({
  size,
  color,
  progress,
  strokeWidth = 2.5,
  style,
}: RingProps & { progress: number | SharedValue<number> }) {
  const ringColor = useResolvedColor(color)
  const path = useMemo(() => {
    const inset = strokeWidth / 2
    const p = Skia.Path.Make()
    p.addArc(
      { x: inset, y: inset, width: size - strokeWidth, height: size - strokeWidth },
      -90,
      360,
    )
    return p
  }, [size, strokeWidth])
  const end = typeof progress === 'number' ? Math.min(1, Math.max(0, progress)) : progress

  return (
    <Canvas pointerEvents="none" style={[{ width: size, height: size }, style]}>
      <Path
        path={path}
        style="stroke"
        strokeWidth={strokeWidth}
        color={theme.alpha(ringColor, 0.3)}
      />
      <Path
        path={path}
        style="stroke"
        strokeWidth={strokeWidth}
        strokeCap="round"
        color={ringColor}
        end={end}
      />
    </Canvas>
  )
}

export function CountdownRing({ durationMs, ...ring }: RingProps & { durationMs: number }) {
  const remaining = useSharedValue(1)
  useEffect(() => {
    remaining.set(1)
    remaining.set(
      withTiming(0, {
        duration: durationMs,
        easing: Easing.linear,
        reduceMotion: ReduceMotion.Never,
      }),
    )
  }, [durationMs, remaining])
  return <ProgressRing {...ring} progress={remaining} />
}
