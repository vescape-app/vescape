import { useRef } from 'react'
import { View } from 'react-native'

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
  const triggerRef = useRef<View>(null)
  const StatusIcon = country ? LEGAL_LIMIT_STATUS_ICONS[country.status] : undefined

  return (
    <>
      <View ref={triggerRef} />
      <EdgeDrawer
        visible={country != null}
        triggerRef={triggerRef}
        edge="bottom"
        title={country?.name}
        icon={StatusIcon}
        iconColor={country ? LEGAL_ROAD_STATUS_COLORS[country.status] : undefined}
        onClose={onClose}
      >
        {country ? <LegalLimitCountryDetails country={country} /> : null}
      </EdgeDrawer>
    </>
  )
}
