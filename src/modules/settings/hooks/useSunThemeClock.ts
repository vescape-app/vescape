import { useEffect, useMemo, useState } from 'react'

import type { ThemeCoordinate } from '@/modules/settings/lib/themeMode'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'

const SUN_CLOCK_INTERVAL_MS = 60_000

export function useSunThemeClock(): { coordinate: ThemeCoordinate; now: Date } {
  const mode = useSettingsStore((state) => state.themeMode)
  const lastGpsLocation = useSettingsStore((state) => state.lastGpsLocation)
  const [now, setNow] = useState(() => new Date())
  const coordinate = useMemo(
    () => ({
      latitude: lastGpsLocation?.latitude ?? Number.NaN,
      longitude: lastGpsLocation?.longitude ?? Number.NaN,
    }),
    [lastGpsLocation],
  )

  useEffect(() => {
    if (mode !== 'sun') return
    const timer = setInterval(() => setNow(new Date()), SUN_CLOCK_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [mode])

  return { coordinate, now }
}
