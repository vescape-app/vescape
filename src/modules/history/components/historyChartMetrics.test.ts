import { expect, test } from 'bun:test'

import { presentQuantity, type UnitPreferences } from '@/helpers/units'
import {
  ALL_CHART_METRICS,
  EXTRA_CHART_METRICS,
  PANEL_CHART_METRICS,
  OPTIONAL_CHART_METRICS,
  toggleOptionalChartMetric,
  type ChartToggleMetric,
} from '@/modules/history/components/historyChartMetrics'

test('optional chart tabs keep the requested order', () => {
  expect(OPTIONAL_CHART_METRICS.map((metric) => metric.key)).toEqual([
    'duty',
    'battery',
    'tempMotor',
    'tempController',
    'motorCurrent',
    'batteryCurrent',
  ])
})

test('toggling an optional metric adds and removes it', () => {
  const enabledDuty = toggleOptionalChartMetric(new Set<ChartToggleMetric>(), 'duty')
  expect(enabledDuty.has('duty')).toBe(true)

  const enabledBattery = toggleOptionalChartMetric(enabledDuty, 'battery')
  expect(enabledBattery.has('battery')).toBe(true)

  const disabledDuty = toggleOptionalChartMetric(enabledBattery, 'duty')
  expect(disabledDuty.has('duty')).toBe(false)
})

test('chart-only metrics stay out of the map-colourable set', () => {
  const mapKeys = new Set<string>(OPTIONAL_CHART_METRICS.map((metric) => metric.key))
  for (const metric of EXTRA_CHART_METRICS) expect(mapKeys.has(metric.key)).toBe(false)
})

test('toggling a chart-only metric works alongside a map metric', () => {
  const enabled = toggleOptionalChartMetric(
    toggleOptionalChartMetric(new Set<ChartToggleMetric>(), 'duty'),
    'altitude',
  )
  expect(enabled.has('duty')).toBe(true)
  expect(enabled.has('altitude')).toBe(true)
})

test('the ride panel offers speed and a short list, the full-screen page offers everything', () => {
  expect(PANEL_CHART_METRICS.map((metric) => metric.key)).toEqual([
    'speed',
    'duty',
    'battery',
    'tempMotor',
    'tempController',
  ])
  expect(ALL_CHART_METRICS.length).toBe(
    1 + OPTIONAL_CHART_METRICS.length + EXTRA_CHART_METRICS.length,
  )
})

test('chart axes and scrubs share selected speed, length and temperature units', () => {
  const present = (key: ChartToggleMetric, preferences: UnitPreferences) => {
    const { unit, displayScale, displayOffset } = presentQuantity(
      ALL_CHART_METRICS.find((metric) => metric.key === key)!,
      preferences,
    )
    return { unit, displayScale, displayOffset }
  }
  const metric = { distanceUnit: 'km', temperatureUnit: 'celsius' } as const
  const imperial = { distanceUnit: 'mi', temperatureUnit: 'fahrenheit' } as const

  const speed = present('speed', imperial)
  expect(speed.unit).toBe('mph')
  expect(40 * speed.displayScale).toBeCloseTo(24.8548476895)
  expect(present('speed', metric)).toEqual({ unit: 'km/h', displayScale: 1, displayOffset: 0 })
  for (const key of ['altitude', 'gpsAccuracy'] as const) {
    const length = present(key, imperial)
    expect(length.unit).toBe('ft')
    expect(1000 * length.displayScale).toBeCloseTo(3280.839895)
    expect(present(key, metric)).toEqual({ unit: 'm', displayScale: 1, displayOffset: 0 })
  }
  for (const key of ['tempMotor', 'tempController'] as const) {
    expect(present(key, imperial)).toEqual({ unit: '°F', displayScale: 1.8, displayOffset: 32 })
    expect(present(key, metric)).toEqual({ unit: '°C', displayScale: 1, displayOffset: 0 })
  }
})
