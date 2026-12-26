import { expect, test } from 'bun:test'

import { DASH } from '@/helpers/format'
import {
  METERS_PER_MILE,
  speedFromKmh,
  speedFromMps,
  speedToKmh,
  speedInputToKmh,
  formatSpeedValue,
  formatSpeedKmh,
  formatSpeedMps,
  formatDistanceMeters,
  formatRideDistanceMeters,
  formatLengthMeters,
  temperatureFromC,
  temperatureToC,
  temperatureInputToC,
  formatTemperatureValue,
  formatTemperatureC,
  formatReadout,
  presentQuantity,
  quantityInputToBase,
  type QuantityFormat,
} from './units'

test('board km/h and GPS m/s describe the same speed in either system', () => {
  for (const units of ['km', 'mi'] as const) {
    expect(speedFromMps(10, units)).toBeCloseTo(speedFromKmh(36, units))
    expect(formatSpeedMps(10, units)).toBe(formatSpeedKmh(36, units))
    expect(speedToKmh(speedFromKmh(40, units), units)).toBeCloseTo(40)
  }
  expect(formatSpeedKmh(40, 'mi', 1)).toBe('24.9 mph')
  expect(formatSpeedKmh(40, 'km')).toBe('40 km/h')
  expect(speedFromKmh(-16.09344, 'mi')).toBeCloseTo(-10)
})

test('nearby-distance boundary and ride/fixed-length policies remain distinct', () => {
  expect(formatDistanceMeters(999, 'km')).toBe('999 m')
  expect(formatDistanceMeters(1000, 'km')).toBe('1.0 km')
  expect(formatDistanceMeters(METERS_PER_MILE * 0.1 - 0.001, 'mi')).toBe('528 ft')
  expect(formatDistanceMeters(METERS_PER_MILE * 0.1, 'mi')).toBe('0.1 mi')
  expect(formatRideDistanceMeters(METERS_PER_MILE, 'mi')).toBe('1.0 mi')
  expect(formatRideDistanceMeters(0, 'mi')).toBe('0.0 mi')
  expect(formatLengthMeters(METERS_PER_MILE, 'mi')).toBe('5280 ft')
  expect(formatLengthMeters(1000, 'km')).toBe('1000 m')
})

test('input conversion retains exact untouched values and physical bounds', () => {
  const canonical = 40.2336
  expect(speedInputToKmh(speedFromKmh(canonical, 'mi'), canonical, 'mi')).toBe(canonical)
  expect(speedInputToKmh(25, 40, 'mi')).toBeCloseTo(canonical)
  expect(speedInputToKmh(-1, 40, 'mi', 5, 150)).toBe(5)
  expect(speedInputToKmh(200, 40, 'mi', 5, 150)).toBe(150)
  expect(speedInputToKmh(speedFromKmh(150, 'mi'), 40, 'mi', 5, 150)).toBe(150)
})

test('speed display precision rounds after conversion and suppresses trailing zeros', () => {
  expect(formatSpeedValue(40, 'km')).toBe('40')
  expect(formatSpeedValue(40, 'mi')).toBe('25')
  expect(formatSpeedValue(40, 'mi', 1)).toBe('24.9')
  expect(formatSpeedValue(40.2336, 'mi', 1)).toBe('25')
  expect(formatSpeedValue(0, 'mi', 1)).toBe('0')
  expect(formatSpeedValue(-40, 'mi', 1)).toBe('-24.9')
})

test('temperature conversion round-trips, formats, and clamps canonical Celsius bounds', () => {
  expect(temperatureFromC(0, 'fahrenheit')).toBe(32)
  expect(temperatureFromC(100, 'fahrenheit')).toBe(212)
  expect(temperatureToC(temperatureFromC(65, 'fahrenheit'), 'fahrenheit')).toBeCloseTo(65)
  expect(formatTemperatureValue(80, 'celsius')).toBe('80')
  expect(formatTemperatureValue(80, 'fahrenheit')).toBe('176')
  expect(formatTemperatureC(80, 'fahrenheit')).toBe('176 °F')
  expect(temperatureInputToC(temperatureFromC(62.5, 'fahrenheit'), 62.5, 'fahrenheit')).toBe(62.5)
  expect(temperatureInputToC(176, 60, 'fahrenheit', 0, 140)).toBeCloseTo(80)
  expect(temperatureInputToC(0, 60, 'fahrenheit', 0, 140)).toBe(0)
  expect(temperatureInputToC(400, 60, 'fahrenheit', 0, 140)).toBe(140)
})

test('live readouts keep the rounding riders already see', () => {
  const imperial = { distanceUnit: 'mi', temperatureUnit: 'fahrenheit' } as const
  const readouts = (format: QuantityFormat) => {
    const presentation = presentQuantity(format, imperial)
    return [-2.5, -0.3, 0, 2.5, 12.4, 22.5, 34.95, 36.21024, 62.5, 98.6]
      .map((value) => formatReadout(value, presentation))
      .join(' ')
  }
  expect(readouts({ quantity: 'speed', unit: 'km/h', decimals: 0 })).toBe(
    '-2 0 0 2 8 14 22 23 39 61',
  )
  expect(readouts({ quantity: 'temperature', unit: '°C', decimals: 0 })).toBe(
    '28 31 32 37 54 73 95 97 145 209',
  )
  expect(readouts({ unit: 'A', decimals: 0 })).toBe('-2 0 0 3 12 23 35 36 63 99')
  expect(readouts({ unit: 'V', decimals: 1 })).toBe(
    '-2.5 -0.3 0.0 2.5 12.4 22.5 35.0 36.2 62.5 98.6',
  )
})

test('a missing readout falls back to the placeholder of the caller', () => {
  const metric = { distanceUnit: 'km', temperatureUnit: 'celsius' } as const
  const presentation = presentQuantity({ unit: 'V', decimals: 3 }, metric)
  expect(presentation.step).toBe(0.001)
  expect(formatReadout(null, presentation)).toBe(DASH)
  expect(formatReadout(null, presentation, '')).toBe('')
})

test('an untouched or clamped input stores the exact base value', () => {
  const imperial = { distanceUnit: 'mi', temperatureUnit: 'fahrenheit' } as const
  const current = 33.3
  expect(quantityInputToBase(speedFromKmh(current, 'mi'), current, 'speed', imperial)).toBe(current)
  expect(quantityInputToBase(300, 90, 'temperature', imperial, 0, 140)).toBe(140)
  expect(quantityInputToBase(-5, 40, undefined, imperial, 0, 200)).toBe(0)
})
