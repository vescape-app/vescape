import { useState } from 'react'
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native'
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
  Text as SvgText,
} from 'react-native-svg'

import { theme, type ThemeColor } from '@/constants/theme'
import { formatSpeedValue, speedUnit, type DistanceUnit } from '@/helpers/units'
import { useResolvedColor, useResolvedNeutralColors } from '@/hooks/useTheme'

const MAX_AXIS_KMH = 50
const SVG_HEIGHT = 104
const PAD_LEFT = 38
const PAD_RIGHT = 12
const PAD_TOP = 10
const PLOT_HEIGHT = 68
const BASE_Y = PAD_TOP + PLOT_HEIGHT
const AXIS_LABEL_Y = BASE_Y + 18

export interface SpeedVolumeCurveChartProps {
  minPercent: number
  minSpeedKmh: number
  maxSpeedKmh: number
  distanceUnit: DistanceUnit
  accent?: ThemeColor
}

export function SpeedVolumeCurveChart({
  minPercent,
  minSpeedKmh,
  maxSpeedKmh,
  distanceUnit,
  accent = theme.settingsIcon.sounds,
}: SpeedVolumeCurveChartProps) {
  const neutral = useResolvedNeutralColors()
  const accentColor = useResolvedColor(accent)
  const [svgWidth, setSvgWidth] = useState(290)

  const handleLayout = (event: LayoutChangeEvent) => {
    const next = Math.floor(event.nativeEvent.layout.width)
    if (next > 0 && next !== svgWidth) setSvgWidth(next)
  }

  const plotWidth = Math.max(40, svgWidth - PAD_LEFT - PAD_RIGHT)
  const xOf = (kmh: number) =>
    PAD_LEFT + (Math.min(MAX_AXIS_KMH, Math.max(0, kmh)) / MAX_AXIS_KMH) * plotWidth
  const yOf = (pct: number) => PAD_TOP + (1 - pct / 100) * PLOT_HEIGHT

  const x0 = xOf(0)
  const xMin = xOf(minSpeedKmh)
  const xMax = xOf(maxSpeedKmh)
  const xEnd = xOf(MAX_AXIS_KMH)
  const yMin = yOf(minPercent)
  const yFull = yOf(100)
  const yZero = yOf(0)

  const linePath = `M ${x0} ${yMin} L ${xMin} ${yMin} L ${xMax} ${yFull} L ${xEnd} ${yFull}`
  const areaPath = `${linePath} L ${xEnd} ${yZero} L ${x0} ${yZero} Z`

  const showTop100 = Math.abs(yMin - yFull) >= 14
  const showZeroPct = Math.abs(yZero - yMin) >= 14
  const showZeroSpeed = xMin - x0 >= 22
  const showEndSpeed = xEnd - xMax >= 42
  const separateMinMax = xMax - xMin >= 26

  const unit = speedUnit(distanceUnit)
  const minLabel = formatSpeedValue(minSpeedKmh, distanceUnit, 0)
  const maxValue = formatSpeedValue(maxSpeedKmh, distanceUnit, 0)
  const maxLabel = showEndSpeed ? maxValue : `${maxValue} ${unit}`
  const endLabel = `${formatSpeedValue(MAX_AXIS_KMH, distanceUnit, 0)} ${unit}`

  return (
    <View style={[styles.box, { backgroundColor: neutral.surface, borderColor: neutral.border }]}>
      <View style={styles.svgHost} onLayout={handleLayout}>
        <Svg width={svgWidth} height={SVG_HEIGHT}>
          <Defs>
            <LinearGradient id="speedVolumeRampGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={accentColor} stopOpacity="0.28" />
              <Stop offset="100%" stopColor={accentColor} stopOpacity="0.02" />
            </LinearGradient>
          </Defs>

          <Line
            x1={PAD_LEFT}
            y1={yFull}
            x2={xEnd}
            y2={yFull}
            stroke={neutral.border}
            strokeDasharray="3,3"
            strokeWidth={1}
          />
          <Line
            x1={PAD_LEFT}
            y1={yZero}
            x2={xEnd}
            y2={yZero}
            stroke={neutral.border}
            strokeWidth={1}
          />

          <Line
            x1={xMin}
            y1={yMin}
            x2={xMin}
            y2={yZero}
            stroke={accentColor}
            strokeOpacity={0.35}
            strokeDasharray="2,3"
            strokeWidth={1}
          />
          <Line
            x1={xMax}
            y1={yFull}
            x2={xMax}
            y2={yZero}
            stroke={accentColor}
            strokeOpacity={0.35}
            strokeDasharray="2,3"
            strokeWidth={1}
          />

          {showTop100 && (
            <SvgText
              x={PAD_LEFT - 8}
              y={yFull + 3}
              textAnchor="end"
              fill={neutral.textMuted}
              fontSize={10}
              fontWeight="600"
            >
              100%
            </SvgText>
          )}
          <SvgText
            x={PAD_LEFT - 8}
            y={yMin + 3}
            textAnchor="end"
            fill={accentColor}
            fontSize={10}
            fontWeight="700"
          >
            {`${minPercent}%`}
          </SvgText>
          {showZeroPct && (
            <SvgText
              x={PAD_LEFT - 8}
              y={yZero + 3}
              textAnchor="end"
              fill={neutral.textMuted}
              fontSize={10}
              fontWeight="600"
            >
              0%
            </SvgText>
          )}

          <Path d={areaPath} fill="url(#speedVolumeRampGrad)" />
          <Path
            d={linePath}
            fill="none"
            stroke={accentColor}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          <Circle
            cx={xMin}
            cy={yMin}
            r={4.5}
            fill={neutral.surface}
            stroke={accentColor}
            strokeWidth={2.4}
          />
          <Circle
            cx={xMax}
            cy={yFull}
            r={4.5}
            fill={neutral.surface}
            stroke={accentColor}
            strokeWidth={2.4}
          />

          {showZeroSpeed && (
            <SvgText
              x={x0}
              y={AXIS_LABEL_Y}
              textAnchor="start"
              fill={neutral.textMuted}
              fontSize={10}
              fontWeight="600"
            >
              0
            </SvgText>
          )}
          {separateMinMax && (
            <SvgText
              x={xMin}
              y={AXIS_LABEL_Y}
              textAnchor="middle"
              fill={neutral.textPrimary}
              fontSize={10}
              fontWeight="700"
            >
              {minLabel}
            </SvgText>
          )}
          <SvgText
            x={xMax}
            y={AXIS_LABEL_Y}
            textAnchor={showEndSpeed ? 'middle' : 'end'}
            fill={neutral.textPrimary}
            fontSize={10}
            fontWeight="700"
          >
            {maxLabel}
          </SvgText>
          {showEndSpeed && (
            <SvgText
              x={xEnd}
              y={AXIS_LABEL_Y}
              textAnchor="end"
              fill={neutral.textMuted}
              fontSize={10}
              fontWeight="600"
            >
              {endLabel}
            </SvgText>
          )}
        </Svg>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 8,
  },
  svgHost: {
    width: '100%',
    height: SVG_HEIGHT,
  },
})
