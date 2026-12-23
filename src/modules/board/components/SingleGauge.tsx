import type { ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { useDerivedValue, type SharedValue } from 'react-native-reanimated'
import { Canvas, Group, Path, Text as SkiaText, type SkFont } from '@shopify/react-native-skia'

import { Text } from '@/components/base/Text'
import type { DualGaugeAlert } from '@/components/charts/gaugeAlert'
import { theme, type AlphaLevel, type ThemeColor } from '@/constants/theme'
import { useSkiaMonoFont } from '@/hooks/useSkiaFont'
import {
  useResolvedAccentColors,
  useResolvedColor,
  useResolvedNeutralColors,
} from '@/hooks/useTheme'
import type { MetricHotRange } from '@/modules/history/lib/metricColorScale'
import {
  arcPath,
  normalizeFraction,
  radialTickPath,
  STROKE,
  svgPath,
  wedgePath,
  type Arc,
} from '@/modules/board/components/gauge/arcGeometry'
import {
  AlertMarkers,
  gaugeRampColor,
  GaugeReadout,
  GlowGradient,
  LABEL_FONT_SIZE,
} from '@/modules/board/components/gauge/gaugeShared'
import { useCanvasSize } from '@/hooks/useCanvasSize'
import { DASH } from '@/helpers/format'
import { textAdvanceWidth } from '@/helpers/skiaText'

interface SingleGaugeProps {
  value: SharedValue<number | null>
  min?: number
  max: number
  color: ThemeColor
  unit: string
  decimals?: number
  displayScale?: number
  displayOffset?: number
  label?: string
  headerRight?: ReactNode
  footer?: ReactNode
  alerts?: DualGaugeAlert[]
  alertAbove?: boolean
  hotRange?: MetricHotRange | null
  containerStyle?: StyleProp<ViewStyle>
}

const HALF_ARC: Arc = { cx: 100, cy: 100, r: 88, from: Math.PI, to: 0 }
const HALF_VB_W = 200
const HALF_VB_H = 121
const HALF_READOUT_BOX = { x: 36, y: 40, width: 128, height: 67 }
const MARKER_INSET = 10
const GLOW_STOPS = [0, 0.58, 0.94, 1]
const GLOW_OPACITIES: AlphaLevel[] = [0, 0, 0.12, 0.3]

const BG_ARC = svgPath(arcPath(HALF_ARC, 1))

const HALF_VALUE_FONT_SIZE = 52
const HALF_VALUE_LINE_HEIGHT = 58
const HALF_UNIT_FONT_SIZE = 12

const END_LABEL_FONT_SIZE = 8
const END_LABEL_BASELINE = 114
const FOOTER_TOP = 101

function EndLabel({
  x,
  text,
  font,
  color,
}: {
  x: number
  text: string
  font: SkFont
  color: string
}) {
  return (
    <SkiaText
      x={x - textAdvanceWidth(font, text) / 2}
      y={END_LABEL_BASELINE}
      text={text}
      font={font}
      color={color}
    />
  )
}

function HalfArc({
  value,
  min,
  max,
  color,
  unit,
  decimals = 0,
  displayScale = 1,
  displayOffset = 0,
  alerts = [],
  alertAbove,
  hotRange,
  footer,
}: Required<Pick<SingleGaugeProps, 'value' | 'min' | 'max' | 'color' | 'unit'>> &
  Pick<
    SingleGaugeProps,
    'decimals' | 'displayScale' | 'displayOffset' | 'alerts' | 'alertAbove' | 'hotRange' | 'footer'
  >) {
  'use no memo'
  const resolvedColor = useResolvedColor(color)
  const accents = useResolvedAccentColors()
  const neutral = useResolvedNeutralColors()
  const { size, onLayout } = useCanvasSize()
  const scale = size.w > 0 ? size.w / HALF_VB_W : 0
  const labelFont = useSkiaMonoFont('700', LABEL_FONT_SIZE)
  const endFont = useSkiaMonoFont('600', END_LABEL_FONT_SIZE)
  const endText = (bound: number) => String(Math.round(bound * displayScale + displayOffset))

  const valueText = useDerivedValue(() => {
    const current = value.value
    if (current == null) return DASH
    const displayed = current * displayScale + displayOffset
    return decimals === 0 ? Math.round(displayed).toString() : displayed.toFixed(decimals)
  })

  const arc = useDerivedValue(() =>
    svgPath(arcPath(HALF_ARC, normalizeFraction(value.value ?? min, min, max))),
  )
  const arcColor = useDerivedValue(() =>
    gaugeRampColor(value.value ?? min, resolvedColor, hotRange, accents.red.color),
  )
  const wedge = useDerivedValue(() =>
    svgPath(wedgePath(HALF_ARC, normalizeFraction(value.value ?? min, min, max))),
  )
  const markerPath = useDerivedValue(() => {
    if (value.value == null) return svgPath('')
    return radialTickPath(HALF_ARC, normalizeFraction(value.value, min, max), MARKER_INSET)
  })

  const valueColor = useDerivedValue(() =>
    gaugeRampColor(value.value, resolvedColor, hotRange, accents.red.color),
  )

  return (
    <View style={styles.halfWrap}>
      <View style={styles.svg} onLayout={onLayout}>
        {scale > 0 ? (
          <Canvas style={styles.svg}>
            <Group transform={[{ scale }]}>
              <Path path={wedge}>
                <GlowGradient
                  arc={HALF_ARC}
                  color={resolvedColor}
                  stops={GLOW_STOPS}
                  opacities={GLOW_OPACITIES}
                />
              </Path>
              <Path
                path={BG_ARC}
                color={neutral.border}
                style="stroke"
                strokeWidth={STROKE}
                strokeCap="butt"
              />
              <Path
                path={arc}
                color={arcColor}
                style="stroke"
                strokeWidth={STROKE}
                strokeCap="butt"
              />
              <AlertMarkers
                arc={HALF_ARC}
                alerts={alerts}
                min={min}
                max={max}
                alertAbove={alertAbove}
                labelFont={labelFont}
                detailed
              />
              <Path
                path={markerPath}
                color={arcColor}
                style="stroke"
                strokeWidth={1.7}
                strokeCap="butt"
              />
              {endFont ? (
                <>
                  <EndLabel
                    x={HALF_ARC.cx - HALF_ARC.r}
                    text={endText(min)}
                    font={endFont}
                    color={neutral.textMuted}
                  />
                  <EndLabel
                    x={HALF_ARC.cx + HALF_ARC.r}
                    text={endText(max)}
                    font={endFont}
                    color={neutral.textMuted}
                  />
                </>
              ) : null}
            </Group>
            <GaugeReadout
              text={valueText}
              color={valueColor}
              unit={unit}
              box={{
                x: HALF_READOUT_BOX.x * scale,
                y: HALF_READOUT_BOX.y * scale,
                width: HALF_READOUT_BOX.width * scale,
                height: HALF_READOUT_BOX.height * scale,
              }}
              valueSize={HALF_VALUE_FONT_SIZE}
              valueLineHeight={HALF_VALUE_LINE_HEIGHT}
              unitSize={HALF_UNIT_FONT_SIZE}
            />
          </Canvas>
        ) : null}
      </View>
      {footer ? <View style={styles.footer}>{footer}</View> : null}
    </View>
  )
}

export function SingleGauge({
  value,
  min = 0,
  max,
  color,
  unit,
  decimals,
  displayScale,
  displayOffset,
  label,
  headerRight,
  footer,
  alerts = [],
  alertAbove,
  hotRange,
  containerStyle,
}: SingleGaugeProps) {
  return (
    <View style={[styles.singleWrap, containerStyle]}>
      {label || headerRight ? (
        <View style={styles.singleHeader}>
          {label ? <Text style={styles.singleLabel}>{label}</Text> : <View />}
          {headerRight}
        </View>
      ) : null}
      <HalfArc
        value={value}
        min={min}
        max={max}
        color={color}
        unit={unit}
        decimals={decimals}
        displayScale={displayScale}
        displayOffset={displayOffset}
        alerts={alerts}
        alertAbove={alertAbove}
        hotRange={hotRange}
        footer={footer}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  halfWrap: {
    width: '100%',
    aspectRatio: HALF_VB_W / HALF_VB_H,
    position: 'relative',
  },
  svg: {
    width: '100%',
    height: '100%',
  },
  footer: {
    position: 'absolute',
    top: `${(FOOTER_TOP / HALF_VB_H) * 100}%`,
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  singleWrap: {
    backgroundColor: theme.alpha(theme.palette.mono.black, 0),
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 6,
    overflow: 'hidden',
  },
  singleLabel: {
    color: theme.neutral.textSecondary,
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  singleHeader: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
})
