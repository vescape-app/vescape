import type { DistanceUnit, TemperatureUnit } from 'vescape-core'

import { DASH } from '@/helpers/format'

export type { DistanceUnit, TemperatureUnit }

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/UnitPresentation.kt
 * @parity /modules/vescape-core/ios/telemetry/UnitPresentation.swift
 */
export const METERS_PER_MILE = 1609.344
const FEET_PER_MILE = 5280

export function speedFromKmh(kmh: number, distanceUnit: DistanceUnit): number {
  'worklet'
  return distanceUnit === 'mi' ? (kmh * 1000) / METERS_PER_MILE : kmh
}

export function speedFromMps(mps: number, distanceUnit: DistanceUnit): number {
  'worklet'
  return speedFromKmh(mps * 3.6, distanceUnit)
}

export function speedToKmh(value: number, distanceUnit: DistanceUnit): number {
  'worklet'
  return distanceUnit === 'mi' ? (value * METERS_PER_MILE) / 1000 : value
}

export function speedUnit(distanceUnit: DistanceUnit): 'km/h' | 'mph' {
  'worklet'
  return distanceUnit === 'mi' ? 'mph' : 'km/h'
}

export function formatSpeedValue(kmh: number, distanceUnit: DistanceUnit, precision = 0): string {
  'worklet'
  return String(Number(speedFromKmh(kmh, distanceUnit).toFixed(precision)))
}

export function formatSpeedKmh(kmh: number, distanceUnit: DistanceUnit, decimals = 0): string {
  'worklet'
  return `${formatSpeedValue(kmh, distanceUnit, decimals)} ${speedUnit(distanceUnit)}`
}

export function formatSpeedMps(mps: number, distanceUnit: DistanceUnit, decimals = 0): string {
  return formatSpeedKmh(mps * 3.6, distanceUnit, decimals)
}

