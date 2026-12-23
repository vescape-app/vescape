import { useEffect, useMemo } from 'react'
import {
  interpolateColor,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type DerivedValue,
  type SharedValue,
} from 'react-native-reanimated'
import {
  Blend,
  Group,
  Path,
  RadialGradient,
  SweepGradient,
  Text as SkiaText,
  vec,
  type SkFont,
} from '@shopify/react-native-skia'

import { MonoText, TEXT_LINE_RATIO } from '@/components/base/MonoValue'
import {
  alertGlowSpan,
  alertSpan,
  legibleAlertLabels,
  type AlertGlowSpan,
  type AlertSpan,
  type DualGaugeAlert,
} from '@/components/charts/gaugeAlert'
import { theme, type AlphaLevel } from '@/constants/theme'
import { useResolvedAccentColors, useResolvedNeutralColors } from '@/hooks/useTheme'
import { useSkiaFont } from '@/hooks/useSkiaFont'
import type { MetricHotRange } from '@/modules/history/lib/metricColorScale'
import {
  alertRampPath,
  arcRangePath,
  clamp01,
  normalizeFraction,
  polar,
  radialTickPath,
  rangeWedgePath,
  reverseArc,
  skiaAngleDeg,
  STROKE,
  svgPath,
  type Arc,
} from '@/modules/board/components/gauge/arcGeometry'
import { textAdvanceWidth } from '../../../../helpers/skiaText'

export function gaugeRampColor(
  current: number | null,
  baseColor: string,
  hotRange: MetricHotRange | null | undefined,
  hotColor: string,
) {
  'worklet'
  if (current == null || hotRange == null) return baseColor
  const start = Math.min(hotRange.start, hotRange.end)
  const end = Math.max(hotRange.start, hotRange.end)
  const span = end - start
  const fraction = span <= 0 ? 0 : clamp01((current - start) / span)
  return interpolateColor(fraction, [0, 1], [baseColor, hotColor])
}

interface GlowGradientProps {
  arc: Arc
  color: string
  stops: number[]
  opacities: AlphaLevel[]
}

export function GlowGradient({ arc, color, stops, opacities }: GlowGradientProps) {
  const colors = useMemo(() => opacities.map((o) => theme.alpha(color, o)), [color, opacities])
  return <RadialGradient c={vec(arc.cx, arc.cy)} r={arc.r} colors={colors} positions={stops} />
}

const ALERT_STOPS = [0, 0.82, 0.965, 0.99, 1]
const ALERT_OPACITIES: AlphaLevel[] = [0, 0, 0.12, 0.12, 0]

const TICK_LENGTH = 2
const TICK_WIDTH = 0.5

function AlertTick({
  arc,
  fraction,
  length = TICK_LENGTH,
  outset = -STROKE / 2,
}: {
  arc: Arc
  fraction: SharedValue<number>
  length?: number
  outset?: number
}) {
  'use no memo'
  const accents = useResolvedAccentColors()
  const path = useDerivedValue(() => radialTickPath(arc, fraction.value, length, outset))
  return (
    <Path
      path={path}
      color={accents.amber.color}
      style="stroke"
      strokeWidth={TICK_WIDTH}
      strokeCap="butt"
    />
  )
}

function ArcSweep({
  arc,
  color,
  opacities,
  from,
  to,
}: {
  arc: Arc
  color: string
  opacities: AlphaLevel[]
  from: SharedValue<number>
  to: SharedValue<number>
}) {
  'use no memo'
  const clockwise = arc.to < arc.from
  const colors = useMemo(() => {
    const ramp = opacities.map((o) => theme.alpha(color, o))
    return clockwise ? ramp : ramp.reverse()
  }, [color, opacities, clockwise])
  const start = useDerivedValue(() => skiaAngleDeg(arc, clockwise ? from.value : to.value))
  const end = useDerivedValue(() => skiaAngleDeg(arc, clockwise ? to.value : from.value))
  return <SweepGradient c={vec(arc.cx, arc.cy)} colors={colors} start={start} end={end} />
}

const GLOW_GROWTH: AlphaLevel[] = [0.3, 1]

