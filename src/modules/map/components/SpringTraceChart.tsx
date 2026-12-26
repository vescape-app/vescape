import { useState } from 'react'
import { View } from 'react-native'
import Svg, { Polyline } from 'react-native-svg'

import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { DASH } from '@/helpers/format'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

export interface SpringTraceSample {
  t: number
  position: number
  target: number
}

interface SpringTraceChartProps {
  label: string
  samples: SpringTraceSample[]
  windowMs: number
  height?: number
  format?: (value: number) => string
}

const DEFAULT_HEIGHT = 72
const INSET = 3
const MIN_SPAN = 1e-6

export function SpringTraceChart({
  label,
  samples,
  windowMs,
  height = DEFAULT_HEIGHT,
  format = (v) => v.toFixed(4),
}: SpringTraceChartProps) {
  const styles = useStyles()
  const neutral = useResolvedNeutralColors()
  const [width, setWidth] = useState(0)
  const last = samples[samples.length - 1]

  let points = ''
  let targets = ''
  if (width > 0 && samples.length > 1 && last) {
    const tMax = last.t
    const tMin = tMax - windowMs
    let lo = Number.POSITIVE_INFINITY
    let hi = Number.NEGATIVE_INFINITY
    for (const s of samples) {
      lo = Math.min(lo, s.position, s.target)
      hi = Math.max(hi, s.position, s.target)
    }
    if (hi - lo < MIN_SPAN) {
      const mid = (hi + lo) / 2
      lo = mid - MIN_SPAN
      hi = mid + MIN_SPAN
    }
    const x = (t: number) => ((t - tMin) / windowMs) * width
    const y = (v: number) => height - INSET - ((v - lo) / (hi - lo)) * (height - INSET * 2)
    for (const s of samples) {
      points += `${x(s.t).toFixed(1)},${y(s.position).toFixed(1)} `
      targets += `${x(s.t).toFixed(1)},${y(s.target).toFixed(1)} `
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text variant="caption" tone="secondary" weight="700" mono>
          {label}
        </Text>
        <Text variant="micro" tone="dim" weight="500" mono>
          <Text variant="micro" tone="sky" weight="500" mono>
            {last ? format(last.position) : DASH}
          </Text>
          {' / '}
          <Text variant="micro" tone="muted" weight="500" mono>
            {last ? format(last.target) : DASH}
          </Text>
        </Text>
      </View>
      <View
        style={[styles.plot, { height }]}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        <Svg width={width} height={height}>
          <Polyline
            points={targets.trim()}
            fill="none"
            stroke={neutral.textMuted}
            strokeWidth={1}
            strokeDasharray="3,3"
          />
          <Polyline
            points={points.trim()}
            fill="none"
            stroke={theme.palette.sky.color}
            strokeWidth={1.5}
          />
        </Svg>
      </View>
    </View>
  )
}

const useStyles = createThemedStyles((t) => ({
  container: { gap: 4 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  plot: {
    backgroundColor: t.neutral.surfaceDeep,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: t.neutral.border,
    overflow: 'hidden',
  },
}))
