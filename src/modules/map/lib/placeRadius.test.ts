import { describe, expect, test } from 'bun:test'

import {
  DEFAULT_PRIVACY_RADIUS_METERS,
  MAX_PRIVACY_RADIUS_METERS,
  MIN_PRIVACY_RADIUS_METERS,
  PRIVACY_RADIUS_STEPS,
  formatPrivacyRadius,
  radiusDiameterPx,
  radiusFitsInViewport,
  radiusToSliderIndex,
  sliderIndexToRadius,
  zoomToFitRadius,
} from './placeRadius'

describe('placeRadius', () => {
  test('steps cover 50 m to 3 km with 50/100/250 m intervals', () => {
    expect(PRIVACY_RADIUS_STEPS[0]).toBe(MIN_PRIVACY_RADIUS_METERS)
    expect(PRIVACY_RADIUS_STEPS[PRIVACY_RADIUS_STEPS.length - 1]).toBe(MAX_PRIVACY_RADIUS_METERS)
    expect(PRIVACY_RADIUS_STEPS).toContain(DEFAULT_PRIVACY_RADIUS_METERS)
    expect(PRIVACY_RADIUS_STEPS).toContain(500)
    expect(PRIVACY_RADIUS_STEPS).toContain(1000)
  })

  test('maps slider index and radius back and forth, clamping legacy radii above 3 km to max index', () => {
    for (let i = 0; i < PRIVACY_RADIUS_STEPS.length; i += 1) {
      const meters = sliderIndexToRadius(i)
      expect(radiusToSliderIndex(meters)).toBe(i)
    }
    expect(radiusToSliderIndex(5000)).toBe(PRIVACY_RADIUS_STEPS.length - 1)
    expect(radiusToSliderIndex(10)).toBe(0)
    expect(sliderIndexToRadius(-5)).toBe(50)
    expect(sliderIndexToRadius(999)).toBe(3000)
  })

  test('formats radius in metric and imperial units', () => {
    expect(formatPrivacyRadius(50, 'km')).toBe('50 m')
    expect(formatPrivacyRadius(200, 'km')).toBe('200 m')
    expect(formatPrivacyRadius(1000, 'km')).toBe('1 km')
    expect(formatPrivacyRadius(1250, 'km')).toBe('1.25 km')
    expect(formatPrivacyRadius(1500, 'km')).toBe('1.5 km')
    expect(formatPrivacyRadius(3000, 'km')).toBe('3 km')
    expect(formatPrivacyRadius(5000, 'km')).toBe('5 km')

    expect(formatPrivacyRadius(50, 'mi')).toBe('164 ft')
    expect(formatPrivacyRadius(200, 'mi')).toBe('656 ft')
    expect(formatPrivacyRadius(500, 'mi')).toBe('0.31 mi')
    expect(formatPrivacyRadius(1000, 'mi')).toBe('0.62 mi')
    expect(formatPrivacyRadius(3000, 'mi')).toBe('1.86 mi')
  })

  test('zoomToFitRadius produces a zoom where the circle fits inside the viewport', () => {
    const viewportMinPx = 360
    const lat = 52.23
    for (const radius of [50, 200, 1000, 3000, 5000]) {
      const zoom = zoomToFitRadius(radius, viewportMinPx, lat)
      expect(radiusFitsInViewport(radius, zoom, viewportMinPx, lat)).toBe(true)
      const diameter = radiusDiameterPx(radius, zoom, lat)
      expect(diameter).not.toBeNull()
      expect(diameter!).toBeLessThanOrEqual(viewportMinPx * 0.84)
    }
  })
})
