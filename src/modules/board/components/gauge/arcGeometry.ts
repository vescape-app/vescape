import { Skia, type SkPath } from '@shopify/react-native-skia'

export interface Arc {
  cx: number
  cy: number
  r: number
  from: number
  to: number
}

export const STROKE = 1

export function clamp01(f: number) {
  'worklet'
  return Math.min(1, Math.max(0, f))
}

export function normalizeFraction(value: number, min: number, max: number) {
  'worklet'
  const span = max - min
  if (span <= 0) return 0
  return clamp01((value - min) / span)
}

export function polar(arc: Arc, r: number, f: number) {
  'worklet'
  const angle = arc.from + (arc.to - arc.from) * f
  return { x: arc.cx + r * Math.cos(angle), y: arc.cy - r * Math.sin(angle) }
}

function sweepFlag(arc: Arc) {
  'worklet'
  return arc.to < arc.from ? 1 : 0
}

export function arcRangePath(arc: Arc, fromFraction: number, toFraction: number, r = arc.r) {
  'worklet'
  const from = clamp01(fromFraction)
  const to = clamp01(toFraction)
  if (to <= from) return ''
  const start = polar(arc, r, from)
  const end = polar(arc, r, to)
  return `M ${start.x} ${start.y} A ${r} ${r} 0 0 ${sweepFlag(arc)} ${end.x} ${end.y}`
}

export function arcPath(arc: Arc, fraction: number, r = arc.r) {
  'worklet'
  return arcRangePath(arc, 0, fraction, r)
}

export function skiaAngleDeg(arc: Arc, fraction: number) {
  'worklet'
  const deg = (-(arc.from + (arc.to - arc.from) * clamp01(fraction)) * 180) / Math.PI
  return Math.max(arc.from, arc.to) > 0 ? deg + 360 : deg
}

export function wedgePath(arc: Arc, fraction: number, r = arc.r) {
  'worklet'
  const c = clamp01(fraction)
  if (c <= 0) return ''
  const start = polar(arc, r, 0)
  const end = polar(arc, r, c)
  return `M ${arc.cx} ${arc.cy} L ${start.x} ${start.y} A ${r} ${r} 0 0 ${sweepFlag(arc)} ${end.x} ${end.y} Z`
}

export function rangeWedgePath(arc: Arc, fromFraction: number, toFraction: number) {
  'worklet'
  const from = clamp01(fromFraction)
  const to = clamp01(toFraction)
  if (to <= from) return ''
  const r = arc.r - STROKE / 2
  const start = polar(arc, r, from)
  const end = polar(arc, r, to)
  return `M ${arc.cx} ${arc.cy} L ${start.x} ${start.y} A ${r} ${r} 0 0 ${sweepFlag(arc)} ${end.x} ${end.y} Z`
}

export function svgPath(d: string): SkPath {
  'worklet'
  return Skia.Path.MakeFromSVGString(d) ?? Skia.Path.Make()
}

export function segmentPath(x1: number, y1: number, x2: number, y2: number): SkPath {
  'worklet'
  return Skia.PathBuilder.Make().moveTo(x1, y1).lineTo(x2, y2).detach()
}

export function radialTickPath(arc: Arc, fraction: number, inset: number, outset?: number) {
  'worklet'
  const out = outset ?? STROKE / 2
  const inner = polar(arc, arc.r - inset, fraction)
  const outer = polar(arc, arc.r + out, fraction)
  return segmentPath(inner.x, inner.y, outer.x, outer.y)
}

export function reverseArc(arc: Arc): Arc {
  return { ...arc, from: arc.to, to: arc.from }
}

const RAMP_TICKS_MIN = 5
const RAMP_TICK_SPACING_RAD = 0.017
const RAMP_TICK_CROWDING = 0.25
const RAMP_TICK_MIN = 0.03
const RAMP_TICK_MAX = 0.075
const RAMP_TICK_INSET = 0.018
const RAMP_END_GAP_RAD = 0.03
const RAMP_END_GAP_MAX_SHARE = 0.15

export function alertRampPath(arc: Arc, from: number, to: number): SkPath {
  'worklet'
  const builder = Skia.PathBuilder.Make()
  if (to <= from) return builder.detach()
  const outerR = arc.r * (1 - RAMP_TICK_INSET)
  const sweepRad = Math.abs(arc.to - arc.from)
  const gap = Math.min(RAMP_END_GAP_RAD / sweepRad, (to - from) * RAMP_END_GAP_MAX_SHARE)
  const first = from + gap
  const last = to - gap
  const spanRad = sweepRad * (last - first)
  const count = Math.max(RAMP_TICKS_MIN, Math.round(spanRad / RAMP_TICK_SPACING_RAD) + 1)
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1)
    const fraction = first + (last - first) * t * (1 + RAMP_TICK_CROWDING * (1 - t))
    const length = arc.r * (RAMP_TICK_MIN + (RAMP_TICK_MAX - RAMP_TICK_MIN) * t)
    const outer = polar(arc, outerR, fraction)
    const inner = polar(arc, outerR - length, fraction)
    builder.moveTo(outer.x, outer.y).lineTo(inner.x, inner.y)
  }
  return builder.detach()
}
