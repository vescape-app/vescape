import { presentQuantity, type QuantityFormat, type UnitPreferences } from '@/helpers/units'
import type { ExcludedRange } from '@/components/charts/chartMath'
import type {
  ChartBand,
  ChartColorRamp,
  ChartSeriesData,
  ChartSpec,
  ChartYRange,
} from '@/components/charts/line/types'
import { theme, type ThemeColor } from '@/constants/theme'
import type { LiveMetricPoint } from '@/modules/board/hooks/useLiveMetric'

export function toChartSeries(
  samples: readonly LiveMetricPoint[],
  windowMs?: number,
): ChartSeriesData {
  const cutoff = windowMs ? (samples.at(-1)?.ts ?? 0) - windowMs : Number.NEGATIVE_INFINITY
  const ts: number[] = []
  const vs: number[] = []
  for (const sample of samples) {
    if (sample.ts < cutoff) continue
    ts.push(sample.ts)
    vs.push(sample.value)
  }
  return { ts, vs }
}

function exclusionColor(reason: string): ThemeColor {
  return reason === 'free_spin' ? theme.palette.yellow.color : theme.palette.slate.textSecondary
}

export function toChartBands(ranges: ExcludedRange[] | undefined): ChartBand[] | undefined {
  if (!ranges || ranges.length === 0) return undefined
  return ranges.map((range) => ({
    startMs: range.startMs,
    endMs: range.endMs,
    color: exclusionColor(range.reason),
    row: 0,
    fill: 'floor' as const,
  }))
}

interface ChartLine {
  key: string
  metric: QuantityFormat & { color: ThemeColor }
  data: ChartSeriesData
  range: ChartYRange
  ramp?: ChartColorRamp
}

export interface MetricChartInput extends ChartLine {
  metric: ChartLine['metric'] & { label: string; controlId?: string }
  height?: number
  bands?: ChartBand[]
  thresholds?: number[]
  secondary?: ChartLine
}

const DEFAULT_CHART_HEIGHT = 80

function buildLine({ key, metric, data, range, ramp }: ChartLine, preferences: UnitPreferences) {
  const { unit, decimals, displayScale, displayOffset } = presentQuantity(metric, preferences)
  return {
    axis: { range, displayScale, displayOffset },
    series: { key, data, color: metric.color, ramp, unit, decimals, displayScale, displayOffset },
  }
}

export function buildMetricChart(
  { height = DEFAULT_CHART_HEIGHT, bands, thresholds, secondary, ...primary }: MetricChartInput,
  preferences: UnitPreferences,
): ChartSpec {
  const left = buildLine(primary, preferences)
  const right = secondary && buildLine(secondary, preferences)
  return {
    key: primary.key,
    label: primary.metric.label,
    height,
    left: left.axis,
    right: right?.axis,
    bands,
    thresholds,
    series: right ? [left.series, { ...right.series, axis: 'right' }] : [left.series],
  }
}