function AlertGlow({ arc, span }: { arc: Arc; span: AlertGlowSpan }) {
  'use no memo'
  const accents = useResolvedAccentColors()
  const start = useMarkerFraction(span.start)
  const full = useMarkerFraction(span.full)
  const end = useMarkerFraction(span.end)
  const path = useDerivedValue(() => svgPath(rangeWedgePath(arc, start.value, end.value)))
  const grows = span.full > span.start
  const glow = (
    <GlowGradient
      arc={arc}
      color={accents.yellow.color}
      stops={ALERT_STOPS}
      opacities={ALERT_OPACITIES}
    />
  )
  return (
    <Path path={path}>
      {grows ? (
        <Blend mode="modulate">
          {glow}
          <ArcSweep
            arc={arc}
            color={theme.palette.mono.white}
            opacities={GLOW_GROWTH}
            from={start}
            to={full}
          />
        </Blend>
      ) : (
        glow
      )}
    </Path>
  )
}

const RAMP_WIDTH = 0.01
const RAMP_TICK_WIDTH = 0.0065
const RAMP_OPACITIES: [AlphaLevel, AlphaLevel] = [0.4, 1]
const RAMP_DETAILED = { hold: 0.028, thresholdTick: 0.055 }
const RAMP_SUBTLE = { hold: 0.018, thresholdTick: 0.032 }
const SUBTLE_OPACITY = 0.7

function RampTicks({
  arc,
  from,
  to,
}: {
  arc: Arc
  from: SharedValue<number>
  to: SharedValue<number>
}) {
  'use no memo'
  const path = useDerivedValue(() => alertRampPath(arc, from.value, to.value))
  return <Path path={path} strokeWidth={arc.r * RAMP_TICK_WIDTH} />
}

function AlertRamp({
  arc,
  from,
  to,
  detailed,
}: {
  arc: Arc
  detailed: boolean
  from: SharedValue<number>
  to: SharedValue<number>
}) {
  'use no memo'
  const accents = useResolvedAccentColors()
  const color = accents.amber.color
  const weight = detailed ? RAMP_DETAILED : RAMP_SUBTLE
  const holdWidth = arc.r * weight.hold
  const holdRadius = arc.r + STROKE / 2 - holdWidth / 2
  const thresholdTick = { length: arc.r * weight.thresholdTick, outset: STROKE / 2 }
  const line = useDerivedValue(() => svgPath(arcRangePath(arc, from.value, to.value)))
  const hold = useDerivedValue(() => svgPath(arcRangePath(arc, to.value, 1, holdRadius)))

  return (
    <>
      <Group style="stroke" strokeWidth={arc.r * RAMP_WIDTH}>
        <ArcSweep arc={arc} color={color} opacities={RAMP_OPACITIES} from={from} to={to} />
        <Path path={line} />
        {detailed ? <RampTicks arc={arc} from={from} to={to} /> : null}
      </Group>
      <Path path={hold} color={color} style="stroke" strokeWidth={holdWidth} strokeCap="butt" />
      <AlertTick arc={arc} fraction={from} {...thresholdTick} />
      <AlertTick arc={arc} fraction={to} {...thresholdTick} />
    </>
  )
}

const LABEL_INSET = 9
const RAMP_LABEL_INSET = 16
export const LABEL_FONT_SIZE = 7

function AlertLabel({
  arc,
  fraction,
  inset,
  text,
  font,
}: {
  arc: Arc
  fraction: SharedValue<number>
  inset: number
  text: string
  font: SkFont
}) {
  'use no memo'
  const accents = useResolvedAccentColors()
  const width = textAdvanceWidth(font, text)
  const x = useDerivedValue(() => polar(arc, arc.r - inset, fraction.value).x - width / 2)
  const y = useDerivedValue(() => polar(arc, arc.r - inset, fraction.value).y + LABEL_FONT_SIZE / 2)
  return <SkiaText x={x} y={y} text={text} font={font} color={accents.yellow.color} />
}

const MARKER_MOVE = { duration: 120 } as const

function useMarkerFraction(fraction: number) {
  const animated = useSharedValue(fraction)
  useEffect(() => {
    animated.value = withTiming(fraction, MARKER_MOVE)
  }, [animated, fraction])
  return animated
}

