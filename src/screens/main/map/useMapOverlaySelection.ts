import { useCallback, useEffect, useState } from 'react'

import type { SelectedHistoryMarker } from '@/modules/history/lib/historyMapMarkerInfo'

export function useMapOverlaySelection(legalLimitsActive: boolean) {
  const [selectedHistoryMarker, setSelectedHistoryMarker] = useState<SelectedHistoryMarker | null>(
    null,
  )
  const [selectedLegalCountryCode, setSelectedLegalCountryCode] = useState<string | null>(null)

  useEffect(() => {
    if (legalLimitsActive) return
    const frame = requestAnimationFrame(() => setSelectedLegalCountryCode(null))
    return () => cancelAnimationFrame(frame)
  }, [legalLimitsActive])

  const handleSelectLegalCountry = useCallback(
    (countryCode: string) => {
      if (legalLimitsActive) setSelectedLegalCountryCode(countryCode)
    },
    [legalLimitsActive],
  )
  const dismissHistoryMarker = useCallback(() => setSelectedHistoryMarker(null), [])
  const closeLegalCountry = useCallback(() => setSelectedLegalCountryCode(null), [])

  return {
    selectedHistoryMarker,
    selectedLegalCountryCode,
    setSelectedHistoryMarker,
    handleSelectLegalCountry,
    dismissHistoryMarker,
    closeLegalCountry,
  }
}
