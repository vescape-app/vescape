import { useRef } from 'react'

import type { VirtualBoardState } from '../../control.ts'

export type MetricKey =
  | 'speed'
  | 'duty'
  | 'motorA'
  | 'battA'
  | 'volts'
  | 'soc'
  | 'ctrl'
  | 'motor'
  | 'pitch'
  | 'roll'
  | 'cellmin'

type Metric = {
  label: string
  unit: string
  digits: number
  get: (state: VirtualBoardState) => number
  tone?: (value: number) => Tone
}

export type Tone = '' | 'warn' | 'bad'

const above = (warn: number, bad: number) => (value: number) =>
  value >= bad ? 'bad' : value >= warn ? 'warn' : ''

export const METRICS: Record<MetricKey, Metric> = {
  speed: { label: 'speed', unit: 'km/h', digits: 1, get: (s) => s.ride.speedKmh },
  duty: { label: 'duty', unit: '%', digits: 0, get: (s) => s.ride.dutyPct, tone: above(80, 95) },
  motorA: { label: 'motor', unit: 'A', digits: 1, get: (s) => s.ride.motorCurrentA },
  battA: { label: 'battery', unit: 'A', digits: 1, get: (s) => s.ride.batteryCurrentA },
  volts: { label: 'pack', unit: 'V', digits: 1, get: (s) => s.ride.batteryVoltageV },
  soc: {
    label: 'SoC',
    unit: '%',
    digits: 1,
    get: (s) => s.ride.soc * 100,
    tone: (value) => (value < 10 ? 'bad' : value < 20 ? 'warn' : ''),
  },
  ctrl: {
    label: 'controller',
    unit: '°C',
    digits: 1,
    get: (s) => s.ride.mosfetTempC,
    tone: above(60, 75),
  },
  motor: {
    label: 'motor',
    unit: '°C',
    digits: 1,
    get: (s) => s.ride.motorTempC,
    tone: above(80, 100),
  },
  pitch: {
    label: 'pitch',
    unit: '°',
    digits: 1,
    get: (s) => s.ride.pitchDeg,
    tone: (value) => above(10, 20)(Math.abs(value)),
  },
  roll: {
    label: 'roll',
    unit: '°',
    digits: 1,
    get: (s) => s.ride.rollDeg,
    tone: (value) => above(15, 30)(Math.abs(value)),
  },
  cellmin: {
    label: 'min cell',
    unit: 'V',
    digits: 3,
    get: (s) => Math.min(...s.ride.cellVoltages),
    tone: (value) => (value < 3.2 ? 'bad' : value < 3.4 ? 'warn' : ''),
  },
}

export const METRIC_KEYS = Object.keys(METRICS) as MetricKey[]

export type Sample = { atMs: number; values: number[] }

const HISTORY_MS = 10 * 60 * 1000

export function useHistory(state: VirtualBoardState | null): Sample[] {
  const history = useRef<Sample[]>([])
  const seen = useRef<VirtualBoardState | null>(null)
  if (state && seen.current !== state) {
    seen.current = state
    const atMs = Date.now()
    history.current.push({ atMs, values: METRIC_KEYS.map((key) => METRICS[key].get(state)) })
    const cutoff = atMs - HISTORY_MS
    if (history.current[0].atMs < cutoff) {
      const keep = history.current.findIndex((sample) => sample.atMs >= cutoff)
      history.current.splice(0, keep)
    }
  }
  return history.current
}

function firstAt(history: Sample[], atMs: number): number {
  let low = 0
  let high = history.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (history[mid].atMs < atMs) low = mid + 1
    else high = mid
  }
  return low
}

export function Spark(props: {
  history: Sample[]
  metric: MetricKey
  fromMs: number
  toMs: number
  width: number
  height: number
  className?: string
}) {
  const index = METRIC_KEYS.indexOf(props.metric)
  const start = firstAt(props.history, props.fromMs)
  const end = firstAt(props.history, props.toMs + 1)
  const span = Math.max(1, props.toMs - props.fromMs)
  const step = Math.max(1, Math.floor((end - start) / 160))
  let min = Infinity
  let max = -Infinity
  for (let i = start; i < end; i += step) {
    const value = props.history[i].values[index]
    min = Math.min(min, value)
    max = Math.max(max, value)
  }
  if (max - min < 1e-6) {
    min -= 1
    max += 1
  }
  const points: string[] = []
  let lastX = 0
  let lastY = 0
  for (let i = start; i < end; i += step) {
    const sample = props.history[i]
    lastX = ((sample.atMs - props.fromMs) / span) * props.width
    lastY = props.height - 2 - ((sample.values[index] - min) / (max - min)) * (props.height - 4)
    points.push(`${lastX.toFixed(1)},${lastY.toFixed(1)}`)
  }
  return (
    <svg
      className={props.className}
      width={props.width}
      height={props.height}
      viewBox={`0 0 ${props.width} ${props.height}`}
    >
      {min < 0 && max > 0 ? (
        <line
          x1="0"
          x2={props.width}
          y1={props.height - 2 - ((0 - min) / (max - min)) * (props.height - 4)}
          y2={props.height - 2 - ((0 - min) / (max - min)) * (props.height - 4)}
          className="opus-spark-zero"
        />
      ) : null}
      <polyline points={points.join(' ')} className="opus-spark-line" />
      {points.length ? <circle cx={lastX} cy={lastY} r="2" className="opus-spark-dot" /> : null}
    </svg>
  )
}

export function formatMetric(key: MetricKey, state: VirtualBoardState): string {
  const metric = METRICS[key]
  return `${metric.get(state).toFixed(metric.digits)}${metric.unit === '%' || metric.unit.startsWith('°') ? '' : ' '}${metric.unit}`
}

export function metricTone(key: MetricKey, state: VirtualBoardState): Tone {
  const metric = METRICS[key]
  return metric.tone ? metric.tone(metric.get(state)) : ''
}

export async function launchApp(target: 'android' | 'ios'): Promise<string> {
  const response = await fetch(`/api/launch/${target}`, { method: 'POST' })
  const body = (await response.json()) as { launched?: string[]; error?: string }
  return body.error ?? `opened on ${body.launched?.join(', ')}`
}

export async function copyAppLink(state: VirtualBoardState): Promise<string> {
  const link = state.links.lan ?? state.links.local
  await navigator.clipboard.writeText(link)
  return `copied ${link}`
}

export const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))

export const isPoll = (command: string) => command === 'ALLDATA' || command === 'BMS_VALUES'
