import { useCallback, useMemo } from 'react'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import { legalLimitLabelShape, legalReferenceSpeedLabel } from '@/modules/legal/lib/legalLimits'
import { useLegalPolicyStore } from '@/modules/legal/store/legalPolicyStore'

export function useLegalReferenceSpeedFormat() {
  const { distanceUnit } = useUserPreferences()
  return useCallback(
    (kmh: number | null) => legalReferenceSpeedLabel(kmh, distanceUnit),
    [distanceUnit],
  )
}

export function useLegalLimitLabelShape() {
  const { distanceUnit } = useUserPreferences()
  const policies = useLegalPolicyStore((state) => state.policies)
  return useMemo(() => legalLimitLabelShape(policies, distanceUnit), [policies, distanceUnit])
}
