import { useMemo } from 'react'
import { Canvas, Path, Skia } from '@shopify/react-native-skia'
import { StyleSheet } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'

import { theme, type ThemeColor } from '@/constants/theme'
import { useResolvedColor } from '@/hooks/useTheme'

const RING_STROKE = 2.5

interface ProgressRingProps {
  dim: number
  color: ThemeColor
  progress: number | SharedValue<number>
}

export function ProgressRing({ dim, color, progress }: ProgressRingProps) {
  const ringColor = useResolvedColor(color)
  const path = useMemo(() => {
    const inset = RING_STROKE / 2
    const p = Skia.Path.Make()
    p.addArc({ x: inset, y: inset, width: dim - RING_STROKE, height: dim - RING_STROKE }, -90, 360)
    return p
  }, [dim])

  return (
    <Canvas pointerEvents="none" style={[styles.ring, { width: dim, height: dim }]}>
      <Path
        path={path}
        style="stroke"
        strokeWidth={RING_STROKE}
        color={theme.alpha(ringColor, 0.3)}
      />
      <Path
        path={path}
        style="stroke"
        strokeWidth={RING_STROKE}
        strokeCap="round"
        color={ringColor}
        end={typeof progress === 'number' ? Math.min(1, Math.max(0, progress)) : progress}
      />
    </Canvas>
  )
}

const styles = StyleSheet.create({
  ring: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
})
