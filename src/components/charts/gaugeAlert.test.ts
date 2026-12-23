import { describe, expect, test } from 'bun:test'

import {
  alertGlowSpan,
  alertSpan,
  legibleAlertLabels,
  type DualGaugeAlert,
} from '@/components/charts/gaugeAlert'

const rising = (value: number) => value / 100
const falling = (value: number) => 1 - value / 100
const alert = (threshold: number, rest: Partial<DualGaugeAlert> = {}): DualGaugeAlert => ({
  id: String(threshold),
  threshold,
  thresholdMax: null,
  ...rest,
})
const glow = (alerts: DualGaugeAlert[], shareOf = rising) =>
  alertGlowSpan(alerts.map((it) => alertSpan(it, shareOf)))

describe('alertGlowSpan', () => {
  test('grows between the thresholds and holds past a repeating one', () => {
    expect(glow([alert(75), alert(50, { repeats: true })])).toEqual({
      start: 0.5,
      full: 0.75,
      end: 1,
    })
  })

  test('grows over a range and holds past its ceiling', () => {
    expect(glow([alert(50, { thresholdMax: 75 })])).toEqual({ start: 0.5, full: 0.75, end: 1 })
  })

  test('stops at the last threshold when nothing keeps sounding', () => {
    expect(glow([alert(25), alert(75)])).toEqual({ start: 0.25, full: 0.75, end: 0.75 })
  })

  test('grows towards the low end when alerts fire on the way down', () => {
    expect(glow([alert(50), alert(25)], falling)).toEqual({ start: 0.5, full: 0.75, end: 0.75 })
    expect(glow([alert(25, { thresholdMax: 50 })], falling)).toEqual({
      start: 0.5,
      full: 0.75,
      end: 1,
    })
  })

  test('is absent for a single one-shot alert', () => {
    expect(glow([alert(50)])).toBeNull()
    expect(glow([])).toBeNull()
  })
})

describe('legibleAlertLabels', () => {
  const labels = (...alerts: DualGaugeAlert[]) =>
    legibleAlertLabels(alerts.map((it) => alertSpan(it, rising)))

  test('hides the labels that would overlap one listed earlier', () => {
    expect(
      labels(alert(72, { thresholdMax: 90 }), alert(70, { thresholdMax: 80 }), alert(90)),
    ).toEqual([
      { from: true, to: true },
      { from: false, to: true },
      { from: false, to: false },
    ])
  })

  test('keeps neighbours that have room', () => {
    expect(labels(alert(10), alert(5)).every(({ from }) => from)).toBe(true)
  })
})
