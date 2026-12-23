export interface DualGaugeAlert {
  id: string
  threshold: number
  thresholdMax: number | null
  repeats?: boolean
  label?: string
  labelMax?: string
}

export interface AlertSpan {
  from: number
  to: number
  ramps: boolean
  holds: boolean
}

export function alertSpan(alert: DualGaugeAlert, shareOf: (value: number) => number): AlertSpan {
  const a = shareOf(alert.threshold)
  const b = shareOf(alert.thresholdMax ?? alert.threshold)
  const ramps = a !== b
  return {
    from: Math.min(a, b),
    to: Math.max(a, b),
    ramps,
    holds: ramps || alert.repeats === true,
  }
}

const LABEL_MIN_GAP_SHARE = 0.04

export function legibleAlertLabels(spans: readonly AlertSpan[]): { from: boolean; to: boolean }[] {
  const placed: number[] = []
  const place = (share: number) => {
    if (placed.some((other) => Math.abs(other - share) < LABEL_MIN_GAP_SHARE)) return false
    placed.push(share)
    return true
  }
  return spans.map(({ from, to, ramps }) => ({ from: place(from), to: ramps && place(to) }))
}

export interface AlertGlowSpan {
  start: number
  full: number
  end: number
}

export function alertGlowSpan(spans: readonly AlertSpan[]): AlertGlowSpan | null {
  if (spans.length === 0) return null
  const start = Math.min(...spans.map((span) => span.from))
  const full = Math.max(...spans.map((span) => span.to))
  const end = spans.some((span) => span.holds) ? 1 : full
  return end > start ? { start, full, end } : null
}
