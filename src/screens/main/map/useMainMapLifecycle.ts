import { useCallback, useEffect, useState } from 'react'

import { dismissLaunchSplash, useLaunchSplashStore } from '@/bootstrap/launchSplash'
import { captureMode } from '@/config/env'
import type { MapStyleDocument } from '@/screens/main/map/mapStyleLifecycle'
import { useMapResumeLoading } from '@/screens/main/map/useMapResumeLoading'
import { useMapSettledSignal } from '@/screens/main/map/useMapSettledSignal'
import { useMapStyleLoadGuard } from '@/screens/main/map/useMapStyleLoadGuard'

export function useMainMapLifecycle({
  document,
  mapUnavailable,
  mapRevealed,
  mode,
  onStyleLoaded,
  onMapIdle,
}: {
  document: MapStyleDocument
  mapUnavailable: boolean
  mapRevealed: boolean
  mode: string
  onStyleLoaded: (preserveCamera: boolean) => void
  onMapIdle: () => void
}) {
  const style = useMapStyleLoadGuard({ document, onStyleLoaded })
  const { handleStyleLoadError, mapLoadFailed, styleReady } = style
  const splashDismissed = useLaunchSplashStore((state) => state.dismissed)
  const [mapLoaded, setMapLoaded] = useState(false)
  const resume = useMapResumeLoading(splashDismissed && !mapUnavailable && !mapLoadFailed)
  const settleMapResume = resume.settle

  useEffect(() => {
    if (mapUnavailable || mapLoadFailed || (styleReady && mapRevealed && mapLoaded)) {
      dismissLaunchSplash()
    }
  }, [mapLoadFailed, mapLoaded, mapRevealed, mapUnavailable, styleReady])

  const handleVisibleMapLoaded = useCallback(() => {
    setMapLoaded(true)
    settleMapResume()
  }, [settleMapResume])
  const handleMapLoadError = useCallback(() => {
    handleStyleLoadError()
    settleMapResume()
  }, [handleStyleLoadError, settleMapResume])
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
    mapLoading: (style.mapStyleLoading || resume.loading) && splashDismissed,
    onPartialFrame: resume.onPartialFrame,
    onFullFrame: resume.onFullFrame,
    mapSettled,
    handleIdle,
    handleMapLoadError,
    handleVisibleMapLoaded,
  }
}
