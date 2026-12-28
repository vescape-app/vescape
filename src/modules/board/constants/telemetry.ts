import { theme, type TelemetryColorName, type ThemeColor } from '@/constants/theme'
import { formatRounded, type QuantityFormat } from '@/helpers/units'

interface TelemetryMetricDefinition extends QuantityFormat {
  label: string
  shortLabel?: string
  colorName: TelemetryColorName
  chartRange: { min: number; max: number }
  minSpan: number
  hotRange?: { start: number; end: number }
  statKeys?: readonly string[]
  controlId?: string
  historyKey?: string
  liveKey?: string
  abs?: boolean
}

const definitions = {
  speed: {
    label: 'Speed',
    quantity: 'speed',
    unit: 'km/h',
    colorName: 'speed',
    decimals: 0,
    chartRange: { min: 0, max: 50 },
    minSpan: 10,
    hotRange: { start: 30, end: 40 },
    statKeys: ['avg_speed', 'max_speed'],
    controlId: 'speed',
    historyKey: 'speed',
    abs: true,
  },
  duty: {
    label: 'Duty cycle',
    shortLabel: 'Duty',
    unit: '%',
    colorName: 'duty',
    decimals: 0,
    chartRange: { min: 0, max: 100 },
    minSpan: 20,
    hotRange: { start: 60, end: 80 },
    statKeys: ['max_duty'],
    controlId: 'duty',
    historyKey: 'duty',
  },
  motorCurrent: {
    label: 'Motor current',
    unit: 'A',
    colorName: 'motorCurrent',
    decimals: 0,
    chartRange: { min: -300, max: 300 },
    minSpan: 20,
    hotRange: { start: 35, end: 55 },
    controlId: 'motor-current',
    historyKey: 'motorCurrent',
  },
  battCurrent: {
    label: 'Battery current',
    unit: 'A',
    colorName: 'battCurrent',
    decimals: 0,
    chartRange: { min: -300, max: 300 },
    minSpan: 20,
    hotRange: { start: 25, end: 45 },
    controlId: 'batt-current',
    historyKey: 'batteryCurrent',
    liveKey: 'batteryCurrent',
  },
  battVoltage: {
    label: 'Battery voltage',
    shortLabel: 'Battery',
    unit: 'V',
    colorName: 'battVoltage',
    decimals: 1,
    chartRange: { min: 0, max: 100 },
    minSpan: 5,
    controlId: 'battery',
    historyKey: 'battery',
    liveKey: 'batteryVoltage',
  },
  batteryPercent: {
    label: 'Battery',
    unit: '%',
    colorName: 'battVoltage',
    decimals: 0,
    chartRange: { min: 0, max: 100 },
    minSpan: 20,
  },
  motorTemp: {
    label: 'Motor temp',
    shortLabel: 'Motor',
    quantity: 'temperature',
    unit: '°C',
    colorName: 'motorTemp',
    decimals: 0,
    chartRange: { min: 0, max: 100 },
    minSpan: 30,
    hotRange: { start: 70, end: 90 },
    controlId: 'motor-temp',
    historyKey: 'tempMotor',
  },
  controllerTemp: {
    label: 'Controller temp',
    shortLabel: 'Ctrl',
    quantity: 'temperature',
    unit: '°C',
    colorName: 'controllerTemp',
    decimals: 0,
    chartRange: { min: 0, max: 100 },
    minSpan: 30,
    hotRange: { start: 60, end: 80 },
    controlId: 'controller-temp',
    historyKey: 'tempController',
  },
  footpadAdc1: {
    label: 'Footpad ADC 1',
    unit: 'V',
    colorName: 'footpad1',
    decimals: 3,
    chartRange: { min: 0, max: 3.3 },
    minSpan: 0.5,
  },
  footpadAdc2: {
    label: 'Footpad ADC 2',
    unit: 'V',
    colorName: 'footpad2',
    decimals: 3,
    chartRange: { min: 0, max: 3.3 },
    minSpan: 0.5,
  },
  pitch: {
    label: 'Pitch',
    unit: '°',
    colorName: 'pitch',
    decimals: 1,
    chartRange: { min: -15, max: 15 },
    minSpan: 20,
  },
  roll: {
    label: 'Roll',
    unit: '°',
    colorName: 'roll',
    decimals: 1,
    chartRange: { min: -15, max: 15 },
    minSpan: 20,
  },
  balancePitch: {
    label: 'Balance pitch',
    unit: '°',
    colorName: 'balancePitch',
    decimals: 1,
    chartRange: { min: -15, max: 15 },
    minSpan: 20,
  },
} as const satisfies Record<string, TelemetryMetricDefinition>

type Definitions = typeof definitions
type AliasOf<Field extends string> = {
  [Key in keyof Definitions]: Definitions[Key] extends Record<Field, infer Alias> ? Alias : never
}[keyof Definitions]

export type TelemetryKey = keyof Definitions
export type ControlMetricId = AliasOf<'controlId'>
export type TelemetryHistoryKey = AliasOf<'historyKey'>
export type LiveSeriesKey = {
  [Key in TelemetryKey]: Definitions[Key] extends { liveKey: infer Alias } ? Alias : Key
}[TelemetryKey]

export interface TelemetryMetricConfig extends Omit<TelemetryMetricDefinition, 'abs'> {
  shortLabel: string
  color: ThemeColor
  controlId?: ControlMetricId
  historyKey?: TelemetryHistoryKey
  liveKey: LiveSeriesKey
  format: (value: number) => string
  formatWithUnit: (value: number) => string
}

function defineMetric([key, { abs, ...definition }]: [string, TelemetryMetricDefinition]): [
  string,
  TelemetryMetricConfig,
] {
  const format = (value: number) =>
    formatRounded(abs ? Math.abs(value) : value, definition.decimals)
  return [
    key,
    {
      shortLabel: definition.label,
      liveKey: key,
      ...definition,
      color: theme.telemetry[definition.colorName],
      format,
      formatWithUnit: (value: number) => `${format(value)} ${definition.unit}`,
    } as TelemetryMetricConfig,
  ]
}

export const telemetry = Object.fromEntries(Object.entries(definitions).map(defineMetric)) as {
  [Key in TelemetryKey]: TelemetryMetricConfig &
    Pick<
      Definitions[Key],
      keyof Definitions[Key] & ('controlId' | 'historyKey' | 'liveKey' | 'hotRange')
    >
}

const metricsBy = (alias: 'controlId' | 'historyKey') =>
  Object.fromEntries(
    Object.values(telemetry).flatMap((metric) => (metric[alias] ? [[metric[alias], metric]] : [])),
  )

export const telemetryByControlId: Partial<Record<string, TelemetryMetricConfig>> =
  metricsBy('controlId')

export const telemetryByHistoryKey = metricsBy('historyKey') as Record<
  TelemetryHistoryKey,
  TelemetryMetricConfig
>

/**
 * @parity /modules/vescape-core/ios/watch/WatchGauge.swift `tempMin`
 * @parity /watch/wearos/src/main/java/app/vescape/wear/FrameGauges.kt `TEMP_MIN`
 */
export const RIM_TEMP_RANGE = { min: 20, max: 100 } as const

export const HUD_ARC_EDGE_INSET = 12

export const HUD_IDLE_GLYPH_COLOR = theme.alpha(theme.palette.slate.textDim, 0.4)
