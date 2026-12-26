import type { QuantityFormat } from '@/helpers/units'
import type { AutoRangeOptions } from '@/components/charts/chartMath'
import { theme, type ThemeColor } from '@/constants/theme'
import { telemetry, type TelemetryMetricConfig } from '@/modules/board/constants/telemetry'
import type { HistoryMetricKey } from '@/modules/history/lib/metricColorScale'

const PADDING_RATIO = 0.1

function rangeOf(
  metric: TelemetryMetricConfig,
  { includeZero = false, fixed = false } = {},
): AutoRangeOptions {
  return {
    includeZero,
    minSpan: metric.minSpan,
    paddingRatio: PADDING_RATIO,
    snap: true,
    fallbackMin: metric.chartRange.min,
    fallbackMax: metric.chartRange.max,
    baseline: fixed ? metric.chartRange : undefined,
  }
}

export type OptionalChartMetric = Exclude<HistoryMetricKey, 'speed'>

export interface ChartMetricDef<Key = ChartToggleMetric> extends QuantityFormat {
  key: Key
  label: string
  shortLabel: string
  color: ThemeColor
  range: AutoRangeOptions
  statKeys?: readonly string[]
}

function chartDef<Key extends ChartToggleMetric>(
  key: Key,
  metric: TelemetryMetricConfig,
  range?: { includeZero?: boolean; fixed?: boolean },
): ChartMetricDef<Key> {
  return { ...metric, key, range: rangeOf(metric, range) }
}

export const SPEED_CHART_DEF = chartDef('speed', telemetry.speed, {
  includeZero: true,
  fixed: true,
})

export const OPTIONAL_CHART_METRICS: readonly ChartMetricDef<OptionalChartMetric>[] = [
  chartDef('duty', telemetry.duty, { includeZero: true, fixed: true }),
  {
    ...chartDef('battery', telemetry.battVoltage),
    label: telemetry.battVoltage.shortLabel,
  },
  chartDef('tempMotor', telemetry.motorTemp),
  chartDef('tempController', telemetry.controllerTemp),
  chartDef('motorCurrent', telemetry.motorCurrent, { includeZero: true }),
  chartDef('batteryCurrent', telemetry.battCurrent, { includeZero: true }),
]

export const HISTORY_CHART_DEFS: readonly ChartMetricDef<HistoryMetricKey>[] = [
  SPEED_CHART_DEF,
  ...OPTIONAL_CHART_METRICS,
]

export type ExtraChartMetric =
  'pitch' | 'roll' | 'balancePitch' | 'footpadAdc1' | 'footpadAdc2' | 'altitude' | 'gpsAccuracy'

type ExtraChartSource = 'board' | 'gps'

interface ExtraChartMetricDef extends ChartMetricDef<ExtraChartMetric> {
  source: ExtraChartSource
}

function gpsRange(min: number, max: number, minSpan: number): AutoRangeOptions {
  return {
    minSpan,
    paddingRatio: PADDING_RATIO,
    snap: true,
    fallbackMin: min,
    fallbackMax: max,
  }
}

export const EXTRA_CHART_METRICS: readonly ExtraChartMetricDef[] = [
  { ...chartDef('pitch', telemetry.pitch), source: 'board' },
  { ...chartDef('roll', telemetry.roll), source: 'board' },
  { ...chartDef('balancePitch', telemetry.balancePitch), source: 'board' },
  {
    ...chartDef('footpadAdc1', telemetry.footpadAdc1, { includeZero: true, fixed: true }),
    source: 'board',
  },
  {
    ...chartDef('footpadAdc2', telemetry.footpadAdc2, { includeZero: true, fixed: true }),
    source: 'board',
  },
  {
    key: 'altitude',
    label: 'Altitude',
    shortLabel: 'Altitude',
    color: theme.telemetry.altitude,
    range: gpsRange(0, 100, 20),
    source: 'gps',
    quantity: 'length',
    unit: 'm',
    decimals: 0,
  },
  {
    key: 'gpsAccuracy',
    label: 'GPS accuracy',
    shortLabel: 'GPS accuracy',
    color: theme.telemetry.gpsAccuracy,
    range: gpsRange(0, 20, 10),
    source: 'gps',
    quantity: 'length',
    unit: 'm',
    decimals: 0,
  },
]

export type ChartToggleMetric = 'speed' | OptionalChartMetric | ExtraChartMetric

export const PANEL_CHART_METRICS: readonly ChartMetricDef[] = [
  SPEED_CHART_DEF,
  ...OPTIONAL_CHART_METRICS.filter(
    (metric) => metric.key !== 'motorCurrent' && metric.key !== 'batteryCurrent',
  ),
]

export const ALL_CHART_METRICS: readonly ChartMetricDef[] = [
  SPEED_CHART_DEF,
  ...OPTIONAL_CHART_METRICS,
  ...EXTRA_CHART_METRICS,
]

const HISTORY_METRIC_KEYS = new Set<string>(HISTORY_CHART_DEFS.map((def) => def.key))

export function isHistoryMetricKey(key: string): key is HistoryMetricKey {
  return HISTORY_METRIC_KEYS.has(key)
}

export function topActiveChartMetric(
  activeMetrics: ReadonlySet<ChartToggleMetric>,
): ChartToggleMetric | null {
  return ALL_CHART_METRICS.find((def) => activeMetrics.has(def.key))?.key ?? null
}

export function toggleOptionalChartMetric<T extends ChartToggleMetric>(
  activeMetrics: ReadonlySet<T>,
  metric: T,
): Set<T> {
  const next = new Set(activeMetrics)
  if (next.has(metric)) {
    next.delete(metric)
  } else {
    next.add(metric)
  }
  return next
}
