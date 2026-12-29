import { useState } from 'react'

import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { findLegalPolicy, LEGAL_ROAD_STATUS_COLORS } from '@/modules/legal/lib/legalLimits'
import { useLegalPolicyStore } from '@/modules/legal/store/legalPolicyStore'

import { LegalLimitCountryDetails } from '@/modules/legal/components/LegalLimitCountryDetails'
import { LEGAL_LIMIT_STATUS_ICONS } from '@/modules/legal/lib/legalLimitStatusIcon'

interface LegalLimitCountrySheetProps {
  countryCode: string | null
  onClose: () => void
}

export function LegalLimitCountrySheet({ countryCode, onClose }: LegalLimitCountrySheetProps) {
  const country = useLegalPolicyStore((state) =>
    countryCode ? findLegalPolicy(state.policies, countryCode) : null,
  )
  const [shown, setShown] = useState(country)
  if (country && country !== shown) setShown(country)

  return (
    <EdgeDrawer
      visible={country != null}
      title={shown?.name}
      icon={shown ? LEGAL_LIMIT_STATUS_ICONS[shown.status] : undefined}
      iconColor={shown ? LEGAL_ROAD_STATUS_COLORS[shown.status] : undefined}
      onRequestClose={onClose}
    >
      {shown ? <LegalLimitCountryDetails country={shown} /> : null}
    </EdgeDrawer>
  )
}
