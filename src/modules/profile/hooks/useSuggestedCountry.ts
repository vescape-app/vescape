import { useCallback, useEffect, useRef } from 'react'

import { useLocationStore } from '@/modules/location/store/locationStore'
import { reverseGeocodeCountry } from '@/modules/map/lib/search'
import { countryByCode } from '@/modules/profile/lib/countries'

export function useSuggestedCountry(enabled: boolean, onSuggest: (code: string) => void) {
  const countryPicked = useRef(false)
  const onSuggestRef = useRef(onSuggest)
  const hasFix = useLocationStore((s) => s.latestApproximateLocation != null)

  useEffect(() => {
    onSuggestRef.current = onSuggest
  }, [onSuggest])

  const shouldSuggest = enabled && hasFix
  useEffect(() => {
    const fix = useLocationStore.getState().latestApproximateLocation
    if (!shouldSuggest || !fix) return
    let live = true
    // intentional-suppression: no suggestion offline or signed out; the rider picks by hand.
    reverseGeocodeCountry(fix.latitude, fix.longitude)
      .then((code) => {
        const country = countryByCode(code)
        if (live && !countryPicked.current && country) onSuggestRef.current(country.code)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [shouldSuggest])

  const markPicked = useCallback(() => {
    countryPicked.current = true
  }, [])

  return { markPicked }
}
