import { METERS_PER_MILE, type DistanceUnit } from '@/helpers/units'
import { metersPerPixel, zoomForMetersPerPixel } from '@/modules/map/lib/nearbyRadius'

const FEET_PER_MILE = 5280
const IMPERIAL_FEET_THRESHOLD_MILES = 0.25

export const DEFAULT_PLACE_ZOOM = 15
export const DEFAULT_PRIVACY_RADIUS_METERS = 200
export const MIN_PRIVACY_RADIUS_METERS = 50
export const MAX_PRIVACY_RADIUS_METERS = 3000

export const PRIVACY_RADIUS_STEPS: readonly number[] = [
  50, 100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700, 800, 900, 1000, 1250, 1500, 1750, 2000,
  2250, 2500, 2750, 3000,
]

export function sliderIndexToRadius(index: number): number {
  const clamped = Math.max(0, Math.min(PRIVACY_RADIUS_STEPS.length - 1, Math.round(index)))
  return PRIVACY_RADIUS_STEPS[clamped]!
}

export function radiusToSliderIndex(radiusMeters: number): number {
  if (!Number.isFinite(radiusMeters) || radiusMeters <= PRIVACY_RADIUS_STEPS[0]!) return 0
  const lastIndex = PRIVACY_RADIUS_STEPS.length - 1
  if (radiusMeters >= PRIVACY_RADIUS_STEPS[lastIndex]!) return lastIndex
  let bestIndex = 0
  let bestDiff = Math.abs(PRIVACY_RADIUS_STEPS[0]! - radiusMeters)
  for (let i = 1; i <= lastIndex; i += 1) {
    const diff = Math.abs(PRIVACY_RADIUS_STEPS[i]! - radiusMeters)
    if (diff < bestDiff) {
      bestDiff = diff
      bestIndex = i
    }
  }
  return bestIndex
}

export function formatPrivacyRadius(radiusMeters: number, distanceUnit: DistanceUnit): string {
  if (distanceUnit === 'mi') {
    const miles = radiusMeters / METERS_PER_MILE
    if (miles < IMPERIAL_FEET_THRESHOLD_MILES) {
      return `${Math.round(miles * FEET_PER_MILE)} ft`
    }
    return `${Number(miles.toFixed(2))} mi`
  }
  if (radiusMeters < 1000) {
    return `${Math.round(radiusMeters)} m`
  }
  return `${Number((radiusMeters / 1000).toFixed(2))} km`
}

export function radiusDiameterPx(
  radiusMeters: number,
  zoom: number,
  latitude: number,
): number | null {
  const mpp = metersPerPixel(zoom, latitude)
  if (mpp == null || mpp <= 0) return null
  return (radiusMeters * 2) / mpp
}

export function radiusFitsInViewport(
  radiusMeters: number,
  zoom: number,
  viewportMinPx: number,
  latitude: number,
  maxRatio = 0.84,
): boolean {
  if (viewportMinPx <= 0) return true
  const diameter = radiusDiameterPx(radiusMeters, zoom, latitude)
  if (diameter == null) return true
  return diameter <= viewportMinPx * maxRatio
}

export function zoomToFitRadius(
  radiusMeters: number,
  viewportMinPx: number,
  latitude: number,
  fillRatio = 0.68,
): number {
  const circleRadiusPx = Math.max(24, (viewportMinPx * fillRatio) / 2)
  const rawZoom = zoomForMetersPerPixel(radiusMeters / circleRadiusPx, latitude)
  if (!Number.isFinite(rawZoom)) return DEFAULT_PLACE_ZOOM
  return Math.max(5, Math.min(18, rawZoom))
}
