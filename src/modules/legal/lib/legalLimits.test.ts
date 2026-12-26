import { describe, expect, test } from 'bun:test'
import type { LegalPolicy } from 'vescape-core'

import bundled from '../../../../shared/data/legal-policies.json'
import {
  legalCountryFilterExpression,
  legalLimitLabelShape,
  legalReferenceSpeedLabel,
  legalStatusColorExpression,
} from '@/modules/legal/lib/legalLimits'

const policies = bundled.policies as unknown as readonly LegalPolicy[]
const colors = {
  likelyLegal: 'green',
  restricted: 'amber',
  notRoadLegal: 'red',
  unknown: 'sky',
}

describe('Legal Policy display units', () => {
  test('shows a single converted legal reference and keeps N/A unitless', () => {
    expect(legalReferenceSpeedLabel(25, 'km')).toBe('25 km/h')
    expect(legalReferenceSpeedLabel(25, 'mi')).toBe('15.5 mph')
    expect(legalReferenceSpeedLabel(null, 'km')).toBe('N/A')
    expect(legalReferenceSpeedLabel(null, 'mi')).toBe('N/A')
  })

  test('rebuilds map labels for the preference without changing geometry', () => {
    const metric = legalLimitLabelShape(policies, 'km')
    const miles = legalLimitLabelShape(policies, 'mi')
    const labelOf = (shape: typeof metric, code: string) =>
      shape.features.find((feature) => feature.properties?.code === code)?.properties
    expect(labelOf(metric, 'BE')).toMatchObject({ label: '25', subtitle: 'km/h' })
    expect(labelOf(miles, 'BE')).toMatchObject({ label: '15.5', subtitle: 'mph' })
    expect(labelOf(miles, 'CZ')).toMatchObject({ label: 'N/A', subtitle: '' })
    expect(miles.features.map((f) => f.geometry)).toEqual(metric.features.map((f) => f.geometry))
  })
})

test('the map shows the countries, statuses and speeds of the given policies', () => {
  const belgium = policies.find((policy) => policy.code === 'BE')!
  const changed: LegalPolicy[] = [
    { ...belgium, status: 'notRoadLegal', referenceSpeedKmh: 30 },
    { ...belgium, code: 'XK', alpha3: 'XKX', status: 'unknown', referenceSpeedKmh: null },
  ]

  expect(legalStatusColorExpression(changed, colors)).toEqual([
    'match',
    ['get', 'iso_3166_1_alpha_3'],
    'BEL',
    'red',
    'XKX',
    'sky',
    'transparent',
  ])
  expect(legalCountryFilterExpression(changed)).toEqual([
    'in',
    ['get', 'iso_3166_1_alpha_3'],
    ['literal', ['BEL', 'XKX']],
  ])
  expect(
    legalLimitLabelShape(changed, 'km').features.map((feature) => feature.properties?.label),
  ).toEqual(['30', 'N/A'])
})
