import { accentColors, theme } from '@/constants/theme'
import { dutyPercent } from '@/helpers/format'
import {
  telemetryByHistoryKey,
  type TelemetryHistoryKey,
} from '@/modules/board/constants/telemetry'
import type { TelemetrySample } from '@/modules/history/store/historyStore'

export type HistoryMetricKey = TelemetryHistoryKey

export interface MetricColorRange {
  min: number
  max: number
  baseColor: string
  hotColor: string
}

export interface MetricHotRange {
  start: number
  end: number
}

export type HistoryMetricHotRanges = Partial<Record<HistoryMetricKey, MetricHotRange>>

export const DEFAULT_HISTORY_METRIC_HOT_RANGES: HistoryMetricHotRanges = Object.fromEntries(
  Object.entries(telemetryByHistoryKey).flatMap(([key, { hotRange }]) =>
    hotRange ? [[key, hotRange]] : [],
  ),
)

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function parseHexColor(color: string): [number, number, number] | null {
  const hex = color.startsWith('#') ? color.slice(1) : color
  if (hex.length !== 6) return null
  const value = Number.parseInt(hex, 16)
  if (!Number.isFinite(value)) return null
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

function toHexChannel(value: number): string {
  return Math.round(value).toString(16).padStart(2, '0')
}

function interpolateHexColor(from: string, to: string, amount: number): string {
  const fromRgb = parseHexColor(from)
  const toRgb = parseHexColor(to)
  if (!fromRgb || !toRgb) return amount >= 1 ? to : from
  const t = clamp01(amount)
  return `#${fromRgb
    .map((channel, index) => channel + (toRgb[index] - channel) * t)
    .map(toHexChannel)
    .join('')}`
}

export function getTelemetrySampleMetricValue(
  sample: TelemetrySample,
  metric: HistoryMetricKey,
): number | null {
  switch (metric) {
    case 'speed':
      return sample.speedKmh
    case 'duty':
      return dutyPercent(sample.dutyCycle, false)
    case 'battery':
      return sample.batteryVoltage
    case 'tempMotor':
      return sample.tempMotor
    case 'tempController':
      return sample.tempMosfet
    case 'motorCurrent':
      return sample.motorCurrent
    case 'batteryCurrent':
      return sample.batteryCurrent
  }
}

export function makeMetricColorRange(
  baseColor: string,
  hotRange: MetricHotRange | null | undefined,
  hotColor = accentColors.dark.red.color,
): MetricColorRange | null {
  if (!hotRange) return null
  const min = Math.min(hotRange.start, hotRange.end)
  const max = Math.max(hotRange.start, hotRange.end)
  if (min === max) return null
  return { min, max, baseColor, hotColor }
}

function isFiniteHotRange(value: MetricHotRange | undefined): value is MetricHotRange {
  return (
    value != null &&
    Number.isFinite(value.start) &&
    Number.isFinite(value.end) &&
    value.start !== value.end
  )
}

export function getHistoryMetricHotRange(
  metric: HistoryMetricKey,
  hotRanges: HistoryMetricHotRanges = DEFAULT_HISTORY_METRIC_HOT_RANGES,
  enabled = true,
): MetricHotRange | null {
  if (!enabled) return null
  const range = hotRanges[metric]
  return isFiniteHotRange(range) ? range : null
}

export function getHistoryMetricColorRange(
  metric: HistoryMetricKey,
  baseColor: string,
  hotRanges?: HistoryMetricHotRanges,
  enabled = true,
  hotColor = accentColors.dark.red.color,
): MetricColorRange | null {
  return makeMetricColorRange(
    baseColor,
    getHistoryMetricHotRange(metric, hotRanges, enabled),
    hotColor,
  )
}

export function getMetricRampColor(value: number, range: MetricColorRange | null): string {
  if (!range) return theme.palette.slate.textSecondary
  const span = range.max - range.min
  if (span <= 0) return range.baseColor
  const normalized = clamp01((value - range.min) / span)
  if (normalized <= 0) return range.baseColor
  return interpolateHexColor(range.baseColor, range.hotColor, normalized)
}
