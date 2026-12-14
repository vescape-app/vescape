import { useCallback, useEffect, useEffectEvent, useState } from 'react'

import { useSettleHomeLaunch } from '@/bootstrap/launchSplash'
import { captureMode } from '@/config/env'
import type { MapStyleDocument } from '@/screens/main/map/mapStyleLifecycle'
import { useMapResumeLoading } from '@/screens/main/map/useMapResumeLoading'
import { useMapSettledSignal } from '@/screens/main/map/useMapSettledSignal'
import { useMapStyleLoadGuard } from '@/screens/main/map/useMapStyleLoadGuard'

const INITIAL_MAP_WAIT_MS = 10_000

export function useMainMapLifecycle({
  document,
  settingsLoaded,
  mapUnavailable,
  mapRevealed,
  mode,
  onStyleLoaded,
  onMapIdle,
}: {
  document: MapStyleDocument
  settingsLoaded: boolean
  mapUnavailable: boolean
  mapRevealed: boolean
  mode: string
  onStyleLoaded: (preserveCamera: boolean) => void
  onMapIdle: () => void
}) {
  const style = useMapStyleLoadGuard({ document, onStyleLoaded })
  const { appliedStyle, handleStyleLoadError, mapLoadFailed, styleReady } = style
  const settleHomeLaunch = useSettleHomeLaunch()
  const [initialRenderedStyle, setInitialRenderedStyle] = useState<string | null>(null)
  const [initialMapWaitExpired, setInitialMapWaitExpired] = useState(false)
  const initialMapReady =
    styleReady && mapRevealed && initialRenderedStyle === appliedStyle.styleSignature
  const { loading: mapResuming, settle: settleMapResume } = useMapResumeLoading(
    !settleHomeLaunch && settingsLoaded && !mapUnavailable && !mapLoadFailed,
  )

  useEffect(() => {
    if (mapUnavailable || mapLoadFailed || initialMapReady || initialMapWaitExpired) {
      settleHomeLaunch?.()
    }
  }, [initialMapReady, initialMapWaitExpired, mapLoadFailed, mapUnavailable, settleHomeLaunch])

  const expireInitialMapWait = useEffectEvent(() => {
    if (!styleReady) handleStyleLoadError()
    setInitialMapWaitExpired(true)
  })
  useEffect(() => {
    if (!settleHomeLaunch || mapUnavailable || mapLoadFailed || initialMapReady) return
    const timeout = setTimeout(expireInitialMapWait, INITIAL_MAP_WAIT_MS)
    return () => clearTimeout(timeout)
  }, [initialMapReady, mapLoadFailed, mapUnavailable, settleHomeLaunch])

  const handleVisibleMapLoaded = useCallback(() => {
    if (settleHomeLaunch) setInitialRenderedStyle(appliedStyle.styleSignature)
    settleMapResume()
  }, [appliedStyle.styleSignature, settleHomeLaunch, settleMapResume])
  const handleVisibleMapIdle = useCallback(() => {
    onMapIdle()
    settleMapResume()
  }, [onMapIdle, settleMapResume])
  const { mapSettled, handleIdle } = useMapSettledSignal({
    enabled: captureMode,
    mode,
    onMapIdle: handleVisibleMapIdle,
  })

  return {
    ...style,
    initialMapWaitExpired,
    forceMapVisible: mapLoadFailed || initialMapWaitExpired,
    mapLoading: (style.mapStyleLoading || mapResuming) && !settleHomeLaunch,
    mapSettled,
    handleIdle,
    handleVisibleMapLoaded,
  }
}