export function formatDistanceMeters(meters: number, distanceUnit: DistanceUnit): string {
  if (distanceUnit === 'mi') {
    const miles = meters / METERS_PER_MILE
    return miles < 0.1 ? `${Math.round(miles * FEET_PER_MILE)} ft` : `${miles.toFixed(1)} mi`
  }
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`
}

export function rideDistanceFromMeters(meters: number, distanceUnit: DistanceUnit): number {
  return meters / (distanceUnit === 'mi' ? METERS_PER_MILE : 1000)
}

export function rideDistanceUnit(distanceUnit: DistanceUnit): 'km' | 'mi' {
  return distanceUnit === 'mi' ? 'mi' : 'km'
}

export function formatRideDistanceMeters(
  meters: number,
  distanceUnit: DistanceUnit,
  decimals = 1,
): string {
  return `${rideDistanceFromMeters(meters, distanceUnit).toFixed(decimals)} ${rideDistanceUnit(distanceUnit)}`
}

export function lengthFromMeters(meters: number, distanceUnit: DistanceUnit): number {
  'worklet'
  return distanceUnit === 'mi' ? (meters * FEET_PER_MILE) / METERS_PER_MILE : meters
}

export function lengthUnit(distanceUnit: DistanceUnit): 'm' | 'ft' {
  'worklet'
  return distanceUnit === 'mi' ? 'ft' : 'm'
}

export function formatLengthMeters(
  meters: number,
  distanceUnit: DistanceUnit,
  decimals = 0,
): string {
  'worklet'
  return `${lengthFromMeters(meters, distanceUnit).toFixed(decimals)} ${lengthUnit(distanceUnit)}`
}

export function speedInputToKmh(
  nextDisplay: number,
  currentKmh: number,
  distanceUnit: DistanceUnit,
  minKmh = -Infinity,
  maxKmh = Infinity,
): number {
  const preferences = { distanceUnit, temperatureUnit: 'celsius' } as const
  return quantityInputToBase(nextDisplay, currentKmh, 'speed', preferences, minKmh, maxKmh)
}

export function lengthToMeters(value: number, distanceUnit: DistanceUnit): number {
  return value / lengthFromMeters(1, distanceUnit)
}

export function lengthInputToMeters(
  nextDisplay: number,
  currentMeters: number,
  distanceUnit: DistanceUnit,
  minMeters = -Infinity,
  maxMeters = Infinity,
): number {
  const preferences = { distanceUnit, temperatureUnit: 'celsius' } as const
  return quantityInputToBase(
    nextDisplay,
    currentMeters,
    'length',
    preferences,
    minMeters,
    maxMeters,
  )
}

export function temperatureFromC(celsius: number, unit: TemperatureUnit): number {
  'worklet'
  return unit === 'fahrenheit' ? (celsius * 9) / 5 + 32 : celsius
}

export function temperatureToC(value: number, unit: TemperatureUnit): number {
  'worklet'
  return unit === 'fahrenheit' ? ((value - 32) * 5) / 9 : value
}

export function temperatureSymbol(unit: TemperatureUnit): '°C' | '°F' {
  'worklet'
  return unit === 'fahrenheit' ? '°F' : '°C'
}

export function formatTemperatureValue(
  celsius: number,
  unit: TemperatureUnit,
  precision = 0,
): string {
  'worklet'
  return String(Number(temperatureFromC(celsius, unit).toFixed(precision)))
}

export function formatTemperatureC(celsius: number, unit: TemperatureUnit, decimals = 0): string {
  'worklet'
  return `${formatTemperatureValue(celsius, unit, decimals)} ${temperatureSymbol(unit)}`
}

export function temperatureInputToC(
  nextDisplay: number,
  currentC: number,
  unit: TemperatureUnit,
  minC = -Infinity,
  maxC = Infinity,
): number {
  const preferences = { distanceUnit: 'km', temperatureUnit: unit } as const
  return quantityInputToBase(nextDisplay, currentC, 'temperature', preferences, minC, maxC)
}

export type Quantity = 'speed' | 'temperature' | 'length'

export interface UnitPreferences {
  distanceUnit: DistanceUnit
  temperatureUnit: TemperatureUnit
}

export interface QuantityFormat {
  quantity?: Quantity
  unit: string
  decimals: number
}

export interface QuantityPresentation {
  unit: string
  displayScale: number
  displayOffset: number
  decimals: number
  step: number
}

export function quantityFromBase(
  value: number,
  quantity: Quantity | undefined,
  { distanceUnit, temperatureUnit }: UnitPreferences,
): number {
  switch (quantity) {
    case 'speed':
      return speedFromKmh(value, distanceUnit)
    case 'temperature':
      return temperatureFromC(value, temperatureUnit)
    case 'length':
      return lengthFromMeters(value, distanceUnit)
    case undefined:
      return value
  }
}

export function quantityToBase(
  value: number,
  quantity: Quantity | undefined,
  { distanceUnit, temperatureUnit }: UnitPreferences,
): number {
  switch (quantity) {
    case 'speed':
      return speedToKmh(value, distanceUnit)
    case 'temperature':
      return temperatureToC(value, temperatureUnit)
    case 'length':
      return lengthToMeters(value, distanceUnit)
    case undefined:
      return value
  }
}

export function quantityInputToBase(
  nextDisplay: number,
  current: number,
  quantity: Quantity | undefined,
  preferences: UnitPreferences,
  min = -Infinity,
  max = Infinity,
): number {
  if (nextDisplay === quantityFromBase(current, quantity, preferences)) return current
  if (nextDisplay <= quantityFromBase(min, quantity, preferences)) return min
  if (nextDisplay >= quantityFromBase(max, quantity, preferences)) return max
  return quantityToBase(nextDisplay, quantity, preferences)
}

export function decimalStep(decimals: number): number {
  return Number((10 ** -decimals).toFixed(decimals))
}

export function presentQuantity(
  { quantity, unit, decimals }: QuantityFormat,
  { distanceUnit, temperatureUnit }: UnitPreferences,
): QuantityPresentation {
  const base = {
    unit,
    displayScale: 1,
    displayOffset: 0,
    decimals,
    step: decimalStep(decimals),
  }
  switch (quantity) {
    case 'speed':
      return {
        ...base,
        unit: speedUnit(distanceUnit),
        displayScale: speedFromKmh(1, distanceUnit),
      }
    case 'length':
      return {
        ...base,
        unit: lengthUnit(distanceUnit),
        displayScale: lengthFromMeters(1, distanceUnit),
      }
    case 'temperature':
      return {
        ...base,
        unit: temperatureSymbol(temperatureUnit),
        displayScale: temperatureUnit === 'fahrenheit' ? 9 / 5 : 1,
        displayOffset: temperatureFromC(0, temperatureUnit),
      }
    case undefined:
      return base
  }
}

export function formatQuantity(
  value: number,
  quantity: Quantity | undefined,
  preferences: UnitPreferences,
  precision = 0,
): string {
  return String(Number(quantityFromBase(value, quantity, preferences).toFixed(precision)))
}

export function toDisplayValue(
  value: number,
  { displayScale, displayOffset }: QuantityPresentation,
): number {
  'worklet'
  return value * displayScale + displayOffset
}

export function formatRounded(value: number, decimals: number): string {
  'worklet'
  return decimals === 0 ? Math.round(value).toString() : value.toFixed(decimals)
}

export function formatReadout(
  value: number | null,
  presentation: QuantityPresentation,
  empty?: string,
): string {
  'worklet'
  if (value == null) return empty ?? DASH
  return formatRounded(toDisplayValue(value, presentation), presentation.decimals)
}
