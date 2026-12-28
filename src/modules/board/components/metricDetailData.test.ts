import { expect, test } from 'bun:test'

import { formatReadout, presentQuantity } from '@/helpers/units'
import {
  buildMetricChart,
  toChartBands,
  toChartSeries,
} from '@/modules/board/components/metricDetailData'
import { telemetry } from '@/modules/board/constants/telemetry'

test('toChartSeries splits live samples into parallel arrays', () => {
  const series = toChartSeries([
    { ts: 1_000, value: 12 },
    { ts: 2_000, value: 18 },
  ])

  expect(series).toEqual({ ts: [1_000, 2_000], vs: [12, 18] })
})

test('toChartSeries drops samples older than the live window', () => {
  const series = toChartSeries(
    [
      { ts: 1_000, value: 1 },
      { ts: 5_000, value: 2 },
      { ts: 9_000, value: 3 },
    ],
    5_000,
  )

  expect(series).toEqual({ ts: [5_000, 9_000], vs: [2, 3] })
})

test('toChartBands colors free-spin stretches apart from the rest', () => {
  const bands = toChartBands([
    { startMs: 0, endMs: 1, reason: 'free_spin' },
    { startMs: 2, endMs: 3, reason: 'low_speed' },
  ])

  expect(bands).toHaveLength(2)
  expect(bands?.[0].color).not.toBe(bands?.[1].color)
  expect(bands?.every((band) => band.fill === 'floor')).toBe(true)
})

test('unit presentation preserves samples, thresholds, ranges, and chart identity', () => {
  const data = { ts: [1000, 2000], vs: [16.09344, 32.18688] }
  const range = { min: 0, max: 50 }
  const thresholds = [40]
  const imperial = { distanceUnit: 'mi', temperatureUnit: 'fahrenheit' } as const
  const speed = buildMetricChart(
    { key: 'speed', metric: telemetry.speed, data, range, thresholds },
    imperial,
  )
  expect(speed.series[0].data).toBe(data)
  expect(speed.left.range).toBe(range)
  expect(speed.thresholds).toBe(thresholds)
  expect(speed.key).toBe('speed')
  expect(speed.series[0].unit).toBe('mph')
  expect(speed.left.displayScale).toBe(speed.series[0].displayScale)
  expect(data.vs[0] * speed.series[0].displayScale!).toBeCloseTo(10)
  expect(formatReadout(16.09344, presentQuantity(telemetry.speed, imperial))).toBe('10')

  const temperature = buildMetricChart(
    { key: 'motorTemp', metric: telemetry.motorTemp, data, range },
    imperial,
  )
  expect(temperature.series[0].unit).toBe('°F')
  expect(temperature.left).toEqual({ range, displayScale: 1.8, displayOffset: 32 })
})

test('a secondary metric gets its own right axis and unit', () => {
  const data = { ts: [1000], vs: [50] }
  const chart = buildMetricChart(
    {
      key: 'batteryPercent',
      metric: telemetry.batteryPercent,
      data,
      range: { min: 0, max: 100 },
      secondary: {
        key: 'batteryVoltage',
        metric: telemetry.battVoltage,
        data,
        range: { min: 40, max: 84 },
      },
    },
    { distanceUnit: 'km', temperatureUnit: 'celsius' },
  )
  expect(chart.right?.range).toEqual({ min: 40, max: 84 })
  expect(chart.series.map(({ axis, unit, decimals }) => ({ axis, unit, decimals }))).toEqual([
    { axis: undefined, unit: '%', decimals: 0 },
    { axis: 'right', unit: 'V', decimals: 1 },
  ])
})
