import { describe, expect, test } from 'bun:test'
import type { LegalPolicy } from 'vescape-core'

import bundled from '../../../../shared/data/legal-policies.json'
import {
  legalPolicyFromReference,
  normalizeLegalPolicyReference,
} from '@/modules/legal/lib/legalMode'

const policies = bundled.policies as unknown as readonly LegalPolicy[]

describe('Legal Policy derivation', () => {
  test('resolves the stored country reference through the given policies', () => {
    expect(legalPolicyFromReference(policies, { jurisdictionCode: 'pl' })).toMatchObject({
      code: 'PL',
      legalSpeedKmh: 20,
      warningSpeedKmh: 15,
      status: 'likelyLegal',
    })
  })

  test('unsupported and malformed references stay unresolved', () => {
    expect(legalPolicyFromReference(policies, { jurisdictionCode: 'US' })).toBeNull()
    expect(normalizeLegalPolicyReference({ jurisdictionCode: '' })).toBeNull()
    expect(normalizeLegalPolicyReference(null)).toBeNull()
  })

  test('classifies Czech self-balancing transporters as restricted rather than prohibited', () => {
    expect(legalPolicyFromReference(policies, { jurisdictionCode: 'CZ' })).toMatchObject({
      code: 'CZ',
      legalSpeedKmh: null,
      referenceSpeedKmh: null,
      status: 'restricted',
      confidence: 'high',
    })
  })

  test('keeps audited one-wheel classifications for Bulgaria, Iceland and Malta', () => {
    expect(legalPolicyFromReference(policies, { jurisdictionCode: 'BG' })).toMatchObject({
      legalSpeedKmh: 25,
      status: 'likelyLegal',
      confidence: 'high',
    })
    expect(legalPolicyFromReference(policies, { jurisdictionCode: 'IS' })).toMatchObject({
      legalSpeedKmh: 25,
      status: 'likelyLegal',
      confidence: 'high',
    })
    expect(legalPolicyFromReference(policies, { jurisdictionCode: 'MT' })).toMatchObject({
      legalSpeedKmh: 6,
      status: 'restricted',
      confidence: 'high',
    })
  })
})
