import type { LegalPolicy, LegalPolicyReference } from 'vescape-core'

import { findLegalPolicy } from '@/modules/legal/lib/legalLimits'

export function normalizeLegalPolicyReference(raw: unknown): LegalPolicyReference | null {
  if (!raw || typeof raw !== 'object') return null
  const jurisdictionCode = (raw as Partial<LegalPolicyReference>).jurisdictionCode
  if (typeof jurisdictionCode !== 'string') return null
  const normalized = jurisdictionCode.trim().toUpperCase()
  return normalized.length === 2 ? { jurisdictionCode: normalized } : null
}

export function legalPolicyFromReference(
  policies: readonly LegalPolicy[],
  raw: unknown,
): LegalPolicy | null {
  const reference = normalizeLegalPolicyReference(raw)
  return reference ? findLegalPolicy(policies, reference.jurisdictionCode) : null
}
