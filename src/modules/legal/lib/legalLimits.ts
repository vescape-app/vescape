import type { LegalPolicy, LegalRoadStatus } from 'vescape-core'
import { theme, type ThemeColor } from '@/constants/theme'
import { formatSpeedValue, speedUnit, type DistanceUnit } from '@/helpers/units'

export const LEGAL_LIMIT_MAP_CAMERA = {
  centerCoordinate: [13, 53] as [number, number],
  zoomLevel: 3.05,
  heading: 0,
  pitch: 0,
}

export const LEGAL_ROAD_STATUS_LABELS: Record<LegalRoadStatus, string> = {
  likelyLegal: 'No major issue',
  restricted: 'Restricted',
  notRoadLegal: 'Not road-legal',
  unknown: 'Unknown',
}

export const LEGAL_ROAD_STATUS_COLORS: Record<LegalRoadStatus, ThemeColor> = {
  likelyLegal: theme.palette.green.color,
  restricted: theme.palette.amber.color,
  notRoadLegal: theme.palette.red.color,
  unknown: theme.palette.sky.color,
}

export const LEGAL_ROAD_STATUS_LEGEND: readonly LegalRoadStatus[] = [
  'likelyLegal',
  'restricted',
  'notRoadLegal',
  'unknown',
]

export function findLegalPolicy(
  policies: readonly LegalPolicy[],
  countryCode: string,
): LegalPolicy | null {
  const normalized = countryCode.trim().toUpperCase()
  return (
    policies.find((policy) => policy.code === normalized || policy.alpha3 === normalized) ?? null
  )
}

export function legalStatusColorExpression(
  policies: readonly LegalPolicy[],
  colors: Record<LegalRoadStatus, string>,
) {
  const expression: unknown[] = ['match', ['get', 'iso_3166_1_alpha_3']]
  for (const policy of policies) {
    expression.push(policy.alpha3, colors[policy.status])
  }
  expression.push('transparent')
  return expression
}

export function legalCountryFilterExpression(policies: readonly LegalPolicy[]) {
  return ['in', ['get', 'iso_3166_1_alpha_3'], ['literal', policies.map((policy) => policy.alpha3)]]
}

export function legalReferenceSpeedValue(
  kmh: number | null,
  distanceUnit: DistanceUnit,
): string | null {
  return kmh == null ? null : formatSpeedValue(kmh, distanceUnit, distanceUnit === 'mi' ? 1 : 0)
}

export function legalReferenceSpeedLabel(kmh: number | null, distanceUnit: DistanceUnit): string {
  const value = legalReferenceSpeedValue(kmh, distanceUnit)
  return value == null ? 'N/A' : `${value} ${speedUnit(distanceUnit)}`
}

export function legalLimitLabelShape(
  policies: readonly LegalPolicy[],
  distanceUnit: DistanceUnit,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: 'FeatureCollection',
    features: policies.map((policy) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: policy.labelCoordinate },
      properties: {
        code: policy.code,
        label:
          policy.referenceSpeedKmh == null
            ? 'N/A'
            : formatSpeedValue(policy.referenceSpeedKmh, distanceUnit, 1),
        subtitle: policy.referenceSpeedKmh == null ? '' : speedUnit(distanceUnit),
        speedLimitBasis: policy.speedLimitBasis,
        status: LEGAL_ROAD_STATUS_LABELS[policy.status],
      },
    })),
  }
}