interface AlertMarkerProps {
  arc: Arc
  span: AlertSpan
  fromLabel?: string
  toLabel?: string
  labelFont: SkFont | null
  detailed: boolean
}

function AlertMarker({ arc, span, fromLabel, toLabel, labelFont, detailed }: AlertMarkerProps) {
  const from = useMarkerFraction(span.from)
  const to = useMarkerFraction(span.to)
  const label = { arc, inset: span.ramps ? RAMP_LABEL_INSET : LABEL_INSET }

  return (
    <>
      {span.ramps ? (
        <AlertRamp arc={arc} from={from} to={to} detailed={detailed} />
      ) : (
        <AlertTick arc={arc} fraction={from} />
      )}
      {labelFont && fromLabel ? (
        <AlertLabel {...label} fraction={from} text={fromLabel} font={labelFont} />
      ) : null}
      {labelFont && toLabel ? (
        <AlertLabel {...label} fraction={to} text={toLabel} font={labelFont} />
      ) : null}
    </>
  )
}

interface AlertMarkersProps {
  arc: Arc
  alerts: DualGaugeAlert[]
  min?: number
  max: number
  alertAbove?: boolean
  labelFont?: SkFont | null
  detailed?: boolean
}

export function AlertMarkers({
  arc,
  alerts,
  min = 0,
  max,
  alertAbove = true,
  labelFont = null,
  detailed = false,
}: AlertMarkersProps) {
  const alertArc = useMemo(() => (alertAbove ? arc : reverseArc(arc)), [arc, alertAbove])
  const spans = alerts.map((alert) =>
    alertSpan(alert, (value) => {
      const fraction = normalizeFraction(value, min, max)
      return alertAbove ? fraction : 1 - fraction
    }),
  )
  const glow = alertGlowSpan(spans)
  const legible = legibleAlertLabels(spans)

  return (
    <Group opacity={detailed ? 1 : SUBTLE_OPACITY}>
      {glow ? <AlertGlow arc={alertArc} span={glow} /> : null}
      {alerts.map((alert, index) => {
        const { label, labelMax } = alert
        const flipped = !alertAbove && spans[index].ramps
        return (
          <AlertMarker
            key={alert.id}
            arc={alertArc}
            span={spans[index]}
            fromLabel={legible[index].from ? (flipped ? labelMax : label) : undefined}
            toLabel={legible[index].to ? (flipped ? label : labelMax) : undefined}
            labelFont={labelFont}
            detailed={detailed}
          />
        )
      })}
    </Group>
  )
}

const UNIT_GAP = 2

export interface GaugeReadoutBox {
  x: number
  y: number
  width: number
  height: number
}

interface GaugeReadoutProps {
  text: DerivedValue<string>
  color: SharedValue<string> | string
  unit: string
  box: GaugeReadoutBox
  valueSize: number
  valueLineHeight: number
  unitSize: number
}

export function GaugeReadout({
  text,
  color,
  unit,
  box,
  valueSize,
  valueLineHeight,
  unitSize,
}: GaugeReadoutProps) {
  const neutral = useResolvedNeutralColors()
  const unitFont = useSkiaFont('500', unitSize)
  const unitLineHeight = Math.ceil(unitSize * TEXT_LINE_RATIO)
  const top = box.y + (box.height - (valueLineHeight + UNIT_GAP + unitLineHeight)) / 2

  const unitOrigin = useMemo(() => {
    if (!unitFont) return null
    const { ascent, descent } = unitFont.getMetrics()
    return {
      x: box.x + (box.width - textAdvanceWidth(unitFont, unit)) / 2,
      y: top + valueLineHeight + UNIT_GAP + unitLineHeight / 2 - (ascent + descent) / 2,
    }
  }, [unitFont, unit, box.x, box.width, top, valueLineHeight, unitLineHeight])

  return (
    <>
      <MonoText
        text={text}
        size={valueSize}
        color={color}
        align="center"
        x={box.x}
        y={top}
        width={box.width}
        height={valueLineHeight}
      />
      {unitOrigin && unitFont ? (
        <SkiaText
          x={unitOrigin.x}
          y={unitOrigin.y}
          text={unit}
          font={unitFont}
          color={neutral.textMuted}
        />
      ) : null}
    </>
  )
}
