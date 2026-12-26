import { useState } from 'react'

import { EdgeDrawer } from '@/components/overlays/EdgeDrawer'
import { LEGAL_ROAD_STATUS_COLORS, type LegalLimitCountry } from '@/modules/legal/lib/legalLimits'

import { LegalLimitCountryDetails } from '@/modules/legal/components/LegalLimitCountryDetails'
import { LEGAL_LIMIT_STATUS_ICONS } from '@/modules/legal/lib/legalLimitStatusIcon'

interface LegalLimitCountrySheetProps {
  country: LegalLimitCountry | null
  onClose: () => void
}

export function LegalLimitCountrySheet({ country, onClose }: LegalLimitCountrySheetProps) {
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
